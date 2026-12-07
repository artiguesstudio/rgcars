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
    const { commercialTemplateVersion, renderCommercialPiece } = await import('./admin/commercial-render.mjs');
    const photoUrl = '/imagenes/servicios/consignacion-stock.webp';
    const base = { title: 'Nissan Frontier Platinum 2.3 Bi-Turbo Diésel 4x4 Automática Edición Especial',
      detail: '2024 · 34.200 km · Automática', photoUrl, price: 'USD 29.950', downPayment: '$ 0' };
    const checkFixedSoldArt = async (canvas, alternateTitle, format) => {
      const url = `/admin/commercial-templates/sold-${format}.svg?v=20261207-vendidos`;
      const source = await (await fetch(url)).text();
      const artwork = new DOMParser().parseFromString(source, 'image/svg+xml');
      const text = [...artwork.querySelectorAll('text')].map((element) => element.textContent);
      const slogan = artwork.getElementById('Marca_y_modelo');
      const red = [...slogan.querySelectorAll('[fill="#e31b1e"]')].map((element) => element.textContent).join('').trim();
      const photoMask = artwork.getElementById('Foto_unidad').getAttribute('points');
      const template = new Image();
      template.src = url;
      await template.decode();
      const expected = document.createElement('canvas');
      expected.width = canvas.width;
      expected.height = canvas.height;
      const ctx = expected.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#131313';
      ctx.fillRect(0, 0, expected.width, expected.height);
      ctx.drawImage(template, 0, 0, expected.width, expected.height);
      const actual = canvas.getContext('2d');
      const yOffset = format === 'story' ? 242 : 0;
      const matches = (x, y) => {
        const expectedPixel = ctx.getImageData(x, y, 1, 1).data;
        const actualPixel = actual.getImageData(x, y, 1, 1).data;
        return expectedPixel.every((channel, index) => channel === actualPixel[index]);
      };
      const alternateBytes = alternateTitle.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const actualBytes = actual.getImageData(0, 0, canvas.width, canvas.height).data;
      const baseline = format === 'story' ? [557.2566, 1464.4547] : [556.6714, 1221.9262];
      let changedSloganPixels = 0;
      // A rotated strip encloses the fixed slogan while excluding the variable denomination above it.
      const angle = -4.4926 * Math.PI / 180;
      for (let y = 1215 + yOffset; y < 1305 + yOffset; y += 1) {
        for (let x = 380; x < 930; x += 1) {
          const localY = (y - baseline[1]) * Math.cos(angle) - (x - baseline[0]) * Math.sin(angle);
          if (localY < 15 || localY > 55) continue;
          const offset = (y * canvas.width + x) * 4;
          if (actualBytes[offset] !== alternateBytes[offset] || actualBytes[offset + 1] !== alternateBytes[offset + 1]
            || actualBytes[offset + 2] !== alternateBytes[offset + 2]) changedSloganPixels += 1;
        }
      }
      return {
        text, red, photoMask, changedSloganPixels,
        logo: matches(710, 175 + yOffset), headline: matches(500, 400 + yOffset), keyRing: matches(157, 120 + yOffset),
        photo: !matches(640, 880 + yOffset),
        bundledFont: [...document.fonts].some((font) => font.family.replace(/["']/g, '') === 'RG Cars Bebas' && font.status === 'loaded'),
      };
    };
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
    const inspectAvailableArt = async (mode, format) => {
      const { canvas } = await renderCommercialPiece({ ...base, kind: 'available', mode, format });
      const file = `available-${mode}-${format}.svg`;
      const url = `/admin/commercial-templates/${file}?v=${commercialTemplateVersion('available')}`;
      const source = await (await fetch(url)).text();
      const svg = new DOMParser().parseFromString(source, 'image/svg+xml');
      const labels = svg.getElementById('available-commercial-labels')?.getAttribute('aria-label');
      const included = svg.getElementById('available-own-benefits')?.getAttribute('aria-label') || '';
      const yOffset = format === 'story' ? 500 : 0;
      const raster = canvas.getContext('2d').getImageData(180, 1251 + yOffset, 720, 17).data;
      let white = 0;
      for (let i = 0; i < raster.length; i += 4) {
        if (raster[i] > 205 && raster[i + 1] > 205 && raster[i + 2] > 205) white += 1;
      }
      return { file, labels, included, white };
    };
    const results = {};
    for (const format of ['feed', 'story']) {
      const offer = { kind: 'available', format };
      const sold = { kind: 'sold', format, title: 'Ducati Multistrada V4 Rally', saleLabel: 'VENDIDA' };
      results[`${format}-own`] = await inspect({ ...offer, mode: 'own' });
      results[`${format}-own`].fixedArt = await inspectAvailableArt('own', format);
      results[`${format}-own-checked`] = await inspect({ ...offer, mode: 'own', benefits: { service: true, rto: true } });
      results[`${format}-consignment`] = await inspect({ ...offer, mode: 'consignment' });
      results[`${format}-consignment`].fixedArt = await inspectAvailableArt('consignment', format);
      results[`${format}-consignment-checked`] = await inspect({ ...offer, mode: 'consignment', benefits: { service: true, rto: true } });
      results[`${format}-sold-a`] = await inspect(sold);
      results[`${format}-sold-o`] = await inspect({ ...sold, saleLabel: 'VENDIDO' });
      results[`${format}-sold-with-offer`] = await inspect({ ...sold, price: '$ 1', downPayment: '$ 17', benefits: { service: true, rto: true } });
      const { canvas } = await renderCommercialPiece({ ...base, ...sold, title: base.title });
      const { canvas: alternateTitle } = await renderCommercialPiece({ ...base, ...sold, title: 'Ford EcoSport' });
      results[`${format}-sold-a`].fixedArt = await checkFixedSoldArt(canvas, alternateTitle, format);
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
    assert.notEqual(results[`${format}-own`].hash, results[`${format}-consignment`].hash);
    assert.equal(results[`${format}-own`].hash, results[`${format}-own-checked`].hash);
    assert.equal(results[`${format}-consignment`].hash, results[`${format}-consignment-checked`].hash);
    const own = results[`${format}-own`].fixedArt;
    const consignment = results[`${format}-consignment`].fixedArt;
    assert.equal(own.file, `available-own-${format}.svg`);
    assert.equal(consignment.file, `available-consignment-${format}.svg`);
    assert.equal(own.labels, 'Precio final y Entrega mínima');
    assert.equal(consignment.labels, own.labels);
    assert.equal(own.included, 'Service al día y RTO vigente');
    assert.equal(consignment.included, '');
    assert.ok(own.white > 100 && consignment.white < 10, `${format}: visible own benefits in the export region`);
    assert.notEqual(results[`${format}-sold-a`].hash, results[`${format}-sold-o`].hash);
    assert.equal(results[`${format}-sold-a`].hash, results[`${format}-sold-with-offer`].hash);
    const { text, red, photoMask, changedSloganPixels, logo, headline, keyRing, photo, bundledFont } = results[`${format}-sold-a`].fixedArt;
    assert.deepEqual(text, ['Ya tiene', 'dueño.', 'Gracias por confiar en nosotros!', '• Cuidamos el valor de tu esfuerzo •', 'www.rgcars.com.ar']);
    assert.equal(red, 'esfuerzo');
    assert.equal(photoMask, format === 'feed' ? '284.92 637.45 922.38 590.84 964.93 1131.8 327.47 1178.41 284.92 637.45'
      : '286.56 881.33 924.01 834.73 966.56 1375.69 329.1 1422.3 286.56 881.33');
    assert.equal(changedSloganPixels, 0, `${format}: the unit name cannot touch the slogan`);
    assert.ok(logo && headline && keyRing && photo && bundledFont, `${format}: all fixed elements and the bundled font`);
  }
  assert.notEqual(results['story-own'].hash, results['story-crop'].hash);
  const failureTab = await browser.newPage();
  const requestedTemplates = [];
  failureTab.on('request', request => {
    const file = new URL(request.url()).pathname.split('/').at(-1);
    if (file?.startsWith('available-')) requestedTemplates.push(file);
  });
  await failureTab.route('**/available-consignment-story.svg*', route => route.fulfill({ status: 404, body: '' }));
  await failureTab.goto(origin);
  const missing = await failureTab.evaluate(async () => {
    const { renderCommercialPiece } = await import('./admin/commercial-render.mjs');
    try {
      await renderCommercialPiece({ kind: 'available', mode: 'consignment', format: 'story',
        photoUrl: '/imagenes/servicios/consignacion-stock.webp', title: 'Chery Tiggo', price: '$ 23.900.000', downPayment: '$ 7.170.000' });
      return '';
    } catch (error) {
      return error.message;
    }
  });
  assert.match(missing, /available-consignment-story\.svg/);
  assert.deepEqual(requestedTemplates, ['available-consignment-story.svg'], 'missing template must never load another mode');
  console.log(`Verificados ${Object.keys(results).length} JPG comerciales y sus vistas previas.`);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
