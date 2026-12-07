// Run with Playwright installed, or set PLAYWRIGHT_MODULE_PATH to its index.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.COMMERCIAL_BROWSER_SITE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const evidenceDir = process.env.COMMERCIAL_BROWSER_EVIDENCE;
const baseline = process.argv.includes('--baseline');
const soldBaseline = process.argv.includes('--sold-baseline');
const soldOnly = process.argv.includes('--sold-only');
const coversBaseline = process.argv.includes('--covers-baseline');
const coversOnly = process.argv.includes('--covers-only');
const testCovers = coversBaseline || coversOnly;
if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
const evidence = { simulated: true, baseline: baseline || soldBaseline || coversBaseline, texts: {}, contrast: {}, artwork: {} };
async function capture(page, name) {
  if (!evidenceDir) return;
  await page.screenshot({ path: path.join(evidenceDir, `${name}.png`), animations: 'disabled' });
}
async function saveEvidence() {
  if (evidenceDir) await writeFile(path.join(evidenceDir, coversBaseline ? 'portadas-antes-simulado.json'
    : coversOnly ? 'portadas-despues-simulado.json' : soldBaseline ? 'vendidos-antes-simulado.json'
    : soldOnly ? 'vendidos-despues-simulado.json' : baseline ? 'evidencia-antes-simulada.json' : 'evidencia-despues-simulada.json'),
    JSON.stringify(evidence, null, 2) + '\n');
}
const ids = {
  auto: '11111111-1111-4111-8111-111111111111',
  moto: '22222222-2222-4222-8222-222222222222',
  pickup: '33333333-3333-4333-8333-333333333333',
  historical: '44444444-4444-4444-8444-444444444444',
  incomplete: '55555555-5555-4555-8555-555555555555',
  tiggo: '66666666-6666-4666-8666-666666666666',
  ecoHistorical: '77777777-7777-4777-8777-777777777777',
  ecoNew: '88888888-8888-4888-8888-888888888888',
  manualCopy: '99999999-9999-4999-8999-999999999999',
};
const photo = '/imagenes/servicios/consignacion-hero.webp';
const otherPhoto = '/imagenes/servicios/consignacion-stock.webp';
const retryPath = '/imagenes/fixture-retry.webp';
const ecoPhoto = '/imagenes/fixture-ecosport.webp';
const savedEcoPhoto = process.env.COMMERCIAL_SOLD_FIXTURE_PHOTO;
const coverPhotoPaths = ['/uploads/vehicles/fixture-tiggo/portada-1.jpg', '/uploads/vehicles/fixture-tiggo/portada-2.jpg'];
const savedCoverPhotos = [process.env.COMMERCIAL_COVER_FIXTURE_PHOTO, process.env.COMMERCIAL_COVER_ALT_PHOTO];
const oldSaleCopy = 'Este auto, Ford Eco Sport, ya está vendido.\n\nMirá las unidades disponibles en RG Cars TDF:\nhttps://rgcars.com.ar/#explorar-stock';
const manualSaleCopy = 'Vendida la Duster! Gracias a quienes eligen RG Cars.\n\nConsultanos por otra camioneta o mirá el stock en https://rgcars.com.ar/#explorar-stock';
const savedEcoCrops = { feed: { x: 0, y: -.3, zoom: 2.1 }, story: { x: 0, y: -.3, zoom: 2.1 } };
const eco = { title: 'Ford Eco Sport S 1.5L', brand: 'Ford', model: 'Eco Sport', version: null, year: 2020,
  images: [ecoPhoto], category: soldBaseline ? 'auto' : 'camioneta', price: null, minimum_down_payment: null };
const rowDefaults = { currency: 'ARS', price: 16750000, minimum_down_payment: 4600000,
  year: 2024, km: 39000, plate: '', status: 'available', published_at: '2026-01-12T00:00:00Z',
  sold_at: null, engine: '2.0 naftero', transmission: 'Automática', drivetrain: 'Delantera',
  images: [photo, otherPhoto] };
