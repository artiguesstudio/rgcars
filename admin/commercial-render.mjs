const TEMPLATE_DIRECTORY = new URL('./commercial-templates/', import.meta.url);
const RG_CARS_HOSTS = new Set(['rgcars.com.ar', 'www.rgcars.com.ar']);
const PHOTO_TYPES = /^image\/(?:jpe?g|png|webp|avif|gif)$/i;
const PHOTO_SIZE_LIMIT = 20 * 1024 * 1024;
const PHOTO_CACHE_SIZE = 8;
const WIDTH = 1080;
const HEIGHTS = { feed: 1350, story: 1920 };
const TEMPLATE_VERSIONS = { available: '20261207-portadas', sold: '20261207-vendidos' };
const AVAILABLE_AMOUNTS = {
  own: { y: 1217.89, size: 72 },
  consignment: { y: 1242.71, size: 83.17 },
};
const FONTS = {
  heading: 'Impact, "RG Cars Anton", sans-serif',
  condensed: '"RG Cars Bebas", sans-serif',
};
const SOLD_ART = {
  feed: {
    origin: [0, 0],
    photo: [[284.92, 637.45], [922.38, 590.84], [964.93, 1131.8], [327.47, 1178.41]],
    label: [556.6714, 1221.9262],
  },
  story: {
    // The Illustrator file has bleed. Its inner 1080 × 1920 artboard starts here.
    origin: [1.05, 1.36],
    photo: [[286.56, 881.33], [924.01, 834.73], [966.56, 1375.69], [329.1, 1422.3]],
    label: [558.3066, 1465.8147],
  },
};
const loadedAssets = new Map();
const loadedPhotos = new Map();

function cached(map, key, load) {
  if (!map.has(key)) {
    const request = load().catch((error) => {
      if (map.get(key) === request) map.delete(key);
      throw error;
    });
    map.set(key, request);
  }
  return map.get(key);
}

function loadFonts() {
  return cached(loadedAssets, 'fonts', async () => {
    const fonts = [
      ['RG Cars Anton', 'Anton-Regular.ttf'],
      ['RG Cars Bebas', 'BebasNeue-Regular.ttf'],
    ];
    try {
      await Promise.all(fonts.map(async ([family, file]) => {
        const font = new FontFace(family, `url("${new URL(file, TEMPLATE_DIRECTORY).href}")`);
        document.fonts.add(await font.load());
      }));
    } catch {
      throw new Error('No se pudieron cargar las tipografías de la plantilla. Reintentá.');
    }
  });
}

async function decodeImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagen vacía.');
  return image;
}

export function commercialTemplateVersion(kind) {
  return TEMPLATE_VERSIONS[kind];
}

function loadTemplate(kind, file) {
  const url = new URL(file, TEMPLATE_DIRECTORY);
  url.searchParams.set('v', commercialTemplateVersion(kind));
  return cached(loadedAssets, url.href, async () => {
    try {
      return await decodeImage(url.href);
    } catch {
      if (kind === 'available') throw new Error(`No se pudo cargar la plantilla ${file}. Reintentá cuando esté publicada.`);
      throw new Error('No se pudo cargar la plantilla comercial. Reintentá.');
    }
  });
}

/** Allow the real catalogue's raster assets without turning the renderer into a URL proxy. */
export function commercialPhotoUrl(value, {
  page = globalThis.location?.href,
  supabase = globalThis.RG?.SUPABASE_URL,
} = {}) {
  const invalid = () => new Error('Elegí una foto de la galería de esta unidad.');
  if (!value || !page) throw invalid();
  let url;
  let site;
  let pathname;
  try {
    site = new URL(page);
    url = new URL(value, site);
    pathname = decodeURIComponent(url.pathname);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || /[\\\u0000-\u001f\u007f]/.test(pathname)
      || pathname.split('/').some((segment) => segment === '.' || segment === '..')) throw invalid();
  } catch {
    throw invalid();
  }
  const sitePhoto = /^\/(?:uploads\/vehicles|media\/vehicles|imagenes)\/[^?#]+\.(?:jpe?g|png|webp|avif|gif)$/i.test(pathname);
  if (sitePhoto && (url.origin === site.origin || (RG_CARS_HOSTS.has(url.hostname) && !url.port))) {
    if (url.origin !== site.origin && RG_CARS_HOSTS.has(site.hostname)) {
      return new URL(url.pathname + url.search, site.origin).href;
    }
    url.hash = '';
    return url.href;
  }
  if (supabase && url.origin === new URL(supabase).origin
    && /^\/storage\/v1\/object\/public\/vehicles\/.+\.(?:jpe?g|png|webp|avif|gif)$/i.test(pathname)) {
    url.hash = '';
    return url.href;
  }
  throw invalid();
}

