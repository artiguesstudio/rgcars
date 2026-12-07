import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const modulePath = process.env.PGLITE_MODULE_PATH;
const fixturePath = new URL('../supabase/migrations/20261207213517_commercial_content_drafts.sql', import.meta.url);
const ids = Object.fromEntries(['admin', 'sales', 'workshop', 'inactive', 'noStock', 'wrongRole', 'available', 'legacy', 'soldInsert'].map(
  (key, index) => [key, `11111111-1111-4111-8111-11111111111${index}`],
));
const firstPhoto = 'https://rgcars.example/uploads/vehicles/first.jpg';
const secondPhoto = 'https://rgcars.example/uploads/vehicles/second.jpg';
const thirdPhoto = 'https://rgcars.example/uploads/vehicles/third.jpg';

test('commercial content persistence, confirmed sale snapshots and backoffice permissions', {
  skip: !modulePath && 'Set PGLITE_MODULE_PATH to the installed @electric-sql/pglite dist/index.js.',
}, async (suite) => {
  const { PGlite } = await import(pathToFileURL(modulePath));
  const db = await PGlite.create();
  suite.after(() => db.close());

  const status = (code) => (error) => error.code === code;
  const open = async (id) => (await db.query('select public.rg_commercial_open($1) as payload', [id])).rows[0].payload;
  const read = async (id) => (await db.query('select public.rg_commercial_read($1) as payload', [id])).rows[0].payload;
  const save = async (id, revision, data) => (
    await db.query('select public.rg_commercial_save($1, $2, $3) as payload', [id, revision, JSON.stringify(data)])
  ).rows[0].payload;
  const session = async (id, role = 'authenticated') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
    await db.exec(`set role ${role}`);
  };
  const setStockStatus = (id, next, soldAt) => db.query(
    'update public.vehicles set status = $2, sold_at = $3 where id = $1',
    [id, next, soldAt],
  );

  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;

    create table public.admin_access_profiles (
      user_id uuid primary key, is_active boolean, allowed_views text[], role_key text
    );
    create function public.is_rg_admin() returns boolean language sql security definer stable
    set search_path = '' as $$
      select exists (select 1 from public.admin_access_profiles where user_id = auth.uid() and is_active);
    $$;
    revoke execute on function public.is_rg_admin() from public;
    grant execute on function public.is_rg_admin() to authenticated;
    grant select on public.admin_access_profiles to authenticated;
    alter table public.admin_access_profiles enable row level security;
    create policy own_profile on public.admin_access_profiles for select to authenticated
    using (user_id = auth.uid());

    create table public.vehicles (
      id uuid primary key, status text, title text, brand text, model text, version text,
      year integer, km integer, category text, images text[], sold_at timestamptz,
      updated_at timestamptz, created_at timestamptz default statement_timestamp(),
      stock_source text not null default 'own_stock', price integer, minimum_down_payment numeric,
      plate text, finance_note text
    );
    alter table public.vehicles enable row level security;
    grant select on public.vehicles to anon, authenticated;
    grant insert, update on public.vehicles to authenticated;
    create policy public_select on public.vehicles for select to anon, authenticated
    using (status in ('available', 'incoming', 'sold'));
    create policy commercial_update on public.vehicles for update to authenticated
    using (public.is_rg_admin() and exists (
      select 1 from public.admin_access_profiles p
      where p.user_id = auth.uid() and 'vehicles' = any(p.allowed_views) and p.role_key in ('full_admin', 'ventas')
    ))
    with check (public.is_rg_admin());
  `);

  for (const [userId, active, views, role] of [
    [ids.admin, true, ['vehicles', 'settings'], 'full_admin'],
    [ids.sales, true, ['vehicles', 'leads'], 'ventas'],
    [ids.inactive, false, ['vehicles'], 'full_admin'],
    [ids.noStock, true, ['leads'], 'ventas'],
    [ids.wrongRole, true, ['vehicles'], 'inspections_only'],
  ]) {
    await db.query('insert into public.admin_access_profiles values ($1, $2, $3, $4)', [userId, active, views, role]);
  }
  await db.query(`
    insert into public.vehicles (id, status, title, brand, model, version, year, km, category, images,
      sold_at, price, minimum_down_payment, plate, finance_note)
    values
      ($1, 'available', 'Auto largo', 'Prueba', 'Auto', 'ED', 2024, 0, 'auto', array[$3::text,$4::text],
        null, 1000, 0, 'ZZ000ZZ', 'Private finance'),
      ($2, 'sold', 'Moto histórica', 'Prueba', 'Moto', null, 2010, 100, 'moto', null,
        '2026-01-02T10:00:00Z', null, null, 'ZZ000ZZ', 'Private finance')
  `, [ids.available, ids.legacy, firstPhoto, secondPhoto]);
  await db.exec(await readFile(fixturePath, 'utf8'));

  let availableDraft;
  let soldDraft;

  await suite.test('anonymous, workshop and accounts outside active vehicle roles are denied', async () => {
    await session(null, 'anon');
    assert.equal((await db.query('select count(*)::integer as count from public.vehicles')).rows[0].count, 2);
    await assert.rejects(() => open(ids.available), status('42501'));
    await assert.rejects(() => db.query('select * from rg_commercial_private.drafts'), status('42501'));
    await session(ids.workshop);
    await assert.rejects(() => read(ids.available), status('42501'));
    for (const id of [ids.inactive, ids.noStock, ids.wrongRole]) {
      await session(id);
      await assert.rejects(() => open(ids.available), status('42501'));
    }
    await session(ids.admin, 'service_role');
    await assert.rejects(() => open(ids.available), status('42501'));
    await session(ids.sales);
    await assert.rejects(() => db.query('select * from rg_commercial_private.drafts'), status('42501'));
    await assert.rejects(() => db.query('select rg_commercial_private.require_access()'), status('42501'));
  });

  await suite.test('sales and admin share one available draft, with read-only peek and revision checks', async () => {
    assert.equal(await read(ids.available), null);
    availableDraft = await open(ids.available);
    assert.deepEqual(availableDraft, {
      id: availableDraft.id, vehicle_id: ids.available, kind: 'available',
      revision: 1, data: {}, sale_snapshot: null,
    });
    assert.deepEqual(await open(ids.available), availableDraft);
    await assert.rejects(() => save(availableDraft.id, 1, { mode: 'invented' }), status('22023'));
    await assert.rejects(() => save(availableDraft.id, 1, []), status('22023'));
    await assert.rejects(() => save(availableDraft.id, 1, { copy: 'a'.repeat(65536) }), status('22023'));
    const edited = { mode: 'consignment', scripts: { A: 'Guion A', B: 'Edición manual B' } };
    availableDraft = await save(availableDraft.id, 1, edited);
    assert.equal(availableDraft.revision, 2);
    assert.deepEqual(availableDraft.data, edited);
    await assert.rejects(() => save(availableDraft.id, 1, { mode: 'own' }), status('PT409'));
    await session(ids.admin);
    assert.deepEqual(await read(ids.available), availableDraft);
  });

  await suite.test('selling within SQL captures one immutable private snapshot and shares transaction fate', async () => {
    await session(ids.sales);
    await db.exec('begin');
    await setStockStatus(ids.available, 'sold', '2026-12-07T12:00:00Z');
    assert.equal((await read(ids.available)).kind, 'sold');
    await db.exec('rollback');
    assert.deepEqual(await read(ids.available), availableDraft);

    await setStockStatus(ids.available, 'sold', '2026-12-07T12:00:00Z');
    soldDraft = await read(ids.available);
    assert.equal(soldDraft.revision, 1);
    assert.deepEqual(soldDraft.sale_snapshot, {
      id: ids.available, status: 'sold', title: 'Auto largo', brand: 'Prueba',
      model: 'Auto', version: 'ED', year: 2024, km: 0, category: 'auto',
      images: [firstPhoto, secondPhoto], sold_at: '2026-12-07T12:00:00+00:00', mode: 'consignment',
    });
    assert.notEqual(soldDraft.id, availableDraft.id);
    await assert.rejects(() => save(availableDraft.id, 2, { mode: 'own' }), status('PT409'));
    soldDraft = await save(soldDraft.id, soldDraft.revision, {
      copy: 'Este auto ya está vendido.', crop: { feed: { x: 0.5 } },
      sale_snapshot: { images: ['untrusted'] },
    });
    assert.deepEqual(soldDraft.sale_snapshot.images, [firstPhoto, secondPhoto]);

    await db.query("update public.vehicles set status = 'sold', images = array[$2::text] where id = $1", [ids.available, thirdPhoto]);
    assert.deepEqual(await open(ids.available), soldDraft);
  });

  await suite.test('undo restores available edits; a later sale records its own photo and id', async () => {
    await setStockStatus(ids.available, 'available', '2026-12-07T12:00:00Z');
    const restored = await open(ids.available);
    assert.deepEqual(restored, { ...availableDraft, revision: availableDraft.revision + 1 });
    await assert.rejects(() => save(availableDraft.id, availableDraft.revision, availableDraft.data), status('PT409'));
    await assert.rejects(() => save(soldDraft.id, soldDraft.revision, { copy: 'Late' }), status('PT409'));
    await setStockStatus(ids.available, 'sold', '2026-12-07T13:00:00Z');
    const subsequent = await read(ids.available);
    assert.notEqual(subsequent.id, soldDraft.id);
    assert.deepEqual(subsequent.sale_snapshot.images, [thirdPhoto]);
    assert.equal(subsequent.sale_snapshot.sold_at, '2026-12-07T13:00:00+00:00');
    assert.deepEqual(subsequent.data, {});
    await assert.rejects(() => save(soldDraft.id, soldDraft.revision, { copy: 'Late' }), status('PT409'));
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::integer as count from rg_commercial_private.drafts where kind = 'sold' and vehicle_id = $1", [ids.available])).rows[0].count, 2);
  });

  await suite.test('legacy sold reads without creation and opens once even with no photos or known mode', async () => {
    await session(ids.sales);
    assert.equal(await read(ids.legacy), null);
    const legacy = await open(ids.legacy);
    assert.equal(legacy.kind, 'sold');
    assert.equal(legacy.sale_snapshot.sold_at, '2026-01-02T10:00:00+00:00');
    assert.equal(legacy.sale_snapshot.mode, null);
    assert.deepEqual(legacy.sale_snapshot.images, []);
    assert.deepEqual(await open(ids.legacy), legacy);
    await assert.rejects(() => read(ids.soldInsert), status('PT404'));
  });

  await suite.test('sold insert captures once and only supported states may open', async () => {
    await db.exec('reset role');
    await db.query(
      "insert into public.vehicles (id, status, category, images) values ($1, 'sold', 'pickup', array[$2::text])",
      [ids.soldInsert, thirdPhoto],
    );
    await session(ids.sales);
    const inserted = await read(ids.soldInsert);
    assert.equal(inserted.kind, 'sold');
    assert.deepEqual(inserted.sale_snapshot.images, [thirdPhoto]);
    assert.equal(inserted.sale_snapshot.mode, null);
    await setStockStatus(ids.soldInsert, 'incoming', null);
    await assert.rejects(() => open(ids.soldInsert), status('PT409'));
    await assert.rejects(() => save(inserted.id, inserted.revision, {}), status('PT409'));
  });
});