const initialRows = [
  { ...rowDefaults, id: ids.auto, title: 'Toyota Etios', brand: 'Toyota', model: 'Etios', version: null, category: 'auto',
    price: 16500000, minimum_down_payment: 4950000, engine: null, transmission: 'Manual (6 velocidades)',
    year: 2018, fuel_type: 'Nafta', color: 'Gris Plata', featured_equipment: [] },
  { ...rowDefaults, id: ids.tiggo, title: testCovers ? 'Chery Tiggo 4 Pro Luxury 1.5T CVT' : 'Chery Tiggo', brand: 'Chery', model: 'Tiggo',
    category: 'camioneta', price: 23900000, minimum_down_payment: 7170000, engine: null, transmission: 'Automática CVT',
    year: 2025, fuel_type: 'Nafta', color: 'Gris Plata', featured_equipment: [], km: testCovers ? null : rowDefaults.km,
    images: testCovers ? coverPhotoPaths : rowDefaults.images },
  { ...rowDefaults, id: ids.moto, title: 'Honda CB 300F', brand: 'Honda', model: 'CB 300F', category: 'moto', price: null, minimum_down_payment: null },
  { ...rowDefaults, id: ids.pickup, title: 'Nissan Frontier Pro4X', brand: 'Nissan', model: 'Frontier', category: 'camioneta', images: [retryPath] },
  { ...rowDefaults, id: ids.historical, title: 'Unidad histórica', brand: 'Renault', model: 'Master', category: 'otro', status: 'sold', price: null, minimum_down_payment: null },
  { ...rowDefaults, id: ids.incomplete, title: 'Unidad sin precio', brand: 'VW', model: 'Polo', category: 'auto', price: null },
  { ...rowDefaults, ...eco, id: ids.ecoHistorical, status: 'sold', sold_at: '2026-11-14T11:00:00Z' },
  { ...rowDefaults, ...eco, id: ids.ecoNew, category: 'SUV', status: 'available' },
  { ...rowDefaults, id: ids.manualCopy, title: 'Renault Duster', brand: 'Renault', model: 'Duster', category: 'camioneta', status: 'sold' },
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
    const coverPhotoIndex = coverPhotoPaths.indexOf(pathname);
    if (coverPhotoIndex !== -1) {
      const file = savedCoverPhotos[coverPhotoIndex];
      const placeholder = coverPhotoIndex === 0 ? photo : otherPhoto;
      const bytes = await readFile(file || path.join(root, placeholder));
      response.writeHead(200, { 'Content-Type': file ? 'image/jpeg' : 'image/webp' }).end(bytes);
      return;
    }
    if (pathname === ecoPhoto && savedEcoPhoto) {
      response.writeHead(200, { 'Content-Type': 'image/webp' }).end(await readFile(savedEcoPhoto));
      return;
    }
    const sourcePath = [retryPath, ecoPhoto].includes(pathname) ? photo : pathname;
    const filename = path.resolve(root, `.${sourcePath}`);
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

async function makePage(email, viewport = { width: 1366, height: 960 }, { oldCoverDraft = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch: viewport.width < 500, serviceWorkers: 'block', acceptDownloads: true });
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  await context.addInitScript(({ email, initialRows, baseline, saleSeeds, oldCoverDraft }) => {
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
    const tiggo = rows.find(row => row.brand === 'Chery');
    const tiggoDraft = createDraft(tiggo);
    tiggoDraft.data.mode = 'own';
    if (oldCoverDraft) {
      tiggoDraft.data.photoUrl = tiggo.images[0];
      tiggoDraft.data.crops = { feed: { x: 0, y: 0, zoom: 1 }, story: { x: 0, y: 0, zoom: 1 } };
      tiggoDraft.data.copy = {
        text: 'Mirá la Tiggo y conocé su caja CVT.\n\nPrecio final: $ 23.900.000\nEntrega mínima: $ 7.170.000\n\nEscribinos para coordinar una visita.',
        kind: 'copy', offer: { currency: 'ARS', priceKey: '23900000', downPaymentKey: '7170000', modality: 'own', transferIncluded: false },
      };
    }
    const legacy = createDraft(rows.find(row => row.id === saleSeeds.ecoHistorical));
    legacy.sale_snapshot.category = 'auto';
    legacy.data = { copy: { version: 0, text: saleSeeds.oldSaleCopy }, artwork: 'pending',
      crops: saleSeeds.savedEcoCrops, photoUrl: saleSeeds.ecoPhoto };
    const manual = createDraft(rows.find(row => row.id === saleSeeds.manualCopy));
    manual.sale_snapshot.category = 'auto';
    manual.data = { copy: { kind: 'sold_copy', text: saleSeeds.manualSaleCopy }, artwork: 'ready' };
    const counters = new Map();
    const scriptHooks = [
      '¿Querés un auto para usar todos los días?', '¿Buscás tu próximo auto compacto?', '¿Seguís buscando un auto para moverte por la ciudad?',
      '¿Qué te gustaría encontrar en tu próximo auto?', '¿Ya sabés qué auto te gustaría probar?', '¿Querés mirar otra opción para tus recorridos diarios?',
    ];
    const copyHooks = [
      'Elegí una unidad para tus recorridos de todos los días.', 'Una opción para moverte a tu ritmo.',
      'Encontrá un auto para sumar a tu rutina.', 'Buscá una unidad que puedas conocer en persona.',
      'Elegí tu próxima unidad en Río Grande.', 'Acercate a conocer tu próximo auto.',
    ];
    const invoke = async (name, { body }) => {
      calls.push({ name, options: structuredClone(body) });
      if (name !== 'vehicle-commercial-content') return { error: { message: 'Función inesperada' } };
      if (window.fixture.failGenerator) {
        window.fixture.failGenerator = false;
        return { data: null, error: { context: { json: async () => ({ error: 'Falla controlada del generador' }) } } };
      }
      const row = rows.find(vehicle => vehicle.id === body.vehicle_id);
      if (window.fixture.holdNextGenerator) {
        window.fixture.holdNextGenerator = false;
        await new Promise(resolve => { window.fixture.releaseGenerator = resolve; });
      }
      if (baseline) {
        const { commercialVehicle, generateCommercialFallback } = await import('/admin/commercial-domain.mjs');
        const unit = commercialVehicle(row, { modality: activeDraft(row)?.data.mode });
        const pieces = generateCommercialFallback(unit, {
          kind: body.kind, variants: body.variants, avoidAngle: body.avoid_angle, previousAngle: body.previous_angle,
        });
        return { data: { pieces, notice: 'Usamos una propuesta basada en la ficha' }, error: null };
      }
      if (body.kind === 'sold_copy') {
        const manual = activeDraft(row)?.data.gender;
        const feminine = manual ? manual === 'VENDIDA' : row.category !== 'auto';
        const article = feminine ? (row.category === 'moto' ? 'Esta moto' : 'Esta camioneta') : 'Este auto';
        const label = feminine ? 'vendida' : 'vendido';
        const key = `${row.id}/sold_copy`;
        const sequence = counters.get(key) || 0;
        counters.set(key, sequence + 1);
        const constructions = [
          `${article}, ${row.title}, ya está ${label}. Mirá el stock disponible de RG Cars TDF`,
          `${row.title} quedó ${label}! Gracias por elegir RG Cars. Conocé las unidades que tenemos hoy`,
          `Buscabas ${row.title}? Ya está ${label}. Escribinos para ver qué otras unidades tenemos`,
          `Cerramos la venta de ${row.title}. Ya está ${label}! Encontrá tu próxima unidad en nuestro stock`,
          `${row.title} ya figura como ${label}. Si estás buscando otra unidad, mirá el stock de RG Cars`,
          `Gracias por confiar en RG Cars. ${row.title} está ${label}! Consultá por las unidades disponibles`,
        ];
        const text = `${constructions[sequence % constructions.length]}.\n\nhttps://rgcars.com.ar/#explorar-stock`;
        return { data: { pieces: { copy: { text, kind: 'sold_copy', origin: 'editorial_sold', gender: feminine ? 'feminine' : 'masculine' } } }, error: null };
      }
      const pieces = Object.fromEntries((body.kind === 'copy' ? ['copy'] : body.variants || ['A', 'B']).map(label => {
        const key = `${row.id}/${label}`;
        const attempt = counters.get(key) || 0;
        counters.set(key, attempt + 1);
        const isTiggo = row.brand === 'Chery';
        const angle = label === 'B' ? 'anio' : 'caja';
        const fact = label === 'B'
          ? isTiggo ? 'Es modelo 2025, si estás buscando unidades de ese año.' : 'Es modelo 2018, si ese año está entre tus opciones.'
          : isTiggo ? 'La caja automática CVT te permite manejar sin tener que pasar los cambios.' : 'Con la manual de seis velocidades, vos elegís cuándo cambiar de marcha.';
        const hook = label === 'B' ? '¿En qué año estás buscando tu próximo vehículo?' : scriptHooks[attempt % scriptHooks.length];
        const copyHook = body.mode === 'consignment' ? 'Si buscás una unidad en consignación, conocé esta opción.' : copyHooks[attempt % copyHooks.length];
        const detail = label === 'copy' ? copyHook : hook;
        const template = label === 'copy'
          ? `${detail} Mirá ${row.title}. ${fact}\n\nPrecio final: {{precio_final}}\nEntrega mínima: {{entrega_minima}}\n\nMandanos «${row.model}» por WhatsApp para coordinar una visita.`
          : `${detail} Mirá ${row.title}. ${fact} Vale {{precio_final}}. Entrega mínima de {{entrega_minima}}. Escribime «${row.model}» y coordinamos una visita.`;
        return [label, { template, angle, kind: body.kind }];
      }));
      return { data: { pieces }, error: null };
    };
    window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session } }) }, from, rpc, functions: { invoke } }) };
    window.fixture = { rows, drafts, calls, writes, failGenerator: false, clipboard: '' };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.fixture.clipboard = text; } },
    });
  }, { email, initialRows, baseline, oldCoverDraft, saleSeeds: { ecoHistorical: ids.ecoHistorical, manualCopy: ids.manualCopy,
    oldSaleCopy, manualSaleCopy, savedEcoCrops, ecoPhoto } });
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

