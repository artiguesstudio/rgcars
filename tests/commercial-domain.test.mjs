import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commercialOffer, commercialVehicle, composeCommercialPieces, correctCommercialDraft,
  createCommercialDraft, generateCommercialFallback, makeSoldCopy, planCommercialContent,
  reconcileCommercialDraft, soldIdentity, validateSoldCommercialCopy,
} from '../admin/commercial-domain.mjs';
import { createCommercialContentHandler } from '../supabase/functions/vehicle-commercial-content/handler.mjs';

const id = '498166e7-ffd5-45ef-b6d0-349ed148f272';
const stock = {
  id, title: 'Ford Fiesta S', brand: 'Ford', model: 'Fiesta', version: 'S', status: 'available', category: 'auto',
  price: '12901234.05', minimum_down_payment: '3870000', currency: 'ARS', engine: '1.6 de 120 CV',
  transmission: 'manual de 5 marchas', featured_equipment: ['Bluetooth', 'Garantía de por vida', 'Service al día'],
  transfer_included: true, stock_source: 'own_stock', year: 2020, km: 0, images: ['https://images.example/fixture.jpg'],
};
const available = (mode, override) => commercialVehicle({ ...stock, ...override }, { modality: mode });

test('exact offers distinguish loaded zero from absence and preserve decimal/currency labels', () => {
  const offer = commercialOffer({ price: '12345678901234567890.25', minimum_down_payment: 0, currency: 'USD' });
  assert.equal(offer.complete, true);
  assert.equal(offer.priceText, 'US$ 12.345.678.901.234.567.890,25');
  assert.equal(offer.downPaymentText, 'US$ 0');
  assert.equal(offer.downPayment, 0);
  assert.deepEqual(commercialOffer({ price: '', minimum_down_payment: null }).issues, [
    'Completá el precio final de la ficha.', 'Completá la entrega mínima de la ficha.',
  ]);
  const historical = available(undefined);
  assert.equal(historical.modality, null, 'Never assume modality from the database stock_source default');
  assert.equal(historical.offer.transferIncluded, false);
  assert.equal(historical.km, 0);
  assert.equal(historical.identityName, 'Ford Fiesta S');
});

