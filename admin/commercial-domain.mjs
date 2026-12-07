const PRICE_TOKEN = '{{precio_final}}';
const DOWN_PAYMENT_TOKEN = '{{entrega_minima}}';
const STOCK_URL = 'https://rgcars.com.ar/index.html#explorar-stock';
const UNSUPPORTED_CLAIMS = /\b(?:rto|services?|garantias?|cuotas?|financiacion|mantenimiento|posventa|kilometraje)\b|\b\d+\s*km\b|\bkm\s*\d+/;
const TRANSFER_CLAIMS = /\b(?:transferencia|transferido|transferida)\b/;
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

function normalizeType(value) {
  const key = wordKey(value).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  if (['auto', 'automovil', 'coche', 'sedan', 'hatchback'].includes(key)) return 'auto';
  if (['moto', 'motocicleta', 'motorcycle'].includes(key)) return 'moto';
  if (['camioneta', 'pickup', 'pick up'].includes(key)) return 'camioneta';
  return null;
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
  const add = (key, angle, value, sentence) => {
    const exact = safeFact(typeof value === 'number' ? String(value) : value);
    if (exact && !facts.some((fact) => wordKey(fact.value) === wordKey(exact))) {
      facts.push({ key, angle, value: exact, sentence: sentence(exact).replace(/\.+$/, '') + '.' });
    }
  };
  add('motor', 'Motor', row.engine, (value) => `Tiene motor ${value}`);
  add('caja', 'Caja', row.transmission, (value) => `La transmisión es ${value}`);
  add('traccion', 'Tracción', row.drivetrain, (value) => `Tiene tracción ${value}`);
  const equipment = Array.isArray(row.featured_equipment) ? row.featured_equipment
    : String(row.featured_equipment ?? '').slice(0, 450).split(/[\r\n;,]+/);
  for (const [index, item] of equipment.slice(0, 5).entries()) {
    add(`equipamiento-${index + 1}`, 'Equipamiento', item, (value) => `Cuenta con ${value}`);
  }
  add('combustible', 'Combustible', row.fuel_type, (value) => `El tipo de combustible es ${value}`);
  add('color', 'Color', row.color, (value) => `El color es ${value}`);
  if (Number.isInteger(Number(row.doors)) && Number(row.doors) >= 2 && Number(row.doors) <= 6) {
    add('puertas', 'Puertas', row.doors, (value) => `Tiene ${value} puertas`);
  }
  if (/^(?:19|20)\d{2}$/.test(String(row.year ?? ''))) add('anio', 'Año', row.year, (value) => `Es modelo ${value}`);
  return facts;
}

