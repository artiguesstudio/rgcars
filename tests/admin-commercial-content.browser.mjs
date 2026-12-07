// Run with Playwright installed, or set PLAYWRIGHT_MODULE_PATH to its index.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ids = {
  auto: '11111111-1111-4111-8111-111111111111',
  moto: '22222222-2222-4222-8222-222222222222',
  pickup: '33333333-3333-4333-8333-333333333333',
  historical: '44444444-4444-4444-8444-444444444444',
  incomplete: '55555555-5555-4555-8555-555555555555',
};
const photo = '/imagenes/servicios/consignacion-hero.webp';
const otherPhoto = '/imagenes/servicios/consignacion-stock.webp';
const retryPath = '/imagenes/fixture-retry.webp';
const rowDefaults = { currency: 'ARS', price: 16750000, minimum_down_payment: 4600000,
  year: 2024, km: 39000, plate: '', status: 'available', published_at: '2026-01-12T00:00:00Z',
  sold_at: null, engine: '2.0 naftero', transmission: 'Automática', drivetrain: 'Delantera',
  images: [photo, otherPhoto] };
const initialRows = [
  { ...rowDefaults, id: ids.auto, title: 'Ford Focus Titanium', brand: 'Ford', model: 'Focus', version: 'Titanium', category: 'auto' },
  { ...rowDefaults, id: ids.moto, title: 'Honda CB 300F', brand: 'Honda', model: 'CB 300F', category: 'moto', price: null, minimum_down_payment: null },
  { ...rowDefaults, id: ids.pickup, title: 'Nissan Frontier Pro4X', brand: 'Nissan', model: 'Frontier', category: 'camioneta', images: [retryPath] },
  { ...rowDefaults, id: ids.historical, title: 'Unidad histórica', brand: 'Renault', model: 'Master', category: 'otro', status: 'sold', price: null, minimum_down_payment: null },
  { ...rowDefaults, id: ids.incomplete, title: 'Unidad sin precio', brand: 'VW', model: 'Polo', category: 'auto', price: null },
];
let failPhoto = true;
let failedPhotoRequests = 0;
const mime = new Map([['.html', 'text/html'], ['.js', 'text/javascript'], ['.mjs', 'text/javascript'],
  ['.css', 'text/css'], ['.svg', 'image/svg+xml'], ['.ttf', 'font/ttf'], ['.png', 'image/png'], ['.webp', 'image/webp']]);
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/api/job-applications.php') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (pathname === '/api/inspections.php' && request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const { action } = JSON.parse(Buffer.concat(chunks));
      const data = action === 'capabilities' ? { can_edit: true, can_approve: false } : [];
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
      return;
    }
    if (pathname === retryPath && failPhoto) {
      failedPhotoRequests += 1;
      response.writeHead(503).end();
      return;
    }
    const filename = path.resolve(root, `.${pathname === retryPath ? photo : pathname}`);
    if (!filename.startsWith(path.resolve(root) + path.sep)) { response.writeHead(403).end(); return; }
    const bytes = await readFile(filename);
    response.writeHead(200, { 'Content-Type': mime.get(path.extname(filename)) || 'application/octet-stream' }).end(bytes);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const playwright = process.env.PLAYWRIGHT_MODULE_PATH;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
let browser;