function loadCommercialPhoto(value) {
  const url = commercialPhotoUrl(value);
  if (!loadedPhotos.has(url) && loadedPhotos.size >= PHOTO_CACHE_SIZE) {
    loadedPhotos.delete(loadedPhotos.keys().next().value);
  }
  return cached(loadedPhotos, url, async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let objectUrl;
    try {
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || !PHOTO_TYPES.test(response.headers.get('Content-Type')?.split(';')[0].trim() || '')
        || Number(response.headers.get('Content-Length')) > PHOTO_SIZE_LIMIT) throw new Error('Foto no disponible.');
      const blob = await response.blob();
      if (blob.size > PHOTO_SIZE_LIMIT) throw new Error('Foto demasiado grande.');
      objectUrl = URL.createObjectURL(blob);
      return await decodeImage(objectUrl);
    } catch {
      throw new Error('No se pudo abrir la foto de esta unidad. Elegí otra de la galería o reintentá.');
    } finally {
      clearTimeout(timeout);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  });
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function bounded(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function drawFramedPhoto(ctx, image, { x, y, width, height }, crop) {
  const contain = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight) * 1.12;
  const zoom = bounded(crop?.zoom ?? 1, 1, 2.5, 1);
  const photoWidth = image.naturalWidth * contain * zoom;
  const photoHeight = image.naturalHeight * contain * zoom;
  const backdropWidth = image.naturalWidth * cover;
  const backdropHeight = image.naturalHeight * cover;
  const photoX = x + (width - photoWidth) / 2
    + Math.abs(width - photoWidth) / 2 * bounded(crop?.x, -1, 1, 0);
  const photoY = y + (height - photoHeight) / 2
    + Math.abs(height - photoHeight) / 2 * bounded(crop?.y, -1, 1, 0);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.filter = 'blur(24px)';
  ctx.drawImage(image, x + (width - backdropWidth) / 2, y + (height - backdropHeight) / 2,
    backdropWidth, backdropHeight);
  ctx.filter = 'none';
  ctx.fillStyle = 'rgba(12,12,12,.50)';
  ctx.fillRect(x, y, width, height);
  ctx.drawImage(image, photoX, photoY, photoWidth, photoHeight);
  ctx.restore();
}

function setFont(ctx, font, size, weight) {
  ctx.font = `${weight} ${size}px ${font}`;
}

function fittedLine(ctx, text, { x, y, width, size, font, color, minSize = 20, align = 'left', weight = 400 }) {
  if (!text) return;
  setFont(ctx, font, size, weight);
  const scale = Math.min(1, width / ctx.measureText(text).width);
  if (scale < 1) setFont(ctx, font, Math.max(minSize, Math.floor(size * scale)), weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, width);
}

function titleLines(ctx, title, width) {
  setFont(ctx, FONTS.heading, 83, 400);
  if (!title.includes(' ') || ctx.measureText(title).width <= width) return [title];
  const words = title.split(' ');
  let best;
  for (let split = 1; split < words.length; split += 1) {
    const lines = [words.slice(0, split).join(' '), words.slice(split).join(' ')];
    const maxWidth = Math.max(...lines.map((line) => ctx.measureText(line).width));
    if (!best || maxWidth < best.maxWidth) best = { lines, maxWidth };
  }
  return best.lines;
}

function drawAvailable(ctx, image, template, data) {
  const { title, detail, price, downPayment, mode, format, crop } = data;
  const story = format === 'story';
  const headingOffset = story ? 75 : 0;
  const priceOffset = story ? 500 : 0;
  drawFramedPhoto(ctx, image, story
    ? { x: 0, y: 304, width: WIDTH, height: 1304 }
    : { x: 0, y: 228, width: WIDTH, height: 880 }, crop);
  ctx.drawImage(template, 0, 0, WIDTH, HEIGHTS[format]);

  const lines = titleLines(ctx, title, 930);
  const headline = { x: 76.44, width: 930, font: FONTS.heading, color: '#fff' };
  if (lines.length === 2) {
    fittedLine(ctx, lines[0], { ...headline, y: 151 + headingOffset, size: 72 });
    fittedLine(ctx, lines[1], { ...headline, y: 224 + headingOffset, size: 72 });
  } else {
    fittedLine(ctx, lines[0], { ...headline, y: 215.97 + headingOffset, size: 130 });
  }
  drawAvailableDetail(ctx, detail, 272.53 + headingOffset);

  const { y, size } = AVAILABLE_AMOUNTS[mode];
  const money = { y: y + priceOffset, size, width: 450, align: 'center', font: FONTS.condensed, color: '#fff' };
  fittedLine(ctx, price, { ...money, x: 285.1 });
  fittedLine(ctx, downPayment, { ...money, x: 795.1, color: '#e42226' });
}