async function captureContrast(panel, buttons) {
  const ratios = {};
  for (const label of buttons) {
    ratios[label] = await panel.getByRole('button', { name: label, exact: true }).first().evaluate(button => {
      const components = color => color.match(/[0-9.]+/g)?.map(Number) || [0, 0, 0, 0];
      const composite = (color, background) => {
        const alpha = color[3] ?? 1;
        return color.slice(0, 3).map((channel, index) => channel * alpha + background[index] * (1 - alpha));
      };
      const layers = [];
      for (let element = button; element; element = element.parentElement) layers.push(getComputedStyle(element).backgroundColor);
      const background = layers.reverse().reduce((back, foreground) => composite(components(foreground), back), [255, 255, 255]);
      const foreground = composite(components(getComputedStyle(button).color), background);
      const luminance = color => color.map(channel => channel / 255).map(value => value <= .04045
        ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const a = luminance(background);
      const b = luminance(foreground);
      return Math.round((Math.max(a, b) + .05) / (Math.min(a, b) + .05) * 100) / 100;
    });
  }
  return ratios;
}

async function generatorCalls(page) {
  return page.evaluate(() => window.fixture.calls.filter(call => call.name === 'vehicle-commercial-content').map(call => call.options));
}

async function baselineFlow() {
  const { page } = await makePage('ventas@rgcars.com.ar');
  const panel = page.locator(panelSelector);
  for (const [id, name, key] of [[ids.auto, 'Etios', 'etios'], [ids.tiggo, 'Tiggo', 'tiggo']]) {
    await page.locator(`${stock} [data-edit="${id}"]`).click();
    if (id === ids.auto) {
      await page.locator('#vehicleCommercialMode').selectOption('own');
      await page.getByText('Modalidad guardada.', { exact: true }).waitFor();
    }
    await page.locator('[data-cc-entry="scripts"]').click();
    const scriptA = card(panel, 'Guion A');
    const scriptB = card(panel, 'Guion B');
    await scriptB.locator(':scope > .cc-text').waitFor();
    evidence.texts[name] = { A: await draftText(scriptA), B: await draftText(scriptB) };
    evidence.contrast[`${name} guiones`] = await captureContrast(panel, ['Guiones A/B', 'Portadas y copy', 'Cerrar']);
    await capture(page, `antes-${key}-guiones-escritorio`);
    await scriptA.getByRole('button', { name: 'Regenerar', exact: true }).click();
    await scriptA.locator('.cc-proposal').waitFor();
    evidence.texts[name].propuestaA = await scriptA.locator('.cc-proposal .cc-text').innerText();
    evidence.texts[name].generarOtraVisible = await scriptA.getByRole('button', { name: 'Generar otra', exact: true }).count() > 0;
    await capture(page, `antes-${key}-propuesta-escritorio`);
    await panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
    const beforePost = (await generatorCalls(page)).length;
    await page.locator('[data-cc-entry="post"]').click();
    const copy = card(panel, 'Copy de la publicación');
    await copy.locator(':scope > .cc-text').waitFor();
    await panel.locator(preview('feed')).waitFor();
    evidence.texts[name].copy = await draftText(copy);
    evidence.texts[name].generaAlAbrirPortadas = (await generatorCalls(page)).length > beforePost;
    await capture(page, `antes-${key}-portadas-escritorio`);
    await panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.locator('[data-vehicle-panel="stock"]').click();
  }
  await saveEvidence();
  console.log('Versión anterior reproducida con respuestas simuladas: contraste, generación automática y propuesta sin Generar otra.');
}

async function compareArtworkDownload(page, panel, format, id, { sold = false } = {}) {
  const height = format === 'feed' ? 1350 : 1920;
  const coordinates = [[45, 40], [540, 160], [410, Math.round(height * .38)], [620, Math.round(height * .64)], [760, height - 90]];
  const canvas = panel.locator(preview(format));
  const reference = await canvas.evaluate((surface, coordinates) => ({
    width: surface.width, height: surface.height,
    pixels: coordinates.map(([x, y]) => Array.from(surface.getContext('2d').getImageData(x, y, 1, 1).data).slice(0, 3)),
  }), coordinates);
  assert.deepEqual([reference.width, reference.height], [1080, height]);
  if (evidenceDir) {
    const png = await canvas.evaluate(surface => surface.toDataURL('image/png'));
    await writeFile(path.join(evidenceDir, `${id}-${format}-vista-previa.png`), Buffer.from(png.split(',')[1], 'base64'));
  }
  const pending = page.waitForEvent('download');
  await panel.locator(`[data-cc-command="download"][data-value="${format}"]`).click();
  const file = await pending;
  assert.match(file.suggestedFilename(), new RegExp(`-${sold ? 'venta-' : ''}${format}\\.jpg$`));
  const jpeg = await readFile(await file.path());
  assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  const filename = evidenceDir && path.join(evidenceDir, `${id}-${format}.jpg`);
  if (filename) await writeFile(filename, jpeg);

  const imageTab = await browser.newPage({ viewport: { width: 1080, height } });
  try {
    await imageTab.goto(filename ? pathToFileURL(filename).href : `data:image/jpeg;base64,${jpeg.toString('base64')}`);
    const decoded = await imageTab.locator('img').evaluate(async (image, samplePoints) => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return {
        width: canvas.width, height: canvas.height,
        pixels: samplePoints.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3)),
      };
    }, coordinates);
    assert.deepEqual([decoded.width, decoded.height], [1080, height]);
    const differences = reference.pixels.flatMap((pixel, index) => pixel.map((channel, c) => Math.abs(channel - decoded.pixels[index][c])));
    const meanDifference = differences.reduce((sum, difference) => sum + difference, 0) / differences.length;
    assert.ok(meanDifference <= 12, `La vista y el JPG difieren en ${meanDifference} niveles promedio (${id} ${format})`);
    evidence.artwork[`${id}/${format}`] = { width: decoded.width, height: decoded.height, jpegOpenedOutsideBackoffice: true, meanSampleRgbDifference: meanDifference };
  } finally {
    await imageTab.close();
  }
  await busy(page);
  return { bytes: jpeg, hash: createHash('sha256').update(jpeg).digest('hex') };
}