async function makePage(email, viewport = { width: 1366, height: 960 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', acceptDownloads: true });
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  await context.addInitScript(({ email, initialRows }) => {
    const session = { auth: {}, access_token: 'fixture', user: { id: 'fixture-user', email } };
    const rows = structuredClone(initialRows);
    const drafts = [];
    const calls = [];
    const writes = [];
    let draftId = 0;
    const activeDraft = row => drafts.findLast(draft => draft.vehicle_id === row.id
      && draft.kind === (row.status === 'sold' ? 'sold' : 'available') && !draft.closed_at);
    const createDraft = row => {
      const draft = { id: `fixture-draft-${++draftId}`, vehicle_id: row.id,
        kind: row.status === 'sold' ? 'sold' : 'available', revision: 1, data: {},
        sale_snapshot: row.status === 'sold' ? structuredClone(row) : null, closed_at: null };
      drafts.push(draft);
      return draft;
    };
    const from = table => {
      let isSingle = false;
      let id;
      let changes;
      const query = {
        select: () => query, order: () => query, limit: () => query, gte: () => query,
        is: () => query, in: () => query, neq: () => query, or: () => query, range: () => query,
        eq: (key, value) => { if (key === 'id') id = value; return query; },
        single: () => { isSingle = true; return query; },
        maybeSingle: () => { isSingle = true; return query; },
        update: value => { changes = value; return query; },
        then: resolve => {
          const result = table === 'vehicles' ? rows.filter(row => !id || row.id === id) : [];
          for (const row of changes ? result : []) {
            const previous = row.status;
            Object.assign(row, changes);
            writes.push({ id: row.id, previous, status: row.status });
            if (previous !== 'sold' && row.status === 'sold') createDraft(row);
            if (previous === 'sold' && row.status !== 'sold') {
              const sold = drafts.findLast(draft => draft.vehicle_id === row.id && draft.kind === 'sold' && !draft.closed_at);
              if (sold) sold.closed_at = new Date().toISOString();
            }
          }
          resolve({ data: structuredClone(isSingle ? result[0] || null : result), error: null });
        },
      };
      return query;
    };
    const rpc = async (name, options) => {
      calls.push({ name, options: structuredClone(options) });
      let draft;
      if (name === 'rg_commercial_read' || name === 'rg_commercial_open') {
        const row = rows.find(vehicle => vehicle.id === options.p_vehicle_id);
        if (!row || !['available', 'sold'].includes(row.status)) return { data: null, error: null };
        draft = activeDraft(row);
        if (!draft && name === 'rg_commercial_open') draft = createDraft(row);
      } else if (name === 'rg_commercial_save') {
        draft = drafts.find(entry => entry.id === options.p_draft_id);
        if (!draft || draft.revision !== options.p_revision) return { error: { message: 'Revisión de prueba desactualizada' } };
        draft.revision += 1;
        draft.data = structuredClone(options.p_data);
      } else return { error: { message: `RPC inesperada ${name}` } };
      return { data: structuredClone(draft || null), error: null };
    };
    const invoke = async (name, { body }) => {
      calls.push({ name, options: structuredClone(body) });
      if (name !== 'vehicle-commercial-content') return { error: { message: 'Función inesperada' } };
      if (window.fixture.failGenerator) {
        window.fixture.failGenerator = false;
        return { data: null, error: { context: { json: async () => ({ error: 'Falla controlada del generador' }) } } };
      }
      const row = rows.find(vehicle => vehicle.id === body.vehicle_id);
      const { commercialVehicle, generateCommercialFallback } = await import('/admin/commercial-domain.mjs?v=20261207-contenido');
      const unit = commercialVehicle(row, { modality: activeDraft(row)?.data.mode });
      const pieces = generateCommercialFallback(unit, {
        kind: body.kind, variants: body.variants, avoidAngle: body.avoid_angle, previousAngle: body.previous_angle,
      });
      return { data: { pieces }, error: null };
    };
    window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session } }) }, from, rpc, functions: { invoke } }) };
    window.fixture = { rows, drafts, calls, writes, failGenerator: false, clipboard: '' };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.fixture.clipboard = text; } },
    });
  }, { email, initialRows });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/admin/admin.html#vehicles`);
  return { context, page, errors };
}

const panelSelector = '#vehicleCommercialDialog';
const preview = format => `[data-cc-preview="${format}"] canvas`;
const stock = '[data-vehicle-pane="stock"]';
function stockContent(page, id) { return page.locator(`${stock} [data-vehicle-content="${id}"]`); }
function statusAction(page, id, status) { return page.locator(`${stock} [data-st="${id}"][data-v="${status}"]`); }
function card(panel, title) { return panel.locator('.cc-card').filter({ has: panel.page().getByRole('heading', { name: title, exact: true }) }); }
const draftText = locator => locator.locator(':scope > .cc-text').innerText();
const busy = page => page.locator('[data-cc-body][aria-busy="true"]').waitFor({ state: 'hidden' });

