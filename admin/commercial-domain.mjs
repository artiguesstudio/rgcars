const PRICE_TOKEN = '{{precio_final}}';
const DOWN_PAYMENT_TOKEN = '{{entrega_minima}}';
const STOCK_URL = 'https://rgcars.com.ar/index.html#explorar-stock';
const UNSUPPORTED_CLAIMS = /\b(?:rto|services?|garantias?|cuotas?|financiacion|mantenimiento|posventa|kilometraje)\b|\b\d+\s*km\b|\bkm\s*\d+/;
const TRANSFER_CLAIMS = /\b(?:transferencia|transferido|transferida)\b/;
const FIELD_READOUT = /\b(?:que (?:motor|caja|combustible|equipamiento) (?:buscas|preferis|elegis)|el (?:tipo de combustible|color) es|la transmision es|cuanto pesa (?:el|la))\b/;
const DIRECT_CTA = /\b(?:escribime|escribinos|mandame|mandanos|contactanos|llamanos|hablame|hablanos|consultame|consultanos|veni|pasa|agenda|coordina|coordinen|pedime|pedinos|miralas|miralos|encontra|conoce|consulta(?=\s+(?:el|las|los|por)\b)|visita(?=\s+(?:el|nuestra|nuestro)\b)|mira(?=\s+.{0,30}\b(?:stock|unidades)\b))\b/g;
const MONEY_PATTERN = /(?:\b(?:USD|ARS)\s*\$?\s*|\bUS\s*\$\s*|\$\s*)(\d+(?:[.,\u00a0\u202f]\d+)*)/gi;

const oneLine = (value, limit = 180) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit)
  : '';
const wordKey = (value, limit) => oneLine(value, limit).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function normalizeCommercialMode(value) {
  const key = wordKey(value);
  if (['own', 'owned', 'propio', 'vehiculo propio'].includes(key)) return 'own';
  if (['consignment', 'consignacion', 'consignado', 'en consignacion'].includes(key)) return 'consignment';
  return null;
}

const LEGACY_VEHICLE_TYPES = {
  auto: 'auto', automovil: 'auto', coche: 'auto', sedan: 'auto', hatchback: 'auto',
  moto: 'moto', motocicleta: 'moto', motorcycle: 'moto',
  camioneta: 'camioneta', pickup: 'camioneta', 'pick up': 'camioneta',
};
const VEHICLE_TYPES = {
  ...LEGACY_VEHICLE_TYPES,
  autos: 'auto', automoviles: 'auto', hatch: 'auto',
  motos: 'moto', motocicletas: 'moto',
  camionetas: 'camioneta', pickups: 'camioneta', 'pick ups': 'camioneta',
  suv: 'camioneta', suvs: 'camioneta', 's u v': 'camioneta',
  'sport utility vehicle': 'camioneta', 'vehiculo utilitario deportivo': 'camioneta',
};