async function soldFlow() {
  const { page, errors } = await makePage('ventas@rgcars.com.ar');
  const panel = page.locator(panelSelector);
  const copy = card(panel, 'Copy de la publicación');
  const proposal = copy.locator('.cc-proposal .cc-text');
  const close = () => panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
  const mark = label => panel.getByText(label, { exact: true }).filter({ visible: true }).first();
  const thumbs = () => Promise.all(['feed', 'story'].map(format => panel.locator(preview(format)).waitFor()));
  const readSale = id => page.evaluate(id => window.fixture.drafts.findLast(item => item.vehicle_id === id && item.kind === 'sold'), id);
  const viewportPixels = () => panel.locator('.cc-preview-slot canvas').evaluateAll(canvases => canvases.map(canvas => canvas.toDataURL('image/jpeg', .72)));
  const openEco = async () => {
    await stockContent(page, ids.ecoHistorical).click();
    await copy.locator(':scope > .cc-text').waitFor();
    await thumbs();
  };
  const openSavedCrop = async () => {
    for (const format of ['feed', 'story']) {
      assert.equal(await panel.locator(`[data-cc-format="${format}"][data-cc-crop="zoom"]`).inputValue(), '2.1');
      assert.equal(await panel.locator(`[data-cc-format="${format}"][data-cc-crop="y"]`).inputValue(), '-0.3');
    }
  };

  await openEco();
  await mark(soldBaseline ? 'VENDIDO' : 'VENDIDA').waitFor();
  await openSavedCrop();
  const startText = await draftText(copy);
  const initialHistory = await readSale(ids.ecoHistorical);
  const prefix = soldBaseline ? 'antes-ecosport-historica' : 'despues-ecosport-historica';
  evidence.texts.EcoSport = {
    catalogCategory: soldBaseline ? 'auto' : 'camioneta', previousSnapshotCategory: initialHistory.sale_snapshot.category,
    original: oldSaleCopy, initial: startText, crops: initialHistory.data.crops,
    photoFixture: savedEcoPhoto ? 'foto pública de esta EcoSport' : 'ilustración de prueba',
  };
  assert.deepEqual(initialHistory.data.crops, savedEcoCrops);
  if (soldBaseline) assert.equal(startText, oldSaleCopy);
  else {
    assert.match(startText, /\bvendida\b/i);
    assert.doesNotMatch(startText, /\b(?:este auto|vendido)\b/i);
    assert.equal(initialHistory.data.copy.text, oldSaleCopy, 'Abrir conserva el copy almacenado hasta acción explícita');
    assert.equal((await generatorCalls(page)).length, 0);
  }
  await capture(page, `${prefix}-placas-escritorio`);
  for (const format of ['feed', 'story']) await compareArtworkDownload(page, panel, format, prefix, { sold: true });
  await copy.getByRole('button', { name: 'Editar', exact: true }).scrollIntoViewIfNeeded();
  const actions = ['Editar', 'Regenerar copy', 'Copiar texto', 'Cerrar'];
  const desktopRatios = await captureContrast(panel, actions);
  evidence.contrast['Copy de venta en escritorio'] = desktopRatios;
  await capture(page, `${prefix}-copy-escritorio`);
  if (soldBaseline) {
    await saveEvidence();
    console.log('Flujo anterior de EcoSport reproducido. Se abrieron ambos JPG fuera del backoffice.');
    return;
  }
  for (const [name, value] of Object.entries(desktopRatios)) assert.ok(value >= 4.5, `${name}: contraste ${value}`);
  assert.deepEqual((await readSale(ids.ecoHistorical)).data, initialHistory.data, 'Descargar conserva el borrador histórico almacenado');
  const pixelsBefore = await viewportPixels();
  const options = [];
  await copy.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
  await proposal.waitFor();
  options.push(await proposal.innerText());
  for (let index = 1; index < 4; index += 1) {
    if (index === 2) await page.evaluate(() => { window.fixture.failGenerator = true; });
    await copy.getByRole('button', { name: 'Generar otra', exact: true }).click();
    if (index === 2) {
      await panel.getByText('Falla controlada del generador', { exact: true }).waitFor();
      assert.equal(await proposal.innerText(), options.at(-1));
      await panel.getByRole('button', { name: 'Reintentar', exact: true }).click();
    }
    const next = proposal.filter({ hasNotText: options.at(-1) });
    await next.waitFor();
    options.push(await next.innerText());
    assert.equal(await draftText(copy), startText);
  }
  assert.equal(new Set(options).size, 4);
  assert.ok(options.every(text => /\bvendida\b/i.test(text) && !/\b(?:vendido|cuotas|entrega mínima)\b|[¿¡$]/i.test(text)));
  const latest = (await generatorCalls(page)).at(-1);
  assert.equal(latest.kind, 'sold_copy');
  assert.equal(latest.context?.copy?.current?.text, startText);
  assert.equal(latest.context?.copy?.previous?.text, options[2]);
  await copy.locator('.cc-proposal').scrollIntoViewIfNeeded();
  await capture(page, 'despues-ecosport-historica-propuesta-escritorio');
  await copy.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
  await proposal.waitFor({ state: 'hidden' });
  assert.equal(await draftText(copy), options[3]);
  const edit = 'Vendida la EcoSport! Gracias por elegir RG Cars.\n\nMirá el stock que tenemos hoy en https://rgcars.com.ar/#explorar-stock';
  await copy.getByRole('button', { name: 'Editar', exact: true }).click();
  await copy.locator('textarea').fill(edit);
  await copy.getByRole('button', { name: 'Guardar', exact: true }).click();
  await copy.locator(':scope > .cc-text').waitFor();
  assert.equal(await draftText(copy), edit);
  await copy.getByRole('button', { name: 'Copiar texto', exact: true }).click();
  await panel.getByText('Texto copiado.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.clipboard), edit);
  await close();
  await openEco();
  assert.equal(await draftText(copy), edit);
  assert.deepEqual(await viewportPixels(), pixelsBefore);
  assert.deepEqual((await readSale(ids.ecoHistorical)).data.crops, savedEcoCrops);
  assert.equal((await readSale(ids.ecoHistorical)).id, initialHistory.id);
  assert.equal((await readSale(ids.ecoHistorical)).data.copy.origin, 'manual');
  evidence.texts.EcoSport = { ...evidence.texts.EcoSport, propuestas: options, edited: edit, clipboardAndReopenMatch: true };
  await close();

  await stockContent(page, ids.manualCopy).click();
  await mark('VENDIDA').waitFor();
  await copy.locator(':scope > .cc-text').waitFor();
  assert.equal(await draftText(copy), manualSaleCopy);
  assert.equal((await readSale(ids.manualCopy)).data.copy.text, manualSaleCopy);
  await close();

  await statusAction(page, ids.ecoNew, 'sold').click();
  await page.waitForFunction(id => window.fixture.drafts.find(item => item.vehicle_id === id && item.kind === 'sold')?.data.artwork === 'ready', ids.ecoNew);
  const newSale = await readSale(ids.ecoNew);
  assert.equal(await page.evaluate(id => window.fixture.writes.filter(write => write.id === id).length, ids.ecoNew), 1);
  await stockContent(page, ids.ecoNew).click();
  await mark('VENDIDA').waitFor();
  await thumbs();
  assert.match(await draftText(copy), /\bvendida\b/i);
  evidence.texts.EcoSportNueva = { copy: await draftText(copy), snapshotCategory: newSale.sale_snapshot.category };
  await capture(page, 'despues-ecosport-nueva-placas-escritorio');
  for (const format of ['feed', 'story']) await compareArtworkDownload(page, panel, format, 'despues-ecosport-nueva', { sold: true });
  // A deliberate manual choice must survive both reopen and regeneration, also with a known category.
  await panel.locator('[data-cc-gender]').selectOption('VENDIDO');
  await mark('VENDIDO').waitFor();
  await close();
  await stockContent(page, ids.ecoNew).click();
  await mark('VENDIDO').waitFor();
  assert.equal(await panel.locator('[data-cc-gender]').inputValue(), 'VENDIDO');
  await copy.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
  await proposal.waitFor();
  assert.match(await proposal.innerText(), /\bvendido\b/i);
  await copy.getByRole('button', { name: 'Conservar texto anterior', exact: true }).click();
  await panel.locator('[data-cc-gender]').selectOption('');
  await mark('VENDIDA').waitFor();
  assert.equal((await readSale(ids.ecoNew)).data.gender, null);
  await close();
  assert.deepEqual(errors, []);

  const mobile = await makePage('ventas@rgcars.com.ar', { width: 390, height: 844 });
  const mobilePanel = mobile.page.locator(panelSelector);
  const mobileCopy = card(mobilePanel, 'Copy de la publicación');
  await stockContent(mobile.page, ids.ecoHistorical).tap();
  await mobileCopy.locator(':scope > .cc-text').waitFor();
  await mobileCopy.getByRole('button', { name: 'Editar', exact: true }).scrollIntoViewIfNeeded();
  const mobileRatios = await captureContrast(mobilePanel, actions);
  evidence.contrast['Copy de venta en celular'] = mobileRatios;
  for (const [name, value] of Object.entries(mobileRatios)) assert.ok(value >= 4.5, `${name}: contraste móvil ${value}`);
  assert.equal(await mobile.page.evaluate(() => window.getSelection().toString()), '');
  await capture(mobile.page, 'despues-ecosport-historica-copy-celular');
  await mobileCopy.getByRole('button', { name: 'Regenerar copy', exact: true }).tap();
  await mobileCopy.locator('.cc-proposal').waitFor();
  await mobileCopy.getByRole('button', { name: 'Conservar texto anterior', exact: true }).scrollIntoViewIfNeeded();
  await capture(mobile.page, 'despues-ecosport-historica-propuesta-celular');
  await mobileCopy.getByRole('button', { name: 'Conservar texto anterior', exact: true }).tap();
  await mobilePanel.getByRole('button', { name: 'Cerrar', exact: true }).tap();
  await mobilePanel.waitFor({ state: 'hidden' });
  assert.deepEqual(mobile.errors, []);
  await saveEvidence();
  console.log('Ventas histórica y nueva de prueba verificadas; JPG abiertos fuera del backoffice y copy simulado comprobado en escritorio y celular.');
}

const coverModes = { own: 'Vehículo propio', consignment: 'En consignación' };
const templateAsset = /\/commercial-templates\/available-(?:own|consignment)-(?:feed|story)\.svg$/;
const templateBuild = '20261207-portadas';

async function coverComparison(format, own, consigned, prefix) {
  if (!evidenceDir) return;
  const sheet = await browser.newPage({ viewport: { width: 1440, height: format === 'feed' ? 965 : 1295 } });
  try {
    const height = format === 'feed' ? 1350 : 1920;
    const caption = (mode, original, asset, jpg) => `<figure><figcaption><strong>${mode}</strong><span>${original}</span><small>${asset}</small></figcaption><img alt="JPG descargado" src="data:image/jpeg;base64,${jpg.bytes.toString('base64')}"></figure>`;
    await sheet.setContent(`<!doctype html><html lang="es"><meta charset="utf-8"><title>Comparación de portadas</title><style>
      *{box-sizing:border-box}body{margin:0;padding:28px 40px;background:#eef1f5;color:#132034;font:15px system-ui,sans-serif}
      h1{margin:0 0 5px;font-size:26px}header p{margin:0 0 17px;color:#40516c}
      section{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}figure{margin:0;background:white;border:1px solid #d8dee7;border-radius:12px;padding:14px}
      figcaption{display:grid;gap:3px;margin:0 0 10px}strong{font-size:18px}small{color:#40516c}img{display:block;width:100%;height:auto;border-radius:6px}
    </style><header><h1>Chery Tiggo 4 Pro Luxury 1.5T CVT · ${format === 'feed' ? 'Feed' : 'Historia'}</h1><p>1080 × ${height} · Misma foto, encuadre, precio y entrega mínima · ${prefix === 'antes' ? 'Antes del arreglo' : 'Después del arreglo'}</p></header><section>${caption('Vehículo propio', 'Fuente portada-feed.svg', `available-own-${format}.svg`, own)}${caption('En consignación', 'Fuente portada-feed-consignacion.svg', `available-consignment-${format}.svg`, consigned)}</section></html>`);
    await sheet.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    await sheet.screenshot({ path: path.join(evidenceDir, `${prefix}-tiggo-comparativa-${format}.png`), fullPage: true });
  } finally {
    await sheet.close();
  }
}

async function coverFlow() {
  const { page, errors } = await makePage('ventas@rgcars.com.ar', undefined, { oldCoverDraft: true });
  const resourceRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (templateAsset.test(url.pathname)) resourceRequests.push(url.pathname + url.search);
  });
  const panel = page.locator(panelSelector);
  const copy = card(panel, 'Copy de la publicación');
  const select = panel.locator('[data-cc-modal-mode]');
  const generate = panel.locator('[data-cc-command="generate-post"]');
  const title = 'Chery Tiggo 4 Pro Luxury 1.5T CVT';
  const fixtureState = () => page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id).data, ids.tiggo);
  const visibleMode = mode => panel.locator('.cc-offer').filter({ hasText: 'Piezas generadas' }).filter({ hasText: coverModes[mode] });
  const previews = () => Promise.all(['feed', 'story'].map(format => panel.locator(preview(format)).waitFor()));
  const waitPost = async mode => {
    await visibleMode(mode).waitFor();
    await previews();
  };
  const waitForCall = async count => {
    await page.waitForFunction(count => window.fixture.calls.filter(call => call.name === 'vehicle-commercial-content').length >= count, count);
    assert.equal((await generatorCalls(page)).length, count);
  };
  const copyCount = async () => (await generatorCalls(page)).length;
  const opens = [];
  const eachMode = [];
  const clicks = [];
  const comparisons = {};
  const prefix = coversBaseline ? 'antes' : 'despues';
  const open = async () => {
    const count = await copyCount();
    await stockContent(page, ids.tiggo).click();
    await panel.getByText(title, { exact: true }).waitFor();
    await generate.waitFor();
    await waitPost('own');
    assert.equal(await select.inputValue(), 'own');
    assert.equal(await copyCount(), count);
    opens.push({ ownPreselected: true, edgeCopyCalls: 0 });
  };
  const pick = async mode => {
    const count = await copyCount();
    await select.selectOption(mode);
    assert.equal(await copyCount(), count);
    clicks.push({ action: 'Cambiar modalidad', mode, edgeCopyCalls: 0 });
  };
  const downloadAction = async (mode, format, id) => {
    const count = await copyCount();
    const result = await compareArtworkDownload(page, panel, format, id);
    assert.equal(await copyCount(), count);
    clicks.push({ action: 'Descargar JPG', mode, format, edgeCopyCalls: 0 });
    return result;
  };

  await open();
  await capture(page, `${prefix}-tiggo-borrador-reabierto`);
  const initial = await fixtureState();
  assert.equal(initial.postMode, undefined, 'La simulación abrió un borrador anterior al campo postMode.');
  const crops = initial.crops;
  const photo = initial.photoUrl;
  for (const [index, mode] of ['own', 'consignment', 'own'].entries()) {
    if (await select.inputValue() !== mode) {
      await pick(mode);
      const stale = panel.locator('[data-cc-command="download"]');
      assert.equal(await stale.evaluateAll(nodes => nodes.some(node => !node.disabled && node.getClientRects().length)), false);
    }
    const count = await copyCount();
    await generate.click();
    await waitForCall(count + 1);
    await waitPost(mode);
    const called = (await generatorCalls(page)).at(-1);
    assert.equal(called.kind, 'copy');
    assert.equal(called.mode, mode);
    clicks.push({ action: 'Generar', mode, edgeCopyCalls: 1, edgeKind: called.kind });
    const pendingText = copy.locator('.cc-proposal');
    const iteration = `${prefix}-tiggo-${index + 1}-${mode}`;
    await capture(page, `${iteration}-modal`);
    const exportResults = {};
    for (const format of ['feed', 'story']) exportResults[format] = await downloadAction(mode, format, iteration);
    const draft = await fixtureState();
    assert.deepEqual(draft.crops, crops);
    assert.equal(draft.photoUrl, photo);
    assert.equal((await copy.locator(':scope > .cc-text').innerText()).includes('$ 23.900.000'), true);
    assert.equal((await copy.locator(':scope > .cc-text').innerText()).includes('$ 7.170.000'), true);
    if (mode === 'consignment') assert.doesNotMatch(await copy.locator(':scope > .cc-text').innerText(), /\b(?:RTO|service|cuotas)\b/i);
    eachMode.push({ mode, photo, crops, price: '$ 23.900.000', downPayment: '$ 7.170.000',
      jpg: Object.fromEntries(Object.entries(exportResults).map(([format, result]) => [format, result.hash])),
      generatedResources: resourceRequests.slice() });
    comparisons[mode] = exportResults;
    if (await pendingText.count()) await pendingText.getByRole('button', { name: 'Conservar texto anterior', exact: true }).click();
  }
  for (const format of ['feed', 'story']) {
    assert.equal(eachMode[0].jpg[format], eachMode[2].jpg[format]);
    assert[coversBaseline ? 'equal' : 'notEqual'](eachMode[0].jpg[format], eachMode[1].jpg[format]);
    await coverComparison(format, comparisons.own[format], comparisons.consignment[format], prefix);
  }
  for (const mode of ['own', 'consignment']) for (const format of ['feed', 'story']) {
    const filename = `/admin/commercial-templates/available-${mode}-${format}.svg`;
    assert.ok(resourceRequests.some(resource => coversBaseline ? resource === filename : resource === `${filename}?v=${templateBuild}`), filename);
  }
  const timing = await page.evaluate(() => performance.getEntriesByType('resource').filter(entry => /available-(?:own|consignment)-(?:feed|story)\.svg/.test(entry.name))
    .map(entry => ({ path: new URL(entry.name).pathname, version: new URL(entry.name).searchParams.get('v'), initiator: entry.initiatorType })));
  assert.equal(new Set(timing.map(row => row.path)).size, 4);
  await panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await open();

  if (!coversBaseline) {
    await pick('consignment');
    await page.evaluate(() => { window.fixture.failGenerator = true; });
    let count = await copyCount();
    await generate.click();
    await waitForCall(count + 1);
    await panel.getByText('Falla controlada del generador', { exact: true }).waitFor();
    await waitPost('consignment');
    await capture(page, 'despues-tiggo-falla-copy-con-portadas-descargables');
    for (const format of ['feed', 'story']) {
      const artDespiteFailure = await downloadAction('consignment', format, 'despues-tiggo-falla-copy');
      assert.equal(artDespiteFailure.hash, eachMode[1].jpg[format]);
    }
    count = await copyCount();
    await panel.locator('[data-cc-crop-panel="story"] summary').click();
    await panel.locator('[data-cc-format="story"][data-cc-crop="zoom"]').press('ArrowRight');
    await page.waitForFunction(id => window.fixture.drafts.find(draft => draft.vehicle_id === id)?.data.crops?.story.zoom > 1, ids.tiggo);
    await busy(page);
    await waitPost('consignment');
    assert.equal(await copyCount(), count);
    clicks.push({ action: 'Reencuadrar historia', mode: 'consignment', edgeCopyCalls: 0 });
    const cropped = await downloadAction('consignment', 'story', 'despues-tiggo-reencuadre');
    assert.notEqual(cropped.hash, eachMode[1].jpg.story, 'El encuadre debe cambiar la foto visible en el JPG de historia.');
    const untouchedFeed = await downloadAction('consignment', 'feed', 'despues-tiggo-reencuadre');
    assert.equal(untouchedFeed.hash, eachMode[1].jpg.feed);
    count = await copyCount();
    await panel.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await waitForCall(count + 1);
    await copy.locator('.cc-proposal').waitFor();
    clicks.push({ action: 'Reintentar copy', mode: 'consignment', edgeCopyCalls: 1, edgeKind: 'copy' });
    const afterRetry = await downloadAction('consignment', 'story', 'despues-tiggo-reintento-copy');
    assert.equal(afterRetry.hash, cropped.hash);

    const missing = await makePage('ventas@rgcars.com.ar', undefined, { oldCoverDraft: true });
    await missing.context.route(/\/commercial-templates\/available-consignment-story\.svg(?:\?|$)/,
      route => route.fulfill({ status: 404, body: 'Plantilla faltante de la prueba' }));
    const missingPanel = missing.page.locator(panelSelector);
    await stockContent(missing.page, ids.tiggo).click();
    await missingPanel.locator('[data-cc-modal-mode]').selectOption('consignment');
    await missingPanel.locator('[data-cc-command="generate-post"]').click();
    await missingPanel.getByText(/available-consignment-story\.svg/).waitFor();
    assert.equal((await generatorCalls(missing.page)).length, 0, 'Un fallo local de arte no llama al proveedor de copy');
    assert.equal(await missingPanel.locator('[data-cc-command="download"]').evaluateAll(nodes => nodes.some(node =>
      !node.disabled && node.getClientRects().length)), false);
    await capture(missing.page, 'despues-tiggo-mensaje-plantilla-faltante');
    clicks.push({ action: 'Generar con SVG faltante', mode: 'consignment', resource: 'available-consignment-story.svg', edgeCopyCalls: 0 });
    assert.deepEqual(missing.errors, []);
  }
  assert.deepEqual(errors, []);
  evidence.artwork.coverFlow = { title, fixturePhoto: Boolean(savedCoverPhotos[0]), opens, modes: eachMode, clicks, resourceRequests, timing };
  await saveEvidence();
  console.log(coversBaseline ? 'Versión anterior reproducida: cuatro SVG con rutas distintas y JPG iguales.'
    : 'Portadas y descargas por modalidad verificadas, con copia independiente y controles de caché.');
}