export function commercialVehicle(row = {}, options = {}) {
  const modality = normalizeCommercialMode(options.modality ?? row.commercial_modality ?? row.modality);
  const brand = oneLine(row.brand, 55);
  const model = oneLine(row.model, 55);
  const version = oneLine(row.version ?? row.trim_level ?? row.trim, 65);
  const alreadyIncludesBrand = brand && wordKey(model).startsWith(`${wordKey(brand)} `);
  const modelName = alreadyIncludesBrand ? model : [brand, model].filter(Boolean).join(' ');
  const safeIdentity = (value) => value.replace(MONEY_PATTERN, '').replace(/https?:\/\/\S+/gi, '').replace(/\s*[-–·|]+\s*$/, '').trim();
  const identityName = safeIdentity(modelName || oneLine(row.title));
  const identityVersion = safeIdentity(version);
  const containsVersion = wordKey(identityName) === wordKey(identityVersion)
    || wordKey(identityName).endsWith(` ${wordKey(identityVersion)}`);
  return {
    id: row.id == null ? null : String(row.id),
    status: normalizeStatus(row.status),
    modality,
    type: normalizeType(row.category ?? row.vehicle_type ?? row.type),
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

export function soldIdentity(vehicle, choice) {
  const type = normalizeType(vehicle?.type ?? vehicle?.category ?? vehicle?.vehicle_type);
  const selection = wordKey(choice ?? vehicle?.gender);
  const manual = ['vendida', 'feminine', 'femenino'].includes(selection) ? 'feminine'
    : ['vendido', 'masculine', 'masculino'].includes(selection) ? 'masculine' : null;
  const gender = type === 'auto' ? 'masculine' : type ? 'feminine' : manual;
  if (!gender) return null;
  return gender === 'feminine'
    ? { gender, label: 'VENDIDA', noun: type || 'unidad', article: 'Esta' }
    : { gender, label: 'VENDIDO', noun: type || 'vehículo', article: 'Este' };
}

export function makeSoldCopy(vehicle, choice, stockUrl = STOCK_URL, version = 0) {
  const current = asCommercialVehicle(vehicle);
  const identity = soldIdentity(current, choice);
  if (!identity || !current.identityName) return '';
  const next = version % 2
    ? 'Encontrá tu próxima unidad entre las disponibles de RG Cars TDF:'
    : 'Mirá las unidades disponibles en RG Cars TDF:';
  return `${identity.article} ${identity.noun}, ${current.identityName}, ya está ${identity.label.toLowerCase()}.\n\n${next}\n${stockUrl}`;
}

export function validateSoldCommercialCopy(text) {
  const key = wordKey(String(text ?? '').replace(/\s+/g, ' ').slice(0, 500), 500);
  return [...String(text ?? '').matchAll(MONEY_PATTERN)].length || /\b(?:cuotas?|financiacion|transferencia|garantia|entrega minima|entregad[oa]|comprador|compradora)\b/.test(key)
    ? ['El texto de venta debe quedar sin importes, financiación ni afirmaciones sobre entrega o comprador.'] : [];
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

function identityKeyword(vehicle) {
  return (oneLine(vehicle.model || vehicle.identityName, 45).match(/[\p{L}\p{N}][\p{L}\p{N} -]*/u)?.[0] || 'INFO').trim().toUpperCase();
}

export function planCommercialContent(vehicle, { kind, variants, avoidAngle, previousAngle } = {}) {
  const current = asCommercialVehicle(vehicle);
  if (current.status !== 'available') throw new Error('La generación corresponde a una unidad disponible.');
  if (kind === 'copy' && !current.modality) throw new Error('Elegí la modalidad de la unidad antes de generar.');
  if (!current.offer.complete) throw new Error(current.offer.issues.join(' '));
  if (!current.identityName) throw new Error('Completá el nombre de la unidad.');
  if (kind !== 'scripts' && kind !== 'copy') throw new Error('Elegí guiones o copy.');

  const labels = kind === 'copy' ? ['copy'] : [...new Set(variants || ['A', 'B'])];
  if (!labels.length || labels.length > 2 || labels.some((label) => !['A', 'B', 'copy'].includes(label))) throw new Error('Elegí una versión válida.');
  if (kind === 'scripts' && labels.includes('copy')) throw new Error('Elegí la versión A o B.');
  if (kind === 'scripts' && current.facts.length < 2) throw new Error('Completá dos detalles verificables de la unidad para crear enfoques distintos.');
  let choices = current.facts.filter((fact) => fact.key !== avoidAngle);
  if (choices.length > labels.length && previousAngle) choices = [...choices.filter((fact) => fact.key !== previousAngle), ...choices.filter((fact) => fact.key === previousAngle)];
  if (choices.length < labels.length) throw new Error('Completá más detalles verificables para generar un enfoque distinto.');
  return { current, entries: labels.map((label, index) => ({ label, fact: choices[index], rephrase: choices[index].key === previousAngle })) };
}

const fallbackHooks = {
  motor: '¿Qué motor elegís para tu próximo vehículo?', caja: '¿Qué caja preferís para manejar todos los días?',
  traccion: '¿En qué te fijás cuando elegís la tracción?', combustible: '¿Qué combustible buscás para tu próxima unidad?',
  color: '¿Te gusta elegir el color de tu próxima unidad?', puertas: '¿Cuántas puertas querés en tu próximo vehículo?',
  anio: '¿El año te ayuda a decidir qué unidad ir a ver?',
};

const factSubjects = {
  Motor: 'el motor', Caja: 'la caja', Tracción: 'la tracción', Equipamiento: 'el equipamiento',
  Combustible: 'el combustible', Color: 'el color', Puertas: 'la cantidad de puertas', Año: 'el año',
};

function fallbackHook(fact, label, rephrase) {
  if (rephrase) return `¿Cuánto pesa ${factSubjects[fact.angle]} al elegir tu próxima unidad?`;
  return fallbackHooks[fact.key] || (label === 'B' ? '¿Qué equipamiento te interesa para el uso de todos los días?' : '¿Qué equipamiento buscás en tu próximo vehículo?');
}

function safeHook(value, fallback, fact) {
  const hook = oneLine(value, 105);
  const key = wordKey(hook);
  if (!/^¿[^¿?!.]+\?$/.test(hook) || /[$\d{}<>#]|https?:/i.test(hook)
    || UNSUPPORTED_CLAIMS.test(key) || TRANSFER_CLAIMS.test(key)
    || /\b(?:toyota|etios|ford|fiesta|fiat|palio)\b/.test(key)
    || /\b(?:consumo|rendimiento|econom|confiab|segurid|espacio|potencia|miedo|problema|falla|ahorr|durabi|manten|barat|sin riesgos?)\p{L}*/u.test(key)) return fallback;
  const evidence = wordKey(fact.value);
  for (const [cue, required] of [
    [/\bbluetooth\b/, /\bbluetooth\b/],
    [/\b(?:direccion electrica|direccion asistida)\b/, /\bdireccion\b/],
    [/\b(?:estacion|maniobr)\p{L}*/u, /\b(?:direccion|compact[oa]|sensores|camara)\b/],
    [/\b(?:baul|mercaderia|repart[io])\p{L}*/u, /\b(?:baul|capacidad de carga|espacio de carga)\b/],
  ]) {
    if (cue.test(key) && !required.test(evidence)) return fallback;
  }
  return hook;
}

export function composeCommercialPieces(plan, hooks = {}) {
  const { current, entries } = plan;
  const keyword = identityKeyword(current);
  const transfer = current.offer.transferIncluded ? ' Transferencia incluida.' : '';
  const feminine = current.type === 'moto' || current.type === 'camioneta';
  const seen = new Set();
  return Object.fromEntries(entries.map(({ label, fact, rephrase }) => {
    const fallback = fallbackHook(fact, label, rephrase);
    const candidate = safeHook(hooks[label]?.hook, fallback, fact);
    const hook = seen.has(wordKey(candidate)) ? fallback : candidate;
    seen.add(wordKey(hook));
    const name = current.identityName;
    const template = label === 'copy'
      ? `${hook} ${name}. ${fact.sentence}\n\nPrecio final: ${PRICE_TOKEN}\nEntrega mínima: ${DOWN_PAYMENT_TOKEN}${transfer}\n\nMandanos «${keyword}» por WhatsApp para conocer esta unidad.`
      : `${hook} Mirá ${feminine ? 'la' : 'el'} ${name}. ${fact.sentence} Vale ${PRICE_TOKEN}.${transfer} Entrega mínima de ${DOWN_PAYMENT_TOKEN}. Escribime «${keyword}» y coordinamos para ${feminine ? 'verla' : 'verlo'}.`;
    return [label, { template, angle: fact.key, kind: label === 'copy' ? 'copy' : 'scripts' }];
  }));
}

export function generateCommercialFallback(vehicle, options) {
  return composeCommercialPieces(planCommercialContent(vehicle, options));
}