function normalizeType(value) {
  const key = wordKey(value).replace(/[._\p{Pd}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  return Object.hasOwn(VEHICLE_TYPES, key) ? VEHICLE_TYPES[key] : null;
}

function declaredVehicleType(row) {
  const labels = [row?.body_type, row?.body_style, row?.carroceria, row?.vehicle_type, row?.tipo_vehiculo, row?.category, row?.type];
  const known = labels.map((label) => normalizeType(label)).filter(Boolean);
  return known.find((type) => type !== 'auto') || known[0] || null;
}

function normalizeStatus(value) {
  const key = wordKey(value);
  if (['sold', 'vendido', 'vendida'].includes(key)) return 'sold';
  if (['available', 'disponible'].includes(key)) return 'available';
  return key;
}

function decimalKey(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, '');
  const fraction = (match[2] || '').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function formatExactAmount(key, currency) {
  if (key === null || !currency) return '';
  const [whole, fraction] = key.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${currency === 'USD' ? 'US$' : '$'} ${grouped}${fraction ? `,${fraction.padEnd(2, '0')}` : ''}`;
}

function displayedAmountKey(value) {
  const normalized = value.replace(/[\u00a0\u202f]/g, '.');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(normalized)) return decimalKey(normalized.replace(/\./g, '').replace(',', '.'));
  if (/^\d+(?:,\d+)?$/.test(normalized)) return decimalKey(normalized.replace(',', '.'));
  return /^\d+\.\d{1,2}$/.test(normalized) ? decimalKey(normalized) : null;
}

export function commercialOffer(vehicle = {}, options = {}) {
  const data = vehicle.offer || vehicle;
  const requestedCurrency = oneLine(data.currency).toUpperCase() || 'ARS';
  const currency = ['ARS', 'USD'].includes(requestedCurrency) ? requestedCurrency : null;
  const priceKey = decimalKey(data.priceKey ?? data.price);
  const downPaymentKey = decimalKey(data.downPaymentKey ?? data.minimum_down_payment ?? data.entrega_minima ?? data.min_down_payment ?? data.downPayment);
  const modality = normalizeCommercialMode(options.modality ?? vehicle.modality ?? vehicle.commercial_modality);
  const transferIncluded = modality === 'own' && (data.transferIncluded === true || data.transfer_included === true || data.transferencia_incluida === true);
  const issues = [];
  if (priceKey === null) issues.push('Completá el precio final de la ficha.');
  if (downPaymentKey === null) issues.push('Completá la entrega mínima de la ficha.');
  if (!currency) issues.push('Elegí una moneda válida para la oferta.');
  return {
    currency, priceKey, downPaymentKey, transferIncluded, modality,
    price: priceKey === null ? null : Number(priceKey),
    downPayment: downPaymentKey === null ? null : Number(downPaymentKey),
    priceText: formatExactAmount(priceKey, currency),
    downPaymentText: formatExactAmount(downPaymentKey, currency),
    complete: issues.length === 0, issues,
  };
}

function safeFact(value) {
  const text = oneLine(value, 80);
  return text && !UNSUPPORTED_CLAIMS.test(wordKey(text)) && !TRANSFER_CLAIMS.test(wordKey(text))
    && !/[\r\n${}<>?#]/.test(text) && !/https?:|\b(?:usd|ars)\b/i.test(text) ? text : '';
}

function verifiedFacts(row) {
  const facts = [];
  const add = (key, angle, value) => {
    const exact = safeFact(typeof value === 'number' ? String(value) : value);
    if (exact && !facts.some((fact) => wordKey(fact.value) === wordKey(exact))) {
      facts.push({ key, angle, value: exact });
    }
  };
  add('motor', 'Motor', row.engine);
  add('caja', 'Caja', row.transmission);
  add('traccion', 'Tracción', row.drivetrain);
  const equipment = Array.isArray(row.featured_equipment) ? row.featured_equipment
    : String(row.featured_equipment ?? '').slice(0, 450).split(/[\r\n;,]+/);
  for (const [index, item] of equipment.slice(0, 5).entries()) {
    add(`equipamiento-${index + 1}`, 'Equipamiento', item);
  }
  add('combustible', 'Combustible', row.fuel_type || row.fuel);
  add('color', 'Color', row.color);
  if (Number.isInteger(Number(row.doors)) && Number(row.doors) >= 2 && Number(row.doors) <= 6) {
    add('puertas', 'Puertas', row.doors);
  }
  if (/^(?:19|20)\d{2}$/.test(String(row.year ?? ''))) add('anio', 'Año', row.year);
  return facts;
}

const safeVehicleIdentity = (value) => value.replace(MONEY_PATTERN, '').replace(/https?:\/\/\S+/gi, '').replace(/\s*[-–·|]+\s*$/, '').trim();

export function commercialVehicle(row = {}, options = {}) {
  const modality = normalizeCommercialMode(options.modality ?? row.commercial_modality ?? row.modality);
  const brand = oneLine(row.brand, 55);
  const model = oneLine(row.model, 55);
  const version = oneLine(row.version ?? row.trim_level ?? row.trim, 65);
  const alreadyIncludesBrand = brand && wordKey(model).startsWith(`${wordKey(brand)} `);
  const modelName = alreadyIncludesBrand ? model : [brand, model].filter(Boolean).join(' ');
  const identityName = safeVehicleIdentity(modelName || oneLine(row.title));
  const identityVersion = safeVehicleIdentity(version);
  const containsVersion = wordKey(identityName) === wordKey(identityVersion)
    || wordKey(identityName).endsWith(` ${wordKey(identityVersion)}`);
  return {
    id: row.id == null ? null : String(row.id),
    status: normalizeStatus(row.status),
    modality,
    type: options.vehicleType ?? declaredVehicleType(row),
    gender: options.soldGender ?? row.sold_gender ?? null,
    name: oneLine(row.title) || modelName,
    identityName: identityName && identityVersion && !containsVersion ? `${identityName} ${identityVersion}` : identityName,
    brand, model, version,
    year: row.year == null || row.year === '' ? null : Number(row.year),
    km: row.km == null || row.km === '' ? null : Number(row.km),
    images: Array.isArray(row.images) ? row.images.filter((url) => typeof url === 'string' && url.trim()) : [],
    rtoConfirmed: modality === 'own' && (row.rto_current === true || row.rto_vigente === true),
    serviceConfirmed: modality === 'own' && (row.service_current === true || row.service_al_dia === true),
    facts: verifiedFacts(row),
    offer: commercialOffer(row, { modality }),
  };
}

function asCommercialVehicle(vehicle) {
  return Array.isArray(vehicle?.facts) && vehicle.offer ? vehicle : commercialVehicle(vehicle);
}

export function soldCommercialVehicle(snapshot, row) {
  const atSale = snapshot || row || {};
  const photographedType = declaredVehicleType(atSale);
  const declaredType = declaredVehicleType(row);
  // Preserve a confirmed detailed snapshot type over a generic catalog default.
  // A specific category declared or corrected in the stock can fix older snapshots.
  const type = declaredType && (declaredType !== 'auto' || !photographedType)
    ? declaredType : photographedType;
  return commercialVehicle(atSale, { vehicleType: type });
}

function normalizeSoldGender(value) {
  const key = wordKey(value);
  if (['vendida', 'feminine', 'femenino', 'femenina'].includes(key)) return 'feminine';
  if (['vendido', 'masculine', 'masculino', 'masculina'].includes(key)) return 'masculine';
  return null;
}

export function soldIdentity(vehicle, choice) {
  const type = declaredVehicleType(vehicle);
  const typeGender = type === 'auto' ? 'masculine' : type ? 'feminine' : null;
  const gender = normalizeSoldGender(choice) || normalizeSoldGender(vehicle?.gender) || typeGender;
  if (!gender) return null;
  const matchingNoun = gender === typeGender ? type : null;
  return gender === 'feminine'
    ? { gender, label: 'VENDIDA', noun: matchingNoun || 'unidad', article: 'Esta' }
    : { gender, label: 'VENDIDO', noun: matchingNoun || 'vehículo', article: 'Este' };
}

export function makeSoldCopy(vehicle, choice, stockUrl = STOCK_URL) {
  return makeAutomaticSoldDraft(vehicle, choice, stockUrl)?.text || '';
}

export function makeAutomaticSoldDraft(vehicle, choice, stockUrl = STOCK_URL) {
  const current = asCommercialVehicle(vehicle);
  const sale = soldIdentity(current, choice);
  if (!sale || !current.identityName) return null;
  const opening = sale.gender === 'feminine' ? 'Vendida la' : 'Vendido el';
  const name = safeVehicleIdentity(current.model) || current.identityName;
  return {
    text: `${opening} ${name}! Gracias por elegir RG Cars.\n\nMirá qué unidades tenemos hoy en stock:\n${stockUrl}`,
    kind: 'sold_copy',
    origin: 'automatic_sold',
    gender: sale.gender,
  };
}

export function legacySoldCopy(text, snapshotVehicle, stockUrl = STOCK_URL, choice) {
  if (typeof text !== 'string' || !snapshotVehicle) return false;
  const current = asCommercialVehicle(snapshotVehicle);
  const formerTypeKey = wordKey(snapshotVehicle.category ?? snapshotVehicle.vehicle_type ?? snapshotVehicle.type)
    .replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  const type = Object.hasOwn(LEGACY_VEHICLE_TYPES, formerTypeKey) ? LEGACY_VEHICLE_TYPES[formerTypeKey] : null;
  const inferredGender = type === 'auto' ? 'masculine' : type ? 'feminine' : null;
  const gender = inferredGender || normalizeSoldGender(choice ?? snapshotVehicle.gender ?? snapshotVehicle.sold_gender);
  if (!current.identityName || !gender) return false;
  const opening = gender === 'feminine'
    ? `Esta ${type || 'unidad'}, ${current.identityName}, ya está vendida.`
    : `Este ${type || 'vehículo'}, ${current.identityName}, ya está vendido.`;
  const callsToAction = [
    'Mirá las unidades disponibles en RG Cars TDF:',
    'Encontrá tu próxima unidad entre las disponibles de RG Cars TDF:',
  ];
  const links = new Set([
    stockUrl, STOCK_URL,
    'https://rgcars.com.ar/#explorar-stock',
    'https://www.rgcars.com.ar/#explorar-stock',
    'https://www.rgcars.com.ar/index.html#explorar-stock',
  ]);
  return callsToAction.some((cta) => [...links].some((link) => text === `${opening}\n\n${cta}\n${link}`));
}

const SALE_CONFIRMATION = /\b(?:vendid[oa]|se vendio|ya tiene dueno|encontro dueno|venta (?:cerrada|confirmada)|(?:se cerro|cerramos) la venta)\b/;
const SOLD_STOCK_DIRECTION = /\b(?:stock|disponibles?|otr[oa]s? (?:unidad(?:es)?|auto(?:s)?|camioneta(?:s)?|moto(?:s)?|vehiculos?)|proxim[oa] (?:vehiculo|auto|camioneta|moto|unidad)|estas buscando|tenes en mente)\b/;
const SOLD_FORBIDDEN = /\b(?:precio|importes?|cuotas?|financiacion|transferencia|garantias?|entrega(?:s| minima)?|entregad[oa]s?|entregamos|comprador(?:a|es|as)?|nuevo propietario|nueva propietaria)\b/;
const SOLD_NOUNS = /\b(?:este|esta|el|la|un|una) (auto|automovil|coche|vehiculo|moto|motocicleta|camioneta|suv|pick up|pickup|unidad)\b/g;

function saleNamePattern(vehicle) {
  const names = [vehicle.model, vehicle.identityName]
    .map((name) => wordKey(name).match(/[\p{L}\p{N}]+/gu)?.join('[\\s-]*'))
    .filter(Boolean);
  return names.length ? `(?:${[...new Set(names)].join('|')})` : null;
}

function wrongSoldConcordance(text, vehicle, identity) {
  const key = wordKey(text, 1500);
  if (identity.gender === 'feminine' ? /\bvendido\b/.test(key) : /\bvendida\b/.test(key)) return true;
  const name = saleNamePattern(vehicle);
  const incorrectArticle = identity.gender === 'feminine' ? '(?:el|este|un)' : '(?:la|esta|una)';
  if (name && new RegExp(`\\b${incorrectArticle}\\s+${name}\\b`, 'u').test(key)) return true;

  // Stock CTAs may mention other vehicle types. Only verify nouns used to
  // identify this sale, never nouns in the buyer's next search.
  const vehicleReference = name && new RegExp(`\\b${name}\\b`, 'u');
  const saleStatements = text.split(/[!?\n]+|\.(?=\s|$)/).map((part) => wordKey(part));
  return saleStatements.filter((statement) => SALE_CONFIRMATION.test(statement)
    || vehicleReference?.test(statement))
    .some((statement) => [...statement.matchAll(SOLD_NOUNS)].some((match) => {
      const type = normalizeType(match[1]);
      const nounGender = ['auto', 'automovil', 'coche', 'vehiculo'].includes(match[1]) ? 'masculine' : 'feminine';
      const actualArticle = match[0].split(' ')[0];
      const articleGender = ['este', 'el', 'un'].includes(actualArticle) ? 'masculine' : 'feminine';
      return nounGender !== identity.gender || articleGender !== identity.gender
        || (type && ['auto', 'moto', 'camioneta'].includes(identity.noun) && type !== identity.noun);
    }));
}

export function validateSoldCommercialCopy(text, { vehicle, choice, strict = false } = {}) {
  const content = String(text ?? '');
  const key = wordKey(content, 1500);
  if ([...content.matchAll(MONEY_PATTERN)].length || SOLD_FORBIDDEN.test(key) || UNSUPPORTED_CLAIMS.test(key) || TRANSFER_CLAIMS.test(key)) {
    return ['El texto de venta debe quedar sin importes, beneficios ni afirmaciones sobre entrega o comprador.'];
  }
  const current = vehicle && asCommercialVehicle(vehicle);
  const identity = current && soldIdentity(current, choice);
  if (identity && wrongSoldConcordance(content, current, identity)) {
    return ['Revisá que la concordancia del copy coincida con la pieza.'];
  }
  if (strict && (!identity || !SALE_CONFIRMATION.test(key) || !SOLD_STOCK_DIRECTION.test(key)
    || /\b(?:sigue|todavia esta|aun esta|queda) disponible\b/.test(key)
    || (key.match(DIRECT_CTA) || []).length !== 1
    || !new RegExp(`\\b${saleNamePattern(current) || '(?!)'}\\b`, 'u').test(key)
    || containsUnverifiedNumber(content, current.identityName)
    || /https?:|www\.|\{\{|#|[¿¡]|\p{Extended_Pictographic}/u.test(content))) {
    return ['El copy debe nombrar la unidad, comunicar la venta e invitar a ver el stock o consultar por otra unidad. Usá voseo y sólo signos de cierre, sin enlaces ni emojis.'];
  }
  return [];
}

function draftOffer(offer) {
  const { currency, priceKey, downPaymentKey, modality, transferIncluded } = offer;
  return { currency, priceKey, downPaymentKey, modality, transferIncluded };
}

function availableTextIssues(text, offer) {
  const key = wordKey(text.replace(/\s+/g, ' ').slice(0, 1500), 1500);
  if (UNSUPPORTED_CLAIMS.test(key) || (!offer.transferIncluded && TRANSFER_CLAIMS.test(key))) {
    return ['Revisá el texto. La oferta no admite esas condiciones o menciones.'];
  }
  return [];
}

export function createCommercialDraft(piece, vehicle) {
  const current = asCommercialVehicle(vehicle);
  const offer = current.offer;
  const template = typeof piece?.template === 'string' ? piece.template.trim() : '';
  if (!offer.complete) throw new Error(offer.issues.join(' '));
  if (current.status !== 'available') throw new Error('La generación corresponde a una unidad disponible.');
  if (piece?.kind === 'copy' && !current.modality) throw new Error('Elegí la modalidad de la unidad antes de generar.');
  if (template.split(PRICE_TOKEN).length !== 2 || template.split(DOWN_PAYMENT_TOKEN).length !== 2 || [...template.matchAll(MONEY_PATTERN)].length) {
    throw new Error('La propuesta no contiene los dos campos de oferta válidos.');
  }
  const text = template.replace(PRICE_TOKEN, offer.priceText).replace(DOWN_PAYMENT_TOKEN, offer.downPaymentText);
  if (/\{\{|\}\}/.test(text)) throw new Error('La propuesta contiene campos sin completar.');
  const issues = availableTextIssues(text, offer);
  if (issues.length) throw new Error(issues.join(' '));
  return { text, angle: oneLine(piece.angle, 45), kind: piece.kind, offer: draftOffer(offer) };
}

function offerMentions(text) {
  let previousEnd = 0;
  return [...text.matchAll(MONEY_PATTERN)].map((match) => {
    const prefix = wordKey(text.slice(previousEnd, match.index).split(/[.!?\n]/).at(-1));
    const down = /\b(?:entrega(?: minima)?|anticipo|adelanto)\b/.test(prefix);
    const price = /\b(?:precio(?: final)?|sale|vale|cuesta|valor final)\b/.test(prefix);
    previousEnd = match.index + match[0].length;
    return {
      offset: match.index, token: match[0],
      role: down === price ? null : down ? 'downPayment' : 'price',
      currency: /^(?:US\s*\$|USD)/i.test(match[0]) ? 'USD' : 'ARS',
      key: displayedAmountKey(match[1]),
    };
  });
}

function roleMentions(mentions, oldOffer) {
  if (mentions.length !== 2) return null;
  const roles = {};
  for (const item of mentions) {
    const role = item.role || (oldOffer?.priceKey !== oldOffer?.downPaymentKey && item.currency === oldOffer?.currency
      ? item.key === oldOffer.priceKey ? 'price' : item.key === oldOffer.downPaymentKey ? 'downPayment' : null : null);
    if (!role || roles[role]) return null;
    roles[role] = item;
  }
  return roles;
}

function resolveDraftOffer(draft, vehicle, allowReplace) {
  const current = asCommercialVehicle(vehicle);
  const offer = current.offer;
  let text = String(draft?.text ?? '');
  const issues = [...offer.issues];
  if (current.status !== 'available') issues.push('La unidad ya no está disponible.');
  if (draft?.kind === 'copy' && !current.modality) issues.push('Completá la modalidad de la unidad.');
  const oldOffer = draft?.offer;
  // Transfer wording we issued as a standalone sentence can safely be removed on a changed offer.
  if (oldOffer?.transferIncluded && !offer.transferIncluded) text = text.replace(/(?:\n+| )Transferencia incluida\./g, '');
  issues.push(...availableTextIssues(text, offer));
  if (issues.length) return { text, offer: draftOffer(offer), conflict: null, issues };

  const mentions = offerMentions(text);
  const amounts = roleMentions(mentions, oldOffer || offer);
  const valid = amounts && ['price', 'downPayment'].every((role) => {
    const amount = amounts[role];
    return (amount.currency === offer.currency && amount.key === offer[`${role}Key`])
      || (oldOffer && amount.currency === oldOffer.currency && amount.key === oldOffer[`${role}Key`]);
  });
  if (!amounts || (!valid && !allowReplace)) {
    return { text, offer: draftOffer(offer), issues, conflict: {
      message: 'Los importes del texto no coinciden con la oferta. Revisalos antes de copiar.',
      amounts: mentions.map(({ token }) => token),
      current: { price: offer.priceText, downPayment: offer.downPaymentText },
      canCorrect: Boolean(amounts),
    } };
  }
  const replacements = Object.entries(amounts)
    .filter(([role, item]) => item.token !== offer[`${role}Text`])
    .sort((a, b) => b[1].offset - a[1].offset);
  for (const [role, item] of replacements) {
    text = text.slice(0, item.offset) + offer[`${role}Text`] + text.slice(item.offset + item.token.length);
  }
  return { text, offer: draftOffer(offer), conflict: null, issues };
}

export function reconcileCommercialDraft(draft, vehicle) {
  return resolveDraftOffer(draft, vehicle, false);
}

export function correctCommercialDraft(draft, vehicle) {
  return resolveDraftOffer(draft, vehicle, true);
}


export function commercialComparison(value) {
  const text = typeof value?.text === 'string' ? value.text.slice(0, 1400) : '';
  return {
    text: text
      .replace(MONEY_PATTERN, '[importe]')
      .replace(/https?:\/\/\S+|www\.\S+/gi, '[enlace]')
      .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[correo]')
      .replace(/\+?\d[\d ()-]{8,}\d/g, '[número]')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
      .trim(),
    angle: typeof value?.angle === 'string' && /^[a-z0-9-]{1,45}$/.test(value.angle) ? value.angle : undefined,
  };
}

export function planCommercialContent(vehicle, { kind, variants, avoidAngle, previousAngle, context = {} } = {}) {
  const current = asCommercialVehicle(vehicle);
  if (current.status !== 'available') throw new Error('La generación corresponde a una unidad disponible.');
  if (kind === 'copy' && !current.modality) throw new Error('Elegí la modalidad de la unidad antes de generar.');
  if (!current.offer.complete) throw new Error(current.offer.issues.join(' '));
  if (!current.identityName) throw new Error('Completá el nombre de la unidad.');
  if (kind !== 'scripts' && kind !== 'copy') throw new Error('Elegí guiones o copy.');

  const labels = kind === 'copy' ? ['copy'] : [...new Set(variants || ['A', 'B'])];
  if (!labels.length || (kind === 'scripts' && labels.some((label) => !['A', 'B'].includes(label)))) {
    throw new Error('Elegí una versión válida de guion.');
  }
  if (kind === 'scripts' && current.facts.length < 2) {
    throw new Error('Completá dos detalles verificables de la unidad para crear enfoques distintos.');
  }

  const entries = labels.map((label) => {
    const comparison = Object.fromEntries(['current', 'previous', 'other'].map((key) => [key, commercialComparison(context[label]?.[key])]));
    comparison.current.angle ??= previousAngle;
    comparison.other.angle ??= avoidAngle;
    const excluded = kind === 'scripts' ? comparison.other.angle : undefined;
    const facts = current.facts.filter((fact) => fact.key !== excluded);
    if (!facts.length) throw new Error('Completá más detalles verificables para generar un enfoque distinto.');
    return { label, facts, comparison };
  });
  return { current, kind, entries };
}

function cleanProposal(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit
    || /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new Error('La propuesta no tiene un formato de texto válido.');
  }
  return value.replace(/\r\n?/g, '\n').trim();
}

function editorialWords(value) {
  return wordKey(value
    .replace(MONEY_PATTERN, '')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\{\{[^{}]+\}\}|\[(?:importe|enlace|correo|número)\]/gi, ''), 1500)
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
}

function similarEditorialText(left, right) {
  const leftWords = new Set(editorialWords(left));
  const rightWords = new Set(editorialWords(right));
  if (!leftWords.size || !rightWords.size) return false;
  const shared = [...leftWords].filter((word) => rightWords.has(word)).length;
  return shared / (leftWords.size + rightWords.size - shared) >= 0.8;
}

function requireFreshProposal(text, comparison, related = []) {
  const lastTexts = [...Object.values(comparison).map((entry) => entry.text), ...related].filter(Boolean);
  if (lastTexts.some((prior) => similarEditorialText(text, prior))) {
    throw new Error('La propuesta repite demasiado una redacción anterior o la de la otra tarjeta.');
  }
}

function mentionsIdentity(text, vehicle) {
  const key = wordKey(text, 1500);
  const names = [vehicle.model, vehicle.identityName].map((value) => wordKey(value)).filter(Boolean);
  return names.some((name) => key.includes(name));
}

function includesVerifiedFact(text, fact) {
  const words = new Set(editorialWords(text));
  const evidence = editorialWords(fact.value);
  const usefulWords = evidence.filter((value) => value.length >= 4 || /^\d{2,}$/.test(value));
  return (usefulWords.length ? usefulWords : evidence).some((word) => words.has(word));
}

function indicatesUnsupportedEquipment(text, facts) {
  const key = wordKey(text, 1500);
  const evidence = wordKey(facts.map((fact) => fact.value).join(' '), 1500);
  return [
    /\bbluetooth\b/, /\bdireccion (?:electrica|asistida)\b/, /\bcamara(?: de retroceso)?\b/,
    /\bsensores(?: de estacionamiento)?\b/, /\babs\b/, /\bairbags?\b/,
    /\b(?:apple carplay|android auto)\b/, /\b(?:control crucero|cruise control)\b/,
  ].some((claim) => claim.test(key) && !claim.test(evidence));
}

function containsUnverifiedNumber(text, evidence) {
  const numbers = (value) => value.match(/(?<![\p{L}\p{N}])\d+(?:[.,]\d+)*/gu) || [];
  const known = new Set(numbers(evidence).map((value) => value.replace(',', '.')));
  return numbers(text).some((value) => !known.has(value.replace(',', '.')));
}

function validateEditorialContent(template, rendered, kind, current, fact) {
  const key = wordKey(rendered.text, 1500);
  if (FIELD_READOUT.test(key) || /\b(?:gancho|cta|voz en off|acotacion)\s*:/.test(key)
    || /https?:|www\.|(?:^|\s)[*-]\s/.test(template)
    || indicatesUnsupportedEquipment(rendered.text, current.facts)
    || containsUnverifiedNumber(template, [current.identityName, ...current.facts.map(({ value }) => value)].join(' '))) {
    throw new Error('La propuesta debe partir de un beneficio real, sin fichas de campos ni equipamiento sin respaldo.');
  }
  if (!includesVerifiedFact(rendered.text, fact)) throw new Error('La propuesta no usa el dato verificable elegido.');
  if (!mentionsIdentity(kind === 'copy' ? rendered.text.split(/(?<=[!?])\s+|(?<=\.)\s+(?=\p{L})/u).slice(0, 2).join(' ') : rendered.text, current)) {
    throw new Error('La propuesta no identifica la unidad.');
  }
  if ((key.match(DIRECT_CTA) || []).length !== 1) throw new Error('La propuesta debe cerrar con una sola acción.');
  if (kind === 'scripts') {
    const count = rendered.text.split(/\s+/).length;
    if (count < 26 || count > 54 || /#\p{L}/u.test(template)) throw new Error('El guion debe mantenerse breve y listo para decir a cámara.');
  } else {
    const lines = template.split('\n').map((line) => line.trim());
    const price = lines.indexOf(`Precio final: ${PRICE_TOKEN}`);
    const down = lines.indexOf(`Entrega mínima: ${DOWN_PAYMENT_TOKEN}`);
    if (price < 1 || down !== price + 1 || (template.match(/#[\p{L}\p{N}_]+/gu) || []).length > 5) {
      throw new Error('El copy debe mostrar precio final y entrega mínima en líneas separadas y tener hasta cinco hashtags.');
    }
  }
  if (!roleMentions(offerMentions(rendered.text), current.offer)) {
    throw new Error('La propuesta debe identificar por separado precio final y entrega mínima.');
  }
}

export function composeCommercialPieces(plan, output) {
  const { current, kind, entries } = plan;
  const accepted = {};
  const usedAngles = new Set();
  for (const { label, facts, comparison } of entries) {
    const piece = output?.[label];
    const fact = facts.find((candidate) => candidate.key === piece?.angle);
    if (!fact || usedAngles.has(fact.key)) {
      throw new Error('Las propuestas deben usar datos comprobados y enfoques distintos.');
    }
    const template = cleanProposal(piece?.template, kind === 'scripts' ? 540 : 1400);
    const proposal = { template, angle: fact.key, kind };
    const rendered = createCommercialDraft(proposal, current);
    validateEditorialContent(template, rendered, kind, current, fact);
    requireFreshProposal(rendered.text, comparison, Object.values(accepted).map((item) => item.template));
    usedAngles.add(fact.key);
    accepted[label] = proposal;
  }
  return accepted;
}

export function composeSoldCommercialProposal(vehicle, choice, output, context = {}) {
  const current = asCommercialVehicle(vehicle);
  const identity = soldIdentity(current, choice);
  if (current.status !== 'sold' || !identity || !current.identityName) {
    throw new Error('Confirmá la concordancia y la unidad vendida antes de generar.');
  }
  const text = cleanProposal(output?.copy?.text, 450);
  const issues = validateSoldCommercialCopy(text, { vehicle: current, choice, strict: true });
  if (issues.length) throw new Error(issues.join(' '));
  const comparison = Object.fromEntries(['current', 'previous'].map((name) => [name, commercialComparison(context[name])]));
  requireFreshProposal(text, comparison);
  return { copy: { kind: 'sold_copy', origin: 'editorial_sold', gender: identity.gender, text: `${text}\n\n${STOCK_URL}` } };
}
