import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { commercialPhotoUrl } from '../admin/commercial-render.mjs';

const page = 'https://rgcars.com.ar/admin/admin.html';
const supabase = 'https://example.supabase.co';
const source = { page, supabase };
assert.equal(commercialPhotoUrl('https://www.rgcars.com.ar/uploads/vehicles/unit/foto.jpg', source),
  'https://rgcars.com.ar/uploads/vehicles/unit/foto.jpg');
assert.equal(commercialPhotoUrl('../imagenes/foto%20real.webp', source), 'https://rgcars.com.ar/imagenes/foto%20real.webp');
assert.equal(commercialPhotoUrl('https://example.supabase.co/storage/v1/object/public/vehicles/stock/foto.jpg', source),
  'https://example.supabase.co/storage/v1/object/public/vehicles/stock/foto.jpg');
assert.throws(() => commercialPhotoUrl('https://otro.example/uploads/vehicles/auto.jpg', source));
assert.throws(() => commercialPhotoUrl('https://example.supabase.co/storage/v1/object/public/private/foto.jpg', source));
assert.throws(() => commercialPhotoUrl('data:image/png;base64,invalid', source));
assert.throws(() => commercialPhotoUrl('../imagenes/vector.svg', source));

const root = fileURLToPath(new URL('../', import.meta.url));
const mime = new Map([['.html', 'text/html'], ['.mjs', 'text/javascript'], ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'], ['.webp', 'image/webp']]);
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><body style="margin:0"></body>');
      return;
    }
    const file = path.resolve(root, `.${url.pathname}`);
    if (!file.startsWith(path.resolve(root) + path.sep)) return response.writeHead(403).end();
    response.writeHead(200, { 'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream' })
      .end(await readFile(file));
  } catch {
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const playwright = process.env.PLAYWRIGHT_MODULE_PATH;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const tab = await browser.newPage();
  await tab.route('**/*', (route) => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  await tab.goto(origin);
  const results = await tab.evaluate(async () => {
    const { renderCommercialPiece } = await import('./admin/commercial-render.mjs');
    const photoUrl = '/imagenes/servicios/consignacion-stock.webp';
    const base = { title: 'Nissan Frontier Platinum 2.3 Bi-Turbo Diésel 4x4 Automática Edición Especial',
      detail: '2024 · 34.200 km · Automática', photoUrl, price: 'USD 29.950', downPayment: '$ 0' };
    const inspect = async (input) => {
      const { canvas, blob, width, height } = await renderCommercialPiece({ ...base, ...input });
      const decoded = await createImageBitmap(blob);
      const [pixelX, pixelY] = input.kind === 'sold' ? [640, (input.format === 'story' ? 243 : 0) + 880]
        : [540, input.format === 'story' ? 950 : 650];
      const rgba = canvas.getContext('2d').getImageData(pixelX, pixelY, 1, 1).data;
      const probe = document.createElement('canvas');
      probe.width = probe.height = 1;
      const probeContext = probe.getContext('2d');
      probeContext.drawImage(decoded, pixelX, pixelY, 1, 1, 0, 0, 1, 1);
      const jpgRgba = probeContext.getImageData(0, 0, 1, 1).data;
      const pixelDifference = rgba.slice(0, 3).reduce((sum, channel, index) => sum + Math.abs(channel - jpgRgba[index]), 0);
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))).join(',');
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
      });
      return { width, height, jpgWidth: decoded.width, jpgHeight: decoded.height, mime: blob.type, pixelDifference, hash, dataUrl };
    };
    const results = {};
    for (const format of ['feed', 'story']) {
      const offer = { kind: 'available', format };
      const sold = { kind: 'sold', format, title: 'Ducati Multistrada V4 Rally', saleLabel: 'VENDIDA' };
      results[`${format}-own`] = await inspect({ ...offer, mode: 'own' });
      results[`${format}-own-checked`] = await inspect({ ...offer, mode: 'own', benefits: { service: true, rto: true } });
      results[`${format}-consignment`] = await inspect({ ...offer, mode: 'consignment' });
      results[`${format}-consignment-checked`] = await inspect({ ...offer, mode: 'consignment', benefits: { service: true, rto: true } });
      results[`${format}-sold-a`] = await inspect(sold);
      results[`${format}-sold-o`] = await inspect({ ...sold, saleLabel: 'VENDIDO' });
      results[`${format}-sold-with-offer`] = await inspect({ ...sold, price: '$ 1', downPayment: '$ 17', benefits: { service: true, rto: true } });
    }
    results['story-horizontal'] = await inspect({ kind: 'available', mode: 'consignment', format: 'story', photoUrl: '/imagenes/servicios/consignacion-hero.webp' });
    results['story-crop'] = await inspect({ kind: 'available', mode: 'own', format: 'story', crop: { x: .6, y: -.3, zoom: 1.8 } });
    return results;
  });
  for (const [name, result] of Object.entries(results)) {
    const height = name.startsWith('feed') ? 1350 : 1920;
    assert.deepEqual([result.width, result.height, result.jpgWidth, result.jpgHeight], [1080, height, 1080, height], name);
    assert.equal(result.mime, 'image/jpeg', name);
    assert.ok(result.pixelDifference <= 18, name);
    if (process.env.RG_COMMERCIAL_CAPTURE_DIR) {
      await writeFile(path.join(process.env.RG_COMMERCIAL_CAPTURE_DIR, `${name}.jpg`), Buffer.from(result.dataUrl.split(',')[1], 'base64'));
    }
  }
  for (const format of ['feed', 'story']) {
    assert.notEqual(results[`${format}-own`].hash, results[`${format}-own-checked`].hash);
    assert.equal(results[`${format}-consignment`].hash, results[`${format}-consignment-checked`].hash);
    assert.notEqual(results[`${format}-sold-a`].hash, results[`${format}-sold-o`].hash);
    assert.equal(results[`${format}-sold-a`].hash, results[`${format}-sold-with-offer`].hash);
  }
  assert.notEqual(results['story-own'].hash, results['story-crop'].hash);
  console.log(`Verificados ${Object.keys(results).length} JPG comerciales y sus vistas previas.`);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
