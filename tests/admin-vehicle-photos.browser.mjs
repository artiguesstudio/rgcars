// Run with Playwright installed, or set PLAYWRIGHT_MODULE_PATH to its index.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const playwright = process.env.PLAYWRIGHT_MODULE_PATH;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
const root = process.env.PHOTO_TEST_SITE_ROOT
  ? path.resolve(process.env.PHOTO_TEST_SITE_ROOT)
  : fileURLToPath(new URL('../', import.meta.url));
const vehicleId = '11111111-1111-4111-8111-111111111111';
// Synthetic 32 × 24 two-color image encoded with Pillow and libheif.
const heic = Buffer.from('AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAXxtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoAABAAAAAAAAAGAAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/GlwcnAAAADcaXBjbwAAAHVodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQApQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqrprm4CGgwIAAAAyAAAADAIRiAAEABkQBwXPBiQAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAAChjbGFwAAAAIAAAAAEAAAAYAAAAAf///+AAAAAC////2AAAAAIAAAAQcGl4aQAAAAADCAgIAAAAGGlwbWEAAAAAAAAAAQABBYECAwWEAAAAaG1kYXQAAABcKAGvEyF3xsD1JyL//vkyf+5o5/yh3dF/0CT76Uyv/Hgtqcb0+Ct+Tgq9VaxGVJESYasAZDskrGlgmQr/1Z0FHRSoAfQcNvaFguSH8PS++JP4hWPa3gpVQz/AKeA=', 'base64');
const uploads = [];
let rejectUploadAt = null;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png' };

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/api/job-applications.php') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (pathname === '/api/vehicle-images.php' && request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const form = await new Request('http://localhost/upload', {
        method: 'POST', headers: request.headers, body: Buffer.concat(chunks),
      }).formData();
      assert.equal(form.get('action'), 'upload');
      assert.equal(form.get('vehicle_id'), vehicleId);
      const file = form.get('image');
      assert.ok(file instanceof File);
      if (uploads.length === rejectUploadAt) {
        rejectUploadAt = null;
        response.writeHead(415, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Formato no admitido (prueba).' }));
        return;
      }
      const url = `/uploads/vehicles/${uploads.length + 1}.jpg`;
      uploads.push({ url, name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ url }));
      return;
    }
    const saved = uploads.find((upload) => upload.url === pathname);
    if (saved) {
      response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(saved.bytes);
      return;
    }
    const filename = path.resolve(root, `.${pathname}`);
    if (!filename.startsWith(path.resolve(root) + path.sep)) { response.writeHead(403).end(); return; }
    const contents = await readFile(filename);
    response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] || 'application/octet-stream' }).end(contents);
  } catch (error) {
    const status = error.code === 'ENOENT' ? 404 : 500;
    response.writeHead(status).end(status === 404 ? '' : String(error));
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  await context.addInitScript(({ vehicleId }) => {
    const session = { access_token: 'fixture', user: { id: 'fixture-user', email: 'fixture@example.invalid' } };
    const rows = [];
    const writes = [];
    const from = (table) => {
      let single = false;
      let filterId;
      let inserted;
      let changes;
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        gte: () => query,
        eq: (key, value) => { if (key === 'id') filterId = value; return query; },
        single: () => { single = true; return query; },
        insert: (value) => { inserted = value; return query; },
        update: (value) => { changes = value; return query; },
        then: (resolve) => {
          const matching = table === 'vehicles' ? rows.filter((row) => !filterId || row.id === filterId) : [];
          if (inserted) {
            const row = { id: vehicleId, images: [], published_at: null, sold_at: null, ...inserted };
            rows.push(row);
            if (table === 'vehicles') writes.push({ method: 'insert', payload: { ...inserted } });
            return resolve({ data: row, error: null });
          }
          if (changes) {
            matching.forEach((row) => Object.assign(row, changes));
            if (table === 'vehicles') writes.push({ method: 'update', payload: { ...changes } });
          }
          resolve({ data: single ? matching[0] : matching, error: null });
        },
      };
      return query;
    };
    window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session } }) }, from }) };
    window.fixtureVehicles = rows;
    window.fixtureVehicleWrites = writes;
  }, { vehicleId });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/admin/admin.html#vehicles`);
  await page.locator('#newVehicleBtn').click();
  const input = page.locator('#photos');
  const accepted = (await input.getAttribute('accept')).toLowerCase().split(',').map((format) => format.trim());
  assert.ok(accepted.includes('.jpeg'));
  assert.ok(accepted.includes('.heic'));

  const makeJpeg = async (color) => Buffer.from(await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 18;
    const context = canvas.getContext('2d');
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  }, color), 'base64');
  const first = { name: 'misma.JPEG', mimeType: 'image/jpeg', buffer: await makeJpeg('#e22') };
  const second = { name: 'misma.JPEG', mimeType: 'image/jpeg', buffer: await makeJpeg('#22e') };
  const jpegNamedHeic = { ...second, name: 'JpegConExtension.HEIC', mimeType: 'image/heic' };
  const iphone = { name: 'iPhone.HEIC', mimeType: '', buffer: heic };
  const heicNamedJpeg = { ...iphone, name: 'iPhone.JPEG', mimeType: 'image/jpeg' };
  const photos = page.locator('#photoList [data-pending-photo]');
  const keys = () => photos.evaluateAll((items) => items.map((item) => item.dataset.pendingPhoto));

  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('#choosePhotos').click(),
  ]);
  await picker.setFiles(first);
  await photos.first().waitFor();
  await page.locator('#clear').click();
  await photos.first().waitFor({ state: 'detached' });

  await page.locator('#title').fill('Unidad de prueba');
  await input.setInputFiles({ name: 'archivo-danado.JPEG', mimeType: 'image/jpeg', buffer: Buffer.from('invalid') });
  await page.locator('#save').click();
  await page.locator('#msg').filter({ hasText: 'archivo-danado.JPEG' }).waitFor();
  assert.equal(await page.evaluate(() => window.fixtureVehicleWrites.length), 0);
  assert.equal(uploads.length, 0);
  await page.locator('#photoDeleteSelected').click();
  await photos.first().waitFor({ state: 'detached' });

  await input.setInputFiles([first, heicNamedJpeg, jpegNamedHeic, iphone, second]);
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('#photoList [data-pending-photo] img')];
    return images.length === 5 && images.every((image) => image.complete && image.naturalWidth > 0);
  });
  assert.deepEqual(await photos.locator('img').evaluateAll((images) => images.map((image) => [image.naturalWidth, image.naturalHeight])), [[24, 18], [32, 24], [24, 18], [32, 24], [24, 18]]);
  assert.ok(await photos.evaluateAll((items) => items.every((item) => {
    const caption = item.querySelector('.photo-item__caption');
    const visible = caption.getBoundingClientRect().bottom <= item.getBoundingClientRect().bottom;
    return visible && Boolean(caption.querySelector('.photo-item__name')?.textContent);
  })), 'Filenames and position labels fit below the thumbnails');
  const [firstKey, heicNamedJpegKey, jpegNamedHeicKey, heicKey, secondKey] = await keys();
  assert.equal(new Set(await keys()).size, 5);

  await photos.nth(1).dragTo(photos.nth(0), { targetPosition: { x: 10, y: 20 } });
  assert.deepEqual(await keys(), [heicNamedJpegKey, firstKey, jpegNamedHeicKey, heicKey, secondKey]);
  assert.match(await photos.first().innerText(), /principal/i);
  await photos.nth(2).press('Enter');
  await page.locator('#photoMoveLeft').click();
  const orderedPhotos = [heicNamedJpegKey, jpegNamedHeicKey, firstKey, heicKey, secondKey];
  assert.deepEqual(await keys(), orderedPhotos);

  rejectUploadAt = 1;
  await page.locator('#savePublish').click();
  await page.locator('#msg').filter({ hasText: 'Formato no admitido (prueba).' }).waitFor();
  assert.equal(uploads.length, 1);
  assert.deepEqual(await keys(), orderedPhotos);
  const afterFailure = await page.evaluate(() => window.fixtureVehicles.map(({ id, status, images, published_at }) => ({ id, status, images, published_at })));
  assert.deepEqual(afterFailure, [{ id: vehicleId, status: 'hidden', images: [], published_at: null }]);
  await page.locator('#savePublish').click();
  await page.waitForFunction(() => window.fixtureVehicles[0]?.images.length === 5);
  await page.locator('#msg').filter({ hasText: /guardado/i }).waitFor();

  await photos.first().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.fixtureVehicles.length), 1);
  assert.equal(uploads.length, 5);
  assert.match(uploads[0].name, /^iPhone\.jpe?g$/i);
  assert.equal(uploads[0].type, 'image/jpeg');
  assert.equal(uploads[0].bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
  assert.equal(uploads[1].type, 'image/jpeg');
  assert.deepEqual(uploads[1].bytes, second.buffer);
  assert.deepEqual(uploads[2].bytes, first.buffer);
  assert.equal(uploads[3].bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
  assert.deepEqual(uploads[4].bytes, second.buffer);
  const originalUrls = uploads.map(({ url }) => `${origin}${url}`);
  assert.deepEqual(await page.evaluate(() => window.fixtureVehicles[0].images), originalUrls);
  assert.equal(await page.evaluate(() => window.fixtureVehicles[0].status), 'available');
  const publicWrites = await page.evaluate(() => window.fixtureVehicleWrites.filter(({ payload }) => payload.status === 'available'));
  assert.equal(publicWrites.length, 1);
  assert.equal(publicWrites[0].method, 'update');
  assert.deepEqual(publicWrites[0].payload.images, originalUrls);
  assert.ok(Number.isFinite(Date.parse(publicWrites[0].payload.published_at)));

  // Reordering previously saved photos keeps an additional staged photo ready to upload.
  const savedPhotos = page.locator('#photoList [data-photo-select]');
  await savedPhotos.last().waitFor();
  await input.setInputFiles(first);
  await photos.first().waitFor();
  await savedPhotos.nth(1).dragTo(savedPhotos.nth(0), { targetPosition: { x: 10, y: 20 } });
  await page.waitForFunction((url) => window.fixtureVehicles[0].images[0] === url, originalUrls[1]);
  await photos.first().waitFor();
  assert.equal(uploads.length, 5);
  const savedOrder = [originalUrls[1], originalUrls[0], ...originalUrls.slice(2)];
  await page.locator('#title').fill('Unidad con cambios pendientes');
  rejectUploadAt = 5;
  await page.locator('#saveHidden').click();
  await page.locator('#msg').filter({ hasText: 'Formato no admitido (prueba).' }).waitFor();
  assert.equal(uploads.length, 5);
  assert.equal(await page.evaluate(() => window.fixtureVehicles[0].status), 'available');
  assert.equal(await page.evaluate(() => window.fixtureVehicles[0].title), 'Unidad de prueba');
  assert.deepEqual(await page.evaluate(() => window.fixtureVehicles[0].images), savedOrder);
  await page.locator('#saveHidden').click();
  await page.waitForFunction(() => window.fixtureVehicles[0]?.images.length === 6);
  assert.equal(uploads.length, 6);
  assert.equal(await page.evaluate(() => window.fixtureVehicles[0].status), 'hidden');
  assert.equal(await page.evaluate(() => window.fixtureVehicles[0].title), 'Unidad con cambios pendientes');
  assert.deepEqual(await page.evaluate(() => window.fixtureVehicles[0].images), [...savedOrder, `${origin}${uploads[5].url}`]);
  assert.deepEqual(errors, []);
  console.log('Vehicle photos browser test passed');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