function drawAvailableDetail(ctx, detail, y) {
  if (!detail) return;
  const segments = detail.split(/( · )/);
  ctx.save();
  ctx.translate(76.44, y);
  setFont(ctx, FONTS.heading, 38, 400);
  const segmentWidths = segments.map(segment => ctx.measureText(segment).width);
  const width = segmentWidths.reduce((total, next) => total + next, 0);
  ctx.scale(Math.min(1, 925 / width), 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let x = 0;
  for (const [index, segment] of segments.entries()) {
    ctx.fillStyle = segment === ' · ' ? '#f00' : '#fff';
    ctx.fillText(segment, x, 0);
    x += segmentWidths[index];
  }
  ctx.restore();
}

function drawSold(ctx, image, template, { title, saleLabel, format, crop }) {
  const { origin: [offsetX, offsetY], photo, label } = SOLD_ART[format];
  ctx.drawImage(template, 0, 0, WIDTH, HEIGHTS[format]);
  ctx.save();
  ctx.translate(-offsetX, -offsetY);

  const [[left, top], [right, upperRight]] = photo;
  const rotation = Math.atan2(upperRight - top, right - left);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const rotated = photo.map(([x, y]) => [(x - left) * cos + (y - top) * sin, (y - top) * cos - (x - left) * sin]);
  const localX = rotated.map(([x]) => x);
  const localY = rotated.map(([, y]) => y);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(left, top);
  for (const [x, y] of photo.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.clip();
  ctx.translate(left, top);
  ctx.rotate(rotation);
  drawFramedPhoto(ctx, image, {
    x: Math.min(...localX), y: Math.min(...localY),
    width: Math.max(...localX) - Math.min(...localX), height: Math.max(...localY) - Math.min(...localY),
  }, crop);
  ctx.restore();

  ctx.translate(...label);
  ctx.rotate(-4.4926 * Math.PI / 180);
  ctx.scale(1.0321, 1);
  ctx.transform(1, 0, Math.tan(.3052 * Math.PI / 180), 1, 0, 0);
  const imprint = { x: 89, align: 'center', width: 530, font: FONTS.condensed, color: '#111' };
  // The source has no separate name field. Keep its fixed slogan unobstructed.
  fittedLine(ctx, saleLabel, { ...imprint, y: -7, size: 65.5, color: '#e31b1e' });
  fittedLine(ctx, title, { ...imprint, y: 12, size: 25, minSize: 18 });
  ctx.restore();
}

/** Render once and export the same raster as an RGB JPG. */
export async function renderCommercialPiece(options) {
  const { kind, format, mode, photoUrl } = options ?? {};
  if (!['available', 'sold'].includes(kind) || !Object.hasOwn(HEIGHTS, format)) {
    throw new Error('Elegí un tipo y un formato de contenido.');
  }
  const title = cleanText(options.title).toLocaleUpperCase('es-AR');
  if (!title) throw new Error('Completá el título de la unidad.');
  const detail = cleanText(options.detail).toLocaleUpperCase('es-AR');
  const price = cleanText(options.price);
  const downPayment = cleanText(options.downPayment);
  const saleLabel = cleanText(options.saleLabel).toLocaleUpperCase('es-AR');
  if (kind === 'available') {
    if (!['own', 'consignment'].includes(mode)) throw new Error('Elegí la modalidad de la unidad.');
    if (!price || !downPayment) throw new Error('Completá el precio final y la entrega mínima de la ficha.');
  } else if (!['VENDIDO', 'VENDIDA'].includes(saleLabel)) {
    throw new Error('Elegí VENDIDO o VENDIDA para esta unidad.');
  }

  const file = kind === 'sold' ? `sold-${format}.svg` : `available-${mode}-${format}.svg`;
  const [image, template] = await Promise.all([loadCommercialPhoto(photoUrl), loadTemplate(kind, file), loadFonts()]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHTS[format];
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('El navegador no puede preparar la vista previa.');
  ctx.fillStyle = '#131313';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const data = { ...options, title, detail, price, downPayment, saleLabel };
  if (kind === 'sold') drawSold(ctx, image, template, data);
  else drawAvailable(ctx, image, template, data);
  const blob = await new Promise((resolve, reject) => canvas.toBlob((result) => {
    if (result) resolve(result);
    else reject(new Error('No se pudo exportar el JPG.'));
  }, 'image/jpeg', .93));
  return { canvas, blob, width: canvas.width, height: canvas.height };
}