try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
  const { page, errors } = await makePage('ventas@rgcars.com.ar');
  const panel = page.locator(panelSelector);
  const close = () => panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
  const formTab = page.locator('[data-vehicle-panel="stock"]');
  await page.locator(`${stock} [data-edit="${ids.auto}"]`).click();
  const mode = page.locator('#vehicleCommercialMode');
  await mode.selectOption('own');
  await page.getByText('Modalidad guardada.', { exact: true }).waitFor();
  await page.locator('[data-cc-entry="post"]').click();
  const copyCard = card(panel, 'Copy de la publicación');
  await copyCard.locator(':scope > .cc-text').waitFor();
  const ownCopy = await draftText(copyCard);
  assert.match(ownCopy, /\$ 16\.750\.000/);
  assert.match(ownCopy, /\$ 4\.600\.000/);
  assert.deepEqual(await panel.locator(preview('feed')).evaluate(c => [c.width, c.height]), [1080, 1350]);
  assert.deepEqual(await panel.locator(preview('story')).evaluate(c => [c.width, c.height]), [1080, 1920]);
  const feedBefore = await panel.locator(preview('feed')).evaluate(c => c.toDataURL());
  await panel.locator('[data-cc-crop-panel="story"] summary').click();
  await panel.locator('[data-cc-format="story"][data-cc-crop="zoom"]').press('ArrowRight');
  await page.waitForFunction(id => window.fixture.drafts.find(draft => draft.vehicle_id === id)?.data.crops?.story.zoom > 1, ids.auto);
  await busy(page);
  assert.equal(await panel.locator(preview('feed')).evaluate(c => c.toDataURL()), feedBefore);
  const downloadPromise = page.waitForEvent('download');
  await panel.locator('[data-cc-command="download"][data-value="feed"]').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /-feed\.jpg$/);
  const jpeg = await readFile(await download.path());
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
  await busy(page);
  await panel.locator('[data-cc-modal-mode]').selectOption('consignment');
  await copyCard.locator('.cc-proposal').waitFor();
  await copyCard.getByRole('button', { name: 'Aplicar propuesta' }).click();
  await busy(page);
  const consignedCopy = await draftText(copyCard);
  assert.match(consignedCopy, /Precio final: \$ 16\.750\.000/);
  assert.match(consignedCopy, /Entrega mínima: \$ 4\.600\.000/);
  assert.doesNotMatch(consignedCopy, /\b(?:RTO|service|transferencia|cuotas|garantía)\b/i);
  const editedCopy = consignedCopy.replace(/^¿[^?]+\?/, '¿Querés conocer este Focus?');
  assert.notEqual(editedCopy, consignedCopy);
  await copyCard.getByRole('button', { name: 'Editar', exact: true }).click();
  await copyCard.locator('textarea').fill(editedCopy);
  await copyCard.getByRole('button', { name: 'Guardar', exact: true }).click();
  await copyCard.locator(':scope > .cc-text').waitFor();
  await panel.getByRole('button', { name: 'Usar foto 2', exact: true }).click();
  await panel.getByRole('button', { name: 'Usar foto 2', exact: true }).and(panel.locator('[aria-pressed="true"]')).waitFor();
  assert.equal(await draftText(copyCard), editedCopy);
  await panel.locator(preview('story')).waitFor();
  await page.evaluate(id => { window.fixture.rows.find(row => row.id === id).price = 17250000; }, ids.auto);
  await panel.locator('[data-cc-command="download"][data-value="feed"]').click();
  await panel.getByText(/actualicé los importes/i).waitFor();
  const updatedCopy = await draftText(copyCard);
  assert.match(updatedCopy, /Precio final: \$ 17\.250\.000/);
  assert.match(updatedCopy, /Entrega mínima: \$ 4\.600\.000/);
  assert.equal(updatedCopy.split('\n')[0], editedCopy.split('\n')[0]);
  await copyCard.getByRole('button', { name: 'Copiar texto', exact: true }).click();
  await panel.getByText('Texto copiado.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.clipboard), updatedCopy);

  await close();
  await page.locator('[data-cc-entry="scripts"]').click();
  const guionA = card(panel, 'Guion A');
  const guionB = card(panel, 'Guion B');
  await guionA.locator(':scope > .cc-text').waitFor();
  await guionB.locator(':scope > .cc-text').waitFor();
  const originalA = await draftText(guionA);
  const originalB = await draftText(guionB);
  assert.notEqual(originalA, originalB);
  const editedB = originalB.replace('Escribime', 'Mandame un mensaje con');
  await guionB.getByRole('button', { name: 'Editar' }).click();
  await guionB.locator('textarea').fill(editedB);
  await guionB.getByRole('button', { name: 'Guardar', exact: true }).click();
  await guionB.locator(':scope > .cc-text').waitFor();
  assert.equal(await draftText(guionB), editedB);
  await page.evaluate(() => { window.fixture.failGenerator = true; });
  await guionA.getByRole('button', { name: 'Regenerar', exact: true }).click();
  await panel.getByText('Falla controlada del generador', { exact: true }).waitFor();
  assert.equal(await draftText(guionA), originalA);
  await busy(page);
  await guionA.getByRole('button', { name: 'Regenerar', exact: true }).click();
  await guionA.locator('.cc-proposal').waitFor();
  await guionA.getByRole('button', { name: 'Aplicar propuesta' }).click();
  await guionA.locator('.cc-proposal').waitFor({ state: 'hidden' });
  assert.notEqual(await draftText(guionA), originalA);
  await close();
  await page.locator('[data-cc-entry="scripts"]').click();
  await guionB.locator(':scope > .cc-text').waitFor();
  assert.equal(await draftText(guionB), editedB);
  const availableDraft = await page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id), ids.auto);
  assert.notEqual(availableDraft.data.A.angle, availableDraft.data.B.angle);

  await close();
  await formTab.click();
  await stockContent(page, ids.incomplete).click();
  await panel.getByText(/completá el precio final/i).waitFor();
  assert.equal(await panel.locator(preview('feed')).count(), 0);
  await close();

  for (const [id, label] of [[ids.auto, 'VENDIDO'], [ids.moto, 'VENDIDA']]) {
    if (id === ids.moto) {
      await page.locator('[data-vehicle-panel="prices"]').click();
      await page.locator(`[data-price-status="${id}"]`).selectOption('sold');
      await page.locator(`[data-price-save="${id}"]`).click();
      await formTab.click();
    } else {
      await statusAction(page, id, 'sold').click();
    }
    await page.waitForFunction(id => window.fixture.rows.find(row => row.id === id)?.status === 'sold', id);
    await stockContent(page, id).filter({ hasText: 'Abrir material de venta' }).click();
    await panel.getByText(label, { exact: true }).waitFor();
    await panel.locator(preview('feed')).waitFor();
    await panel.locator(preview('story')).waitFor();
    const saleText = await draftText(copyCard);
    assert.match(saleText, label === 'VENDIDO' ? /Este auto.*vendido/is : /Esta moto.*vendida/is);
    assert.doesNotMatch(saleText, /\$|entrega mínima|precio final|cuotas/i);
    const first = await page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id && draft.kind === 'sold'), id);
    assert.equal(first.data.artwork, 'ready');
    await close();
    await statusAction(page, id, 'sold').click();
    await stockContent(page, id).click();
    await copyCard.locator(':scope > .cc-text').waitFor();
    assert.equal(await draftText(copyCard), saleText);
    const matches = await page.evaluate(id => window.fixture.drafts.filter(draft => draft.vehicle_id === id && draft.kind === 'sold'), id);
    assert.deepEqual(matches.map(draft => draft.id), [first.id]);
    await close();
  }

  await page.locator(`${stock} [data-edit="${ids.pickup}"]`).click();
  await page.locator('#status').selectOption('sold');
  await page.locator('#save').click();
  await formTab.click();
  await page.waitForFunction(id => window.fixture.rows.find(row => row.id === id)?.status === 'sold', ids.pickup);
  await stockContent(page, ids.pickup).click();
  await panel.getByText('VENDIDA', { exact: true }).waitFor();
  await panel.locator('[data-cc-preview="feed"]').getByText(/No se pudo abrir la foto/).waitFor();
  assert.ok(failedPhotoRequests > 0);
  assert.notEqual(await page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id)?.data.artwork, ids.pickup), 'ready');
  await close();
  failPhoto = false;
  await stockContent(page, ids.pickup).click();
  await panel.locator(preview('feed')).waitFor();
  await panel.locator(preview('story')).waitFor();
  assert.match(await draftText(copyCard), /Esta camioneta.*vendida/is);
  assert.equal(await page.evaluate(id => window.fixture.drafts.filter(draft => draft.vehicle_id === id && draft.kind === 'sold').length, ids.pickup), 1);
  await close();

  await stockContent(page, ids.historical).click();
  await panel.locator('[data-cc-gender]').selectOption('VENDIDO');
  await panel.locator(preview('feed')).waitFor();
  assert.match(await draftText(copyCard), /Este vehículo.*vendido/is);
  await close();
  await stockContent(page, ids.historical).click();
  await panel.getByText('VENDIDO', { exact: true }).waitFor();
  assert.equal(await panel.locator('[data-cc-gender]').count(), 0);
  assert.deepEqual(errors, []);

  const mobile = await makePage('ventas@rgcars.com.ar', { width: 390, height: 844 });
  const mobilePanel = mobile.page.locator(panelSelector);
  await stockContent(mobile.page, ids.auto).click();
  await mobilePanel.locator('[data-cc-modal-mode]').selectOption('consignment');
  await mobilePanel.locator(preview('story')).waitFor();
  const fits = await mobilePanel.evaluate(dialog => {
    const bounds = dialog.getBoundingClientRect();
    return bounds.right <= innerWidth && bounds.left >= 0
      && dialog.querySelector('[data-cc-body]').scrollWidth <= dialog.querySelector('[data-cc-body]').clientWidth + 1;
  });
  assert.equal(fits, true);
  assert.deepEqual(mobile.errors, []);

  const workshop = await makePage('taller@rgcars.com.ar');
  await workshop.page.getByText('No hay vehículos disponibles.', { exact: true }).waitFor();
  assert.equal(await workshop.page.locator('[data-vehicle-content], [data-cc-entry]').count(), 0);
  assert.equal(await workshop.page.evaluate(() => window.fixture.calls.length), 0);
  assert.deepEqual(workshop.errors, []);
  console.log('Flujo comercial integrado verificado en escritorio y celular, con venta, recuperación y permisos.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