test('scripts share one offer while using different verified angles, and one-card generation avoids the other', () => {
  const vehicle = available('own');
  const scripts = generateCommercialFallback(vehicle, { kind: 'scripts' });
  assert.deepEqual(Object.keys(scripts), ['A', 'B']);
  assert.notEqual(scripts.A.angle, scripts.B.angle);
  const rendered = Object.fromEntries(Object.entries(scripts).map(([key, piece]) => [key, createCommercialDraft(piece, vehicle)]));
  for (const { text } of Object.values(rendered)) {
    assert.match(text, /\$ 12\.901\.234,05\. Transferencia incluida\. Entrega mínima de \$ 3\.870\.000/);
    assert.match(text, /Ford Fiesta S/);
    assert.doesNotMatch(text, /\{\{|km|service|garantía|cuotas|RTO|Fran/i);
    assert.ok(text.split(/\s+/).length >= 30 && text.split(/\s+/).length <= 45, text);
  }
  assert.match(rendered.A.text, /motor 1\.6 de 120 CV/);
  assert.match(rendered.B.text, /transmisión es manual de 5 marchas/);
  const newA = generateCommercialFallback(vehicle, { kind: 'scripts', variants: ['A'], avoidAngle: scripts.B.angle, previousAngle: scripts.A.angle });
  assert.deepEqual(Object.keys(newA), ['A']);
  assert.notEqual(newA.A.angle, scripts.B.angle);
  assert.notEqual(newA.A.template, scripts.A.template);
  const noMode = available(undefined);
  assert.ok(createCommercialDraft(generateCommercialFallback(noMode, { kind: 'scripts' }).A, noMode).text);
  assert.throws(() => generateCommercialFallback(noMode, { kind: 'copy' }), /modalidad/);
  const sparseVehicle = available('own', { transmission: null, featured_equipment: [], year: null });
  assert.throws(() => generateCommercialFallback(sparseVehicle, { kind: 'scripts' }), /dos detalles verificables/);
});

test('copy inserts two formatted lines; consignment excludes extra terms regardless of database flags', () => {
  const vehicle = available('consignment');
  const piece = generateCommercialFallback(vehicle, { kind: 'copy' }).copy;
  const { text } = createCommercialDraft(piece, vehicle);
  assert.match(text, /\nPrecio final: \$ 12\.901\.234,05\nEntrega mínima: \$ 3\.870\.000\n\nMandanos «FIESTA» por WhatsApp/);
  assert.doesNotMatch(text, /transferencia|RTO|service|garantía|cuotas/i);
  const plan = planCommercialContent(vehicle, { kind: 'copy' });
  assert.deepEqual(composeCommercialPieces(plan, { copy: { hook: '¿Sale $10 con cuotas?' } }), { copy: piece });
  assert.deepEqual(composeCommercialPieces(plan, { copy: { hook: '¿Conectás tu celular por Bluetooth en el Etios?' } }), { copy: piece });
  assert.deepEqual(composeCommercialPieces(plan, { copy: { hook: '¿Buscás una dirección eléctrica para estacionar?' } }), { copy: piece });
  assert.throws(() => createCommercialDraft({ ...piece, template: piece.template.replace('{{precio_final}}', '$ 3.900') }, vehicle), /campos de oferta/);
});

test('offer updates preserve edited prose, distinguish equal amounts by role, and surface manual conflicts', () => {
  const before = available('own', { price: '1000', minimum_down_payment: '1000' });
  const piece = generateCommercialFallback(before, { kind: 'copy' }).copy;
  const draft = createCommercialDraft(piece, before);
  draft.text = draft.text.replace(/^.*?\? /, '¿Ya elegiste tu próximo auto? ').replace(/Mandanos.*$/, 'Escribime «Fiesta» para coordinar una visita.');
  const now = available('consignment', { price: '1150.50', minimum_down_payment: '0', currency: 'USD' });
  const updated = reconcileCommercialDraft(draft, now);
  assert.equal(updated.conflict, null);
  assert.deepEqual(updated.issues, []);
  assert.match(updated.text, /^¿Ya elegiste tu próximo auto\?/);
  assert.match(updated.text, /Precio final: US\$ 1\.150,50\nEntrega mínima: US\$ 0/);
  assert.match(updated.text, /Escribime «Fiesta» para coordinar una visita\.$/);
  assert.doesNotMatch(updated.text, /Transferencia|\$ 1\.000/);

  const modified = { ...draft, text: draft.text.replace('Entrega mínima: $ 1.000', 'Entrega mínima: $ 8') };
  const conflict = reconcileCommercialDraft(modified, now);
  assert.equal(conflict.conflict.canCorrect, true);
  assert.deepEqual(conflict.conflict.current, { price: 'US$ 1.150,50', downPayment: 'US$ 0' });
  assert.equal(correctCommercialDraft(modified, now).text, updated.text);
  const extra = { ...draft, text: `${draft.text}\nOtro importe $ 123.` };
  assert.equal(correctCommercialDraft(extra, now).conflict.canCorrect, false);
  assert.ok(reconcileCommercialDraft(draft, available('own', { price: null })).issues.length);
});

test('sold copy requires identity, follows catalogue concordance, and omits all availability terms', () => {
  for (const [category, title, label, noun] of [
    ['auto', 'Ford Fiesta', 'VENDIDO', 'Este auto'],
    ['motocicleta', 'Honda Wave', 'VENDIDA', 'Esta moto'],
    ['pick-up', 'Toyota Hilux', 'VENDIDA', 'Esta camioneta'],
  ]) {
    const vehicle = commercialVehicle({ ...stock, category, brand: null, model: null, version: null, title, status: 'sold', price: null, minimum_down_payment: null });
    assert.equal(soldIdentity(vehicle, 'VENDIDO').label, label);
    const copy = makeSoldCopy(vehicle, 'VENDIDO');
    assert.match(copy, new RegExp(`^${noun}, ${title}, ya está ${label.toLowerCase()}`));
    assert.match(copy, /https:\/\/rgcars\.com\.ar\/index\.html#explorar-stock$/);
    assert.doesNotMatch(copy, /\$|cuotas|entrega|comprador/i);
  }
  const unknown = commercialVehicle({ ...stock, category: 'otro', status: 'sold' });
  assert.equal(soldIdentity(unknown), null);
  assert.equal(makeSoldCopy(unknown), '');
  assert.match(makeSoldCopy(unknown, 'VENDIDA'), /^Esta unidad, Ford Fiesta S, ya está vendida\./);
  assert.ok(validateSoldCommercialCopy('Ya está vendido. Precio final $ 12.').length);
});

function edgeTest({ mode = 'own', allowed = true, provider = true, vehicle = stock } = {}) {
  const requests = [];
  const env = { SUPABASE_URL: 'https://database.example', SUPABASE_ANON_KEY: 'fixture-anon' };
  if (provider) env.OPENAI_API_KEY = 'fixture-provider';
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'fixture-user' });
    if (url.endsWith('/rpc/rg_commercial_read')) return allowed
      ? Response.json({ kind: 'available', revision: 4, data: { mode } }) : Response.json({}, { status: 403 });
    if (url.includes('/rest/v1/vehicles?')) return Response.json([vehicle]);
    if (url === 'https://api.openai.com/v1/chat/completions') {
      return Response.json({ choices: [{ message: { content: '{"A":{"hook":"¿Qué motor querés conocer en persona?"}}' } }] });
    }
    throw new Error(`Unexpected local fixture URL ${url}`);
  };
  const handler = createCommercialContentHandler({ settings: (key) => env[key], fetcher });
  const invoke = (body, credentials = 'Bearer fixture-session') => handler(new Request('http://fixture/vehicle-commercial-content', {
    method: 'POST', headers: { Authorization: credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { invoke, requests };
}

test('edge checks catalog authorization, minimizes provider data, and injects no offered prices into AI', async () => {
  const { invoke, requests } = edgeTest({ vehicle: { ...stock, plate: 'PRIVATE_PLATE', finance_note: 'PRIVATE_FINANCE', description: 'PRIVATE_DESCRIPTION' } });
  const response = await invoke({ vehicle_id: id, kind: 'scripts', variants: ['A'], avoid_angle: 'caja' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.source, 'ai');
  assert.equal(result.revision, 4);
  assert.deepEqual(Object.keys(result.pieces), ['A']);
  assert.match(result.pieces.A.template, /^¿Qué motor querés conocer en persona\?/);
  assert.match(result.pieces.A.template, /\{\{precio_final\}\}.*\{\{entrega_minima\}\}/);
  assert.deepEqual(requests.slice(0, 2).map(({ url }) => new URL(url).pathname), ['/auth/v1/user', '/rest/v1/rpc/rg_commercial_read']);
  const call = requests.at(-1);
  assert.equal(call.options.headers.Authorization, 'Bearer fixture-provider');
  const prompt = JSON.parse(call.options.body).messages;
  assert.deepEqual(Object.keys(JSON.parse(prompt[1].content)), ['pieza', 'unidad', 'enfoques']);
  assert.doesNotMatch(prompt[1].content, /PRIVATE_|3870000|12901234|images\.example|fixture-session|498166e7/);
  for (const reference of ['Toyota Etios XLS, A', 'Toyota Etios XLS, B', 'Ford Fiesta S, A', 'Ford Fiesta S, B', 'Fiat Palio Fire, A', 'Fiat Palio Fire, B']) {
    assert.ok(prompt[0].content.includes(reference), reference);
  }
});

test('edge denies anonymous and unauthorized requests, blocks unclassified copy, and has deterministic no-provider fallbacks', async () => {
  const noAccess = edgeTest({ allowed: false });
  assert.equal((await noAccess.invoke({ vehicle_id: id, kind: 'scripts' }, '')).status, 401);
  assert.equal(noAccess.requests.length, 0);
  assert.equal((await noAccess.invoke({ vehicle_id: id, kind: 'scripts' })).status, 403);
  assert.equal(noAccess.requests.length, 2);

  const noMode = edgeTest({ mode: null, provider: false });
  assert.equal((await noMode.invoke({ vehicle_id: id, kind: 'copy' })).status, 422);
  const response = await noMode.invoke({ vehicle_id: id, kind: 'scripts' });
  assert.equal(response.status, 200);
  const fallback = await response.json();
  assert.equal(fallback.source, 'fallback');
  assert.match(fallback.notice, /basada en la ficha/);
  assert.deepEqual(Object.keys(fallback.pieces), ['A', 'B']);
  assert.doesNotMatch(JSON.stringify(fallback.pieces), /transferencia incluida/i);
});