async function correctedFlow() {
  const { page, errors } = await makePage('ventas@rgcars.com.ar');
  const panel = page.locator(panelSelector);
  const close = () => panel.getByRole('button', { name: 'Cerrar', exact: true }).click();
  const formTab = page.locator('[data-vehicle-panel="stock"]');
  const selectMode = panel.locator('[data-cc-modal-mode]');
  const generatePost = panel.locator('[data-cc-command="generate-post"]');
  const copyCard = card(panel, 'Copy de la publicación');
  const guionA = card(panel, 'Guion A');
  const guionB = card(panel, 'Guion B');
  const currentDraft = id => page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id && draft.kind === 'available')?.data, id);
  const waitCopy = () => copyCard.locator(':scope > .cc-text').waitFor();
  const proposal = card => card.locator('.cc-proposal .cc-text');
  const waitPreviews = () => Promise.all(['feed', 'story'].map(format => panel.locator(preview(format)).waitFor()));
  const distinctProposal = async (piece, previous = '') => {
    const next = proposal(piece).filter({ hasNotText: previous || /^$/ });
    await next.waitFor();
    return next.innerText();
  };
  const takeDownload = async format => {
    const pending = page.waitForEvent('download');
    await panel.locator(`[data-cc-command="download"][data-value="${format}"]`).click();
    const file = await pending;
    assert.match(file.suggestedFilename(), new RegExp(`-${format}\\.jpg$`));
    const jpg = await readFile(await file.path());
    assert.deepEqual([...jpg.subarray(0, 2)], [0xff, 0xd8]);
    await busy(page);
  };
  const checkInactiveDownload = async () => {
    const available = await panel.locator('[data-cc-command="download"]').evaluateAll(elements => elements.filter(element =>
      !element.disabled && !element.closest('[hidden]') && getComputedStyle(element).visibility !== 'hidden' && element.getClientRects().length).length);
    assert.equal(available, 0, 'A different modality must not expose stale downloads');
  };
  const checkStandardContrast = async pageName => {
    const ratio = await captureContrast(panel, ['Guiones A/B', 'Portadas y copy', 'Cerrar']);
    evidence.contrast[pageName] = ratio;
    for (const [name, value] of Object.entries(ratio)) assert.ok(value >= 4.5, `${pageName}: ${name}: contraste ${value}`);
  };
  const applyCopyIfProposed = async previousCallCount => {
    await page.waitForFunction(count => window.fixture.calls.filter(call => call.name === 'vehicle-commercial-content').length > count, previousCallCount);
    await busy(page);
    if (await proposal(copyCard).count()) {
      await copyCard.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
      await proposal(copyCard).waitFor({ state: 'hidden' });
    }
    await waitCopy();
    await waitPreviews();
  };

  await page.locator(`${stock} [data-edit="${ids.auto}"]`).click();
  await page.locator('#vehicleCommercialMode').selectOption('own');
  await page.getByText('Modalidad guardada.', { exact: true }).waitFor();
  await page.locator('[data-cc-entry="scripts"]').click();
  await guionA.locator(':scope > .cc-text').waitFor();
  await guionB.locator(':scope > .cc-text').waitFor();
  const originalA = await draftText(guionA);
  const originalB = await draftText(guionB);
  assert.notEqual(originalA, originalB);
  assert.match(originalA, /\$ 16\.500\.000/);
  assert.match(originalB, /\$ 4\.950\.000/);
  assert.equal((await generatorCalls(page)).filter(call => call.vehicle_id === ids.auto).length, 1);
  await checkStandardContrast('Guiones de Etios');
  await capture(page, 'despues-etios-guiones-escritorio');
  const editedB = originalB.replace('Escribime', 'Mandame un mensaje con');
  await guionB.getByRole('button', { name: 'Editar', exact: true }).click();
  await guionB.getByRole('button', { name: 'Cancelar', exact: true }).waitFor();
  await guionB.locator('textarea').fill(editedB);
  await guionB.getByRole('button', { name: 'Guardar', exact: true }).click();
  await guionB.locator(':scope > .cc-text').waitFor();

  const proposalsA = [];
  await guionA.getByRole('button', { name: 'Regenerar guion', exact: true }).click();
  proposalsA.push(await distinctProposal(guionA));
  for (let index = 1; index < 4; index += 1) {
    if (index === 2) await page.evaluate(() => { window.fixture.failGenerator = true; });
    await guionA.getByRole('button', { name: 'Generar otra', exact: true }).click();
    if (index === 2) {
      await panel.getByText('Falla controlada del generador', { exact: true }).waitFor();
      assert.equal(await proposal(guionA).innerText(), proposalsA.at(-1));
      await panel.getByRole('button', { name: 'Reintentar', exact: true }).click();
    }
    proposalsA.push(await distinctProposal(guionA, proposalsA.at(-1)));
    assert.equal(await draftText(guionA), originalA);
    assert.equal(await draftText(guionB), editedB);
  }
  assert.equal(new Set(proposalsA).size, 4);
  const latestScriptRequest = (await generatorCalls(page)).at(-1);
  assert.equal(latestScriptRequest.context?.A?.current?.text, originalA);
  assert.equal(latestScriptRequest.context?.A?.previous?.text, proposalsA[2]);
  assert.equal(latestScriptRequest.context?.A?.other?.text, editedB);
  const proposalActions = ['Generar otra', 'Aplicar propuesta', 'Conservar texto anterior'];
  const ratioAfter = await captureContrast(panel, proposalActions);
  evidence.contrast['Propuesta en escritorio'] = ratioAfter;
  for (const [name, value] of Object.entries(ratioAfter)) assert.ok(value >= 4.5, `${name}: contraste ${value}`);
  await capture(page, 'despues-etios-propuesta-escritorio');
  await guionA.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
  await proposal(guionA).waitFor({ state: 'hidden' });
  await guionA.getByRole('button', { name: 'Regenerar guion', exact: true }).click();
  await proposal(guionA).waitFor();
  await guionA.getByRole('button', { name: 'Conservar texto anterior', exact: true }).click();
  await proposal(guionA).waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await page.locator('[data-cc-entry="scripts"]').click();
  await guionA.locator(':scope > .cc-text').waitFor();
  assert.equal(await draftText(guionA), proposalsA[3]);
  assert.equal(await draftText(guionB), editedB);
  await guionA.getByRole('button', { name: 'Copiar texto', exact: true }).click();
  await panel.getByText('Texto copiado.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.clipboard), proposalsA[3]);
  await guionB.getByRole('button', { name: 'Copiar texto', exact: true }).click();
  await panel.getByText('Texto copiado.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.clipboard), editedB);
  evidence.texts.Etios = { inicial: { A: originalA, B: originalB }, despues: { A: proposalsA[3], B: editedB }, propuestasA: proposalsA,
    datos: ['Caja manual (6 velocidades)', 'Modelo 2018', 'Precio final ARS 16.500.000', 'Entrega mínima ARS 4.950.000'] };
  await close();
  const beforeEtiosPost = (await generatorCalls(page)).length;
  await page.locator('[data-cc-entry="post"]').click();
  await generatePost.waitFor();
  assert.equal((await generatorCalls(page)).length, beforeEtiosPost);
  await generatePost.click();
  await applyCopyIfProposed(beforeEtiosPost);
  evidence.texts.Etios.despues.copy = await draftText(copyCard);
  await checkStandardContrast('Portadas de Etios');
  await capture(page, 'despues-etios-portadas-escritorio');
  const etiosScripts = await currentDraft(ids.auto);
  await copyCard.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
  await proposal(copyCard).waitFor();
  await copyCard.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
  await proposal(copyCard).waitFor({ state: 'hidden' });
  const afterCopy = await currentDraft(ids.auto);
  assert.deepEqual(afterCopy.A, etiosScripts.A);
  assert.deepEqual(afterCopy.B, etiosScripts.B);
  const editedEtiosCopy = '¿Querés conocer este Etios? ' + (await draftText(copyCard)).replace(/^[^.]+\.\s*/, '');
  await copyCard.getByRole('button', { name: 'Editar', exact: true }).click();
  await copyCard.locator('textarea').fill(editedEtiosCopy);
  await copyCard.getByRole('button', { name: 'Guardar', exact: true }).click();
  await waitCopy();
  await page.evaluate(id => { window.fixture.rows.find(row => row.id === id).price = 17250000; }, ids.auto);
  await panel.locator('[data-cc-command="download"][data-value="feed"]').click();
  await panel.getByText(/actualicé los importes/i).waitFor();
  const updatedCopy = await draftText(copyCard);
  assert.ok(updatedCopy.startsWith('¿Querés conocer este Etios?'));
  assert.match(updatedCopy, /Precio final: \$ 17\.250\.000/);
  assert.match(updatedCopy, /Entrega mínima: \$ 4\.950\.000/);
  await close();
  await page.evaluate(id => { window.fixture.rows.find(row => row.id === id).price = 16500000; }, ids.auto);
  await formTab.click();

  const countBeforeTiggo = (await generatorCalls(page)).length;
  await stockContent(page, ids.tiggo).click();
  await generatePost.waitFor();
  assert.equal(await selectMode.inputValue(), 'own');
  assert.equal((await generatorCalls(page)).length, countBeforeTiggo);
  for (const mode of ['own', 'consignment', 'own']) {
    const countBeforeMode = (await generatorCalls(page)).length;
    if (await selectMode.inputValue() !== mode) {
      await selectMode.selectOption(mode);
      assert.equal((await generatorCalls(page)).length, countBeforeMode);
      await checkInactiveDownload();
    }
    await generatePost.click();
    await applyCopyIfProposed(countBeforeMode);
    const latestCopy = (await generatorCalls(page)).at(-1);
    assert.equal(latestCopy.vehicle_id, ids.tiggo);
    assert.equal(latestCopy.mode, mode);
    assert.equal(await selectMode.inputValue(), mode);
    assert.ok(await generatePost.isEnabled());
    assert.match(await draftText(copyCard), /Precio final: \$ 23\.900\.000/);
    assert.match(await draftText(copyCard), /Entrega mínima: \$ 7\.170\.000/);
    if (mode === 'consignment') assert.doesNotMatch(await draftText(copyCard), /\b(?:RTO|service|transferencia|cuotas|garantía)\b/i);
    assert.deepEqual(await panel.locator(preview('feed')).evaluate(c => [c.width, c.height]), [1080, 1350]);
    assert.deepEqual(await panel.locator(preview('story')).evaluate(c => [c.width, c.height]), [1080, 1920]);
    await takeDownload('feed');
    await takeDownload('story');
    await panel.evaluate(dialog => { dialog.scrollTop = 0; });
    await capture(page, `despues-tiggo-${mode}-escritorio`);
  }

  const atOpen = await draftText(copyCard);
  const secondPhoto = panel.getByRole('button', { name: 'Usar foto 2', exact: true });
  await secondPhoto.click();
  await secondPhoto.and(panel.locator('[aria-pressed="true"]')).waitFor();
  assert.equal(await draftText(copyCard), atOpen);
  await panel.locator('[data-cc-crop-panel="story"] summary').click();
  await panel.locator('[data-cc-format="story"][data-cc-crop="zoom"]').press('ArrowRight');
  await page.waitForFunction(id => window.fixture.drafts.find(draft => draft.vehicle_id === id)?.data.crops?.story.zoom > 1, ids.tiggo);
  await busy(page);
  await waitPreviews();
  const capturePreview = () => panel.locator('.cc-preview-slot canvas').evaluateAll(canvases => canvases.map(canvas => canvas.toDataURL('image/jpeg', .66)));
  const artBefore = await capturePreview();
  const draftBefore = await currentDraft(ids.tiggo);
  const proposalsCopy = [];
  await copyCard.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
  proposalsCopy.push(await distinctProposal(copyCard));
  for (let index = 1; index < 4; index += 1) {
    await copyCard.getByRole('button', { name: 'Generar otra', exact: true }).click();
    proposalsCopy.push(await distinctProposal(copyCard, proposalsCopy.at(-1)));
    assert.equal(await draftText(copyCard), atOpen);
  }
  assert.equal(new Set(proposalsCopy).size, 4);
  await copyCard.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
  await proposal(copyCard).waitFor({ state: 'hidden' });
  await copyCard.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
  await proposal(copyCard).waitFor();
  await copyCard.getByRole('button', { name: 'Conservar texto anterior', exact: true }).click();
  assert.equal(await draftText(copyCard), proposalsCopy[3]);
  await waitPreviews();
  assert.deepEqual(await capturePreview(), artBefore);
  assert.deepEqual((await currentDraft(ids.tiggo)).crops, draftBefore.crops);
  assert.equal((await currentDraft(ids.tiggo)).photoUrl, draftBefore.photoUrl);
  const tiggoCopy = await draftText(copyCard);

  // Start one modality, change the selection before it resolves, and let the newer request win.
  await selectMode.selectOption('consignment');
  await page.evaluate(() => { window.fixture.holdNextGenerator = true; });
  const beforeLate = (await generatorCalls(page)).length;
  await generatePost.click();
  await page.waitForFunction(() => Boolean(window.fixture.releaseGenerator));
  assert.equal((await generatorCalls(page)).length, beforeLate + 1);
  await generatePost.evaluate(button => button.click());
  assert.equal((await generatorCalls(page)).length, beforeLate + 1);
  assert.ok(await selectMode.isEnabled());
  await checkStandardContrast('Portadas con una solicitud pendiente');
  await panel.evaluate(dialog => { dialog.scrollTop = 0; });
  await capture(page, 'despues-tiggo-solicitud-pendiente-escritorio');
  await selectMode.selectOption('own');
  assert.equal((await generatorCalls(page)).length, beforeLate + 1);
  await generatePost.click();
  await page.waitForFunction(count => window.fixture.calls.filter(call => call.name === 'vehicle-commercial-content').length > count, beforeLate + 1);
  await page.evaluate(() => { const resolve = window.fixture.releaseGenerator; window.fixture.releaseGenerator = null; resolve(); });
  await busy(page);
  assert.equal(await selectMode.inputValue(), 'own');
  assert.equal((await currentDraft(ids.tiggo)).mode, 'own');
  if (await proposal(copyCard).count()) assert.doesNotMatch(await proposal(copyCard).innerText(), /en consignación/i);
  await waitPreviews();
  await close();

  await page.locator(`${stock} [data-edit="${ids.tiggo}"]`).click();
  await page.locator('[data-cc-entry="scripts"]').click();
  await guionA.locator(':scope > .cc-text').waitFor();
  await guionB.locator(':scope > .cc-text').waitFor();
  evidence.texts.Tiggo = { despues: { A: await draftText(guionA), B: await draftText(guionB), copy: tiggoCopy }, propuestasCopy: proposalsCopy,
    datos: ['Caja automática CVT', 'Modelo 2025', 'Precio final ARS 23.900.000', 'Entrega mínima ARS 7.170.000'] };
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
    await panel.getByText(label, { exact: true }).filter({ visible: true }).first().waitFor();
    await panel.locator(preview('feed')).waitFor();
    await panel.locator(preview('story')).waitFor();
    let saleText = await draftText(copyCard);
    assert.match(saleText, label === 'VENDIDO' ? /^Vendido el Etios!/i : /^Vendida la CB 300F!/i);
    assert.doesNotMatch(saleText, /\$|entrega mínima|precio final|cuotas/i);
    const first = await page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id && draft.kind === 'sold'), id);
    assert.equal(first.data.artwork, 'ready');
    if (id === ids.auto) {
      const beforeSoldRegen = (await generatorCalls(page)).length;
      await copyCard.getByRole('button', { name: 'Regenerar copy', exact: true }).click();
      await proposal(copyCard).waitFor();
      const request = (await generatorCalls(page)).at(-1);
      assert.ok((await generatorCalls(page)).length > beforeSoldRegen);
      assert.equal(request.kind, 'sold_copy');
      assert.equal(request.vehicle_id, id);
      assert.match(await proposal(copyCard).innerText(), /Este auto.*vendido/is);
      await copyCard.getByRole('button', { name: 'Aplicar propuesta', exact: true }).click();
      await proposal(copyCard).waitFor({ state: 'hidden' });
      saleText = await draftText(copyCard);
    }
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
  await panel.getByText('VENDIDA', { exact: true }).filter({ visible: true }).first().waitFor();
  await panel.locator('[data-cc-preview="feed"]').getByText(/No se pudo abrir la foto/).waitFor();
  assert.ok(failedPhotoRequests > 0);
  assert.notEqual(await page.evaluate(id => window.fixture.drafts.find(draft => draft.vehicle_id === id)?.data.artwork, ids.pickup), 'ready');
  await close();
  failPhoto = false;
  await stockContent(page, ids.pickup).click();
  await panel.locator(preview('feed')).waitFor();
  await panel.locator(preview('story')).waitFor();
  assert.match(await draftText(copyCard), /^Vendida la Frontier!/i);
  assert.equal(await page.evaluate(id => window.fixture.drafts.filter(draft => draft.vehicle_id === id && draft.kind === 'sold').length, ids.pickup), 1);
  await close();

  await stockContent(page, ids.historical).click();
  await panel.locator('[data-cc-gender]').selectOption('VENDIDO');
  await panel.locator(preview('feed')).waitFor();
  assert.match(await draftText(copyCard), /^Vendido el Master!/i);
  await close();
  await stockContent(page, ids.historical).click();
  await panel.getByText('VENDIDO', { exact: true }).filter({ visible: true }).first().waitFor();
  assert.equal(await panel.locator('[data-cc-gender]').inputValue(), 'VENDIDO');
  assert.deepEqual(errors, []);

  const mobile = await makePage('ventas@rgcars.com.ar', { width: 390, height: 844 });
  const mobilePanel = mobile.page.locator(panelSelector);
  await stockContent(mobile.page, ids.tiggo).tap();
  const mobileGenerate = mobilePanel.locator('[data-cc-command="generate-post"]');
  await mobileGenerate.tap();
  await mobilePanel.locator(preview('story')).waitFor();
  await capture(mobile.page, 'despues-tiggo-portadas-celular');
  const fits = await mobilePanel.evaluate(dialog => {
    const bounds = dialog.getBoundingClientRect();
    return bounds.right <= innerWidth && bounds.left >= 0
      && dialog.querySelector('[data-cc-body]').scrollWidth <= dialog.querySelector('[data-cc-body]').clientWidth + 1;
  });
  assert.equal(fits, true);
  await mobilePanel.getByRole('button', { name: 'Guiones A/B', exact: true }).tap();
  const mobileA = card(mobilePanel, 'Guion A');
  const makeScript = mobilePanel.getByRole('button', { name: 'Generar guiones A/B', exact: true });
  if (await makeScript.isVisible()) await makeScript.tap();
  await mobileA.locator(':scope > .cc-text').waitFor();
  await capture(mobile.page, 'despues-tiggo-guiones-celular');
  await mobileA.getByRole('button', { name: 'Regenerar guion', exact: true }).tap();
  await mobileA.locator('.cc-proposal').waitFor();
  const mobileRatios = await captureContrast(mobilePanel, proposalActions);
  evidence.contrast['Propuesta en celular'] = mobileRatios;
  for (const [name, ratio] of Object.entries(mobileRatios)) assert.ok(ratio >= 4.5, `${name}: contraste móvil ${ratio}`);
  await mobileA.getByRole('button', { name: 'Conservar texto anterior', exact: true }).scrollIntoViewIfNeeded();
  await capture(mobile.page, 'despues-tiggo-propuesta-celular');
  await mobile.page.keyboard.press('Tab');
  const keep = mobileA.getByRole('button', { name: 'Conservar texto anterior', exact: true });
  await keep.focus();
  const focus = await keep.evaluate(button => {
    const style = getComputedStyle(button);
    return { matches: button.matches(':focus-visible'), outline: style.outlineStyle, shadow: style.boxShadow };
  });
  assert.ok(focus.matches && (focus.outline !== 'none' || focus.shadow !== 'none'));
  await mobile.page.keyboard.press('Enter');
  await mobileA.locator('.cc-proposal').waitFor({ state: 'hidden' });
  await mobilePanel.getByRole('button', { name: 'Cerrar', exact: true }).tap();
  await mobilePanel.waitFor({ state: 'hidden' });
  assert.deepEqual(mobile.errors, []);

  const workshop = await makePage('taller@rgcars.com.ar');
  await workshop.page.getByText('No hay vehículos disponibles.', { exact: true }).waitFor();
  assert.equal(await workshop.page.locator('[data-vehicle-content], [data-cc-entry]').count(), 0);
  assert.equal(await workshop.page.evaluate(() => window.fixture.calls.length), 0);
  assert.deepEqual(workshop.errors, []);
  await saveEvidence();
  console.log('Flujo comercial integrado verificado en escritorio y celular, con venta, recuperación y permisos.');
}

try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) });
  if (testCovers) await coverFlow();
  else if (soldBaseline || soldOnly) await soldFlow();
  else if (baseline) await baselineFlow();
  else {
    await correctedFlow();
    await soldFlow();
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
