import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commercialOffer, commercialVehicle, composeCommercialPieces, composeSoldCommercialProposal,
  correctCommercialDraft, createCommercialDraft, makeSoldCopy, planCommercialContent,
  reconcileCommercialDraft, soldIdentity, validateSoldCommercialCopy,
} from '../admin/commercial-domain.mjs';
import { createCommercialContentHandler } from '../supabase/functions/vehicle-commercial-content/handler.mjs';

const id = '498166e7-ffd5-45ef-b6d0-349ed148f272';
const draftId = '7b78cd78-f358-4796-a96e-b27d9efecc9d';
const stock = {
  id, title: 'Toyota Etios XLS', brand: 'Toyota', model: 'Etios', status: 'available', category: 'auto',
  price: '16500000', minimum_down_payment: '4950000', currency: 'ARS', engine: null,
  transmission: 'Manual (6 velocidades)', fuel: 'Nafta', color: 'Gris Plata', featured_equipment: [],
  transfer_included: true, stock_source: 'own_stock', year: 2018, km: 0, images: ['https://images.example/fixture.jpg'],
};
const chery = {
  ...stock, title: 'Chery Tiggo 4 Pro', brand: 'Chery', model: 'Tiggo 4 Pro',
  year: 2025, transmission: 'Automática CVT', price: 23900000, minimum_down_payment: 7170000,
};
const available = (mode, override) => commercialVehicle({ ...stock, ...override }, { modality: mode });
const sampleA = {
  angle: 'caja',
  template: 'Si te gusta elegir cada cambio, en este Toyota Etios la caja manual tiene 6 velocidades. Vale {{precio_final}}. Entrega desde {{entrega_minima}}. Escribime «Etios» y coordinamos una prueba.',
};
const sampleB = {
  angle: 'anio',
  template: '¿Buscás una entrada clara para tu primer Toyota? Este Etios es de 2018. La entrega mínima es {{entrega_minima}} y el precio final es {{precio_final}}. Mandame «Etios» y vemos la unidad.',
};
const sampleCopy = {
  angle: 'caja',
  template: '¿Preferís manejar eligiendo cada marcha? Este Toyota Etios tiene caja manual de 6 velocidades.\n\nPrecio final: {{precio_final}}\nEntrega mínima: {{entrega_minima}}\n\nMandanos «Etios» por WhatsApp para coordinar una visita.',
};
const cheryCopy = {
  angle: 'caja',
  template: 'Si querés dejar los cambios manuales, este Chery Tiggo 4 Pro con automática CVT te permite manejar sin pasar marchas a mano.\n\nPrecio final: {{precio_final}}\nEntrega mínima: {{entrega_minima}}\n\nEscribinos «Tiggo» para coordinar una prueba.',
};
const soldRow = {
  id, status: 'sold', title: 'Toyota Hilux', brand: 'Toyota', model: 'Hilux', category: 'pick-up', images: [],
  price: 1000, finance_note: 'PRIVATE_FINANCE',
};
const firstSaleProposal = 'Se cerró la venta de la Toyota Hilux: esta camioneta ya está vendida. Para elegir otra unidad, consultá el stock disponible de RG Cars.';
const secondSaleProposal = 'Esta camioneta, la Toyota Hilux, quedó vendida. Si estás buscando tu próximo vehículo, encontrá las alternativas disponibles en nuestro stock.';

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
  assert.equal(historical.modality, null);
  assert.equal(historical.offer.transferIncluded, false);
  assert.equal(historical.km, 0);
  assert.equal(historical.identityName, 'Toyota Etios');
});

test('full scripts on a sparse catalogue preserve distinct angles, exact amounts and editorial wording', () => {
  const vehicle = available('own');
  const plan = planCommercialContent(vehicle, { kind: 'scripts' });
  const pieces = composeCommercialPieces(plan, { A: sampleA, B: sampleB });
  assert.notEqual(pieces.A.angle, pieces.B.angle);
  const script = createCommercialDraft(pieces.A, vehicle).text;
  assert.equal(script, sampleA.template.replace('{{precio_final}}', '$ 16.500.000').replace('{{entrega_minima}}', '$ 4.950.000'));
  assert.doesNotMatch(script, /Bluetooth|1\.5|\{\{|km|service|garantía|cuotas|RTO|Fran/i);
  assert.throws(() => composeCommercialPieces(plan, { A: sampleA }), /enfoques distintos/);
  assert.throws(() => composeCommercialPieces(plan, { A: sampleA, B: { ...sampleB, angle: 'caja' } }), /enfoques distintos/);
  assert.throws(() => composeCommercialPieces(plan, { A: { ...sampleA, template: sampleA.template.replace('6 velocidades', '6 velocidades y 120 caballos') }, B: sampleB }), /respaldo/);
  assert.throws(() => composeCommercialPieces(plan, { A: { ...sampleA, template: sampleA.template.replace('6 velocidades', '6 velocidades, Bluetooth y 5 airbags') }, B: sampleB }), /respaldo/);
  const generic = '¿Qué combustible buscás para tu próxima unidad? Mirá el Toyota Etios. El tipo de combustible es Nafta. Vale {{precio_final}}. Entrega mínima {{entrega_minima}}. Escribime «Etios» para una cita.';
  assert.throws(() => composeCommercialPieces(plan, { A: { angle: 'combustible', template: generic }, B: sampleB }), /beneficio real/);
  const sparse = available(undefined, { transmission: null, color: null, featured_equipment: [], year: null });
  assert.throws(() => planCommercialContent(sparse, { kind: 'scripts' }), /dos detalles verificables/);
});

test('copy uses separate exact amounts and does not infer or leak extra consignment terms', () => {
  const vehicle = available('consignment', chery);
  const plan = planCommercialContent(vehicle, { kind: 'copy' });
  const { text } = createCommercialDraft(composeCommercialPieces(plan, { copy: cheryCopy }).copy, vehicle);
  assert.match(text, /Chery Tiggo 4 Pro con automática CVT/);
  assert.match(text, /\nPrecio final: \$ 23\.900\.000\nEntrega mínima: \$ 7\.170\.000\n\nEscribinos/);
  assert.doesNotMatch(text, /transferencia|RTO|service|garantía|cuotas/i);
  assert.throws(() => planCommercialContent(available(undefined), { kind: 'copy' }), /modalidad/);
  assert.throws(() => composeCommercialPieces(plan, { copy: { ...cheryCopy, template: cheryCopy.template.replace('Escribinos', 'Transferencia incluida. Escribinos') } }), /condiciones/);
  assert.throws(() => composeCommercialPieces(plan, { copy: { ...cheryCopy, template: cheryCopy.template.replace('\nEntrega mínima:', ' Entrega mínima:') } }), /líneas separadas/);
  assert.throws(() => composeCommercialPieces(plan, { copy: { ...cheryCopy, template: cheryCopy.template.replace('{{precio_final}}', '$ 3.900') } }), /campos de oferta/);
});

test('offer updates preserve edited prose and highlight editable conflicts even when amounts originally match', () => {
  const before = available('own', { price: '1000', minimum_down_payment: '1000' });
  const piece = composeCommercialPieces(planCommercialContent(before, { kind: 'copy' }), { copy: sampleCopy }).copy;
  const draft = createCommercialDraft(piece, before);
  draft.text = draft.text.replace('¿Preferís manejar eligiendo cada marcha?', '¿Ya elegiste tu próximo auto?').replace(/Mandanos.*$/, 'Escribime «Etios» para coordinar una visita.');
  const now = available('consignment', { price: '1150.50', minimum_down_payment: '0', currency: 'USD' });
  const updated = reconcileCommercialDraft(draft, now);
  assert.equal(updated.conflict, null);
  assert.deepEqual(updated.issues, []);
  assert.match(updated.text, /^¿Ya elegiste tu próximo auto\?/);
  assert.match(updated.text, /Precio final: US\$ 1\.150,50\nEntrega mínima: US\$ 0/);
  assert.match(updated.text, /Escribime «Etios» para coordinar una visita\.$/);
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

test('sold automatic copy stays deterministic while editorial alternatives use the immutable identity', () => {
  for (const [category, title, label, noun] of [
    ['auto', 'Ford Fiesta', 'VENDIDO', 'Este auto'],
    ['motocicleta', 'Honda Wave', 'VENDIDA', 'Esta moto'],
    ['pick-up', 'Toyota Hilux', 'VENDIDA', 'Esta camioneta'],
  ]) {
    const vehicle = commercialVehicle({ ...stock, category, brand: null, model: null, version: null, title, status: 'sold', price: null, minimum_down_payment: null });
    assert.equal(soldIdentity(vehicle, 'VENDIDO').label, label);
    const copy = makeSoldCopy(vehicle, 'VENDIDO');
    assert.equal(makeSoldCopy(vehicle, 'VENDIDO', undefined, 1), copy);
    assert.match(copy, new RegExp(`^${noun}, ${title}, ya está ${label.toLowerCase()}`));
    assert.match(copy, /https:\/\/rgcars\.com\.ar\/index\.html#explorar-stock$/);
    assert.doesNotMatch(copy, /\$|cuotas|entrega|comprador/i);
  }
  const unknown = commercialVehicle({ ...stock, category: 'otro', status: 'sold' });
  assert.equal(soldIdentity(unknown), null);
  assert.equal(makeSoldCopy(unknown), '');
  assert.match(makeSoldCopy(unknown, 'VENDIDA'), /^Esta unidad, Toyota Etios, ya está vendida\./);
  assert.ok(validateSoldCommercialCopy('Ya está vendido. Precio final $ 12.').length);
  const first = composeSoldCommercialProposal(soldRow, null, { copy: { text: firstSaleProposal } });
  assert.equal(first.copy.kind, 'sold_copy');
  assert.match(first.copy.text, /Toyota Hilux.+vendida/);
  const second = composeSoldCommercialProposal(soldRow, null, { copy: { text: secondSaleProposal } }, { previous: first.copy });
  assert.notEqual(first.copy.text, second.copy.text);
  assert.throws(() => composeSoldCommercialProposal(soldRow, null, { copy: { text: firstSaleProposal } }, { current: first.copy }), /repite/);
  assert.throws(() => composeSoldCommercialProposal(soldRow, null, { copy: { text: firstSaleProposal.replace('vendida', 'vendido') } }), /concordancia/);
});

function edgeTest({ mode = 'own', allowed = true, provider = true, vehicle = stock, sold, outputs = [{ A: sampleA, B: sampleB, copy: sampleCopy }], model } = {}) {
  const requests = [];
  const logs = [];
  const env = { SUPABASE_URL: 'https://database.example', SUPABASE_ANON_KEY: 'fixture-anon' };
  if (provider) env.OPENAI_API_KEY = 'fixture-provider';
  if (model) env.OPENAI_MODEL = model;
  let sent = 0;
  const providerCalls = () => requests.filter(({ url }) => url === 'https://api.openai.com/v1/chat/completions');
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'fixture-user' });
    if (url.endsWith('/rpc/rg_commercial_read')) return allowed
      ? Response.json({
        id: draftId, vehicle_id: id, kind: sold ? 'sold' : 'available', revision: 4, data: { mode },
        sale_snapshot: sold || null,
      })
      : Response.json({}, { status: 403 });
    if (url.includes('/rest/v1/vehicles?')) return Response.json([vehicle]);
    if (url === 'https://api.openai.com/v1/chat/completions') {
      const output = outputs[Math.min(sent++, outputs.length - 1)];
      if (output instanceof Response) return output;
      if (typeof output === 'function') return output();
      return Response.json({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ message: { content: JSON.stringify(output) } }] });
    }
    throw new Error(`Unexpected fixture URL ${url}`);
  };
  const handler = createCommercialContentHandler({ settings: (key) => env[key], fetcher, logger: { info: (event) => logs.push(event) } });
  const invoke = (body, credentials = 'Bearer fixture-session') => handler(new Request('http://fixture/vehicle-commercial-content', {
    method: 'POST', headers: { Authorization: credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { invoke, providerCalls, requests, logs };
}

test('edge asks OpenAI for full text with current, previous and other context, without catalog private data or amounts', async () => {
  const { invoke, requests, providerCalls, logs } = edgeTest({
    vehicle: { ...stock, plate: 'PRIVATE_PLATE', finance_note: 'PRIVATE_FINANCE', description: 'PRIVATE_DESCRIPTION' },
  });
  const response = await invoke({
    vehicle_id: id,
    kind: 'scripts',
    variants: ['A'],
    context: {
      A: {
        current: { text: 'Mi anterior versión. Sale $ 16.500.000. Correo persona@example.com', angle: 'anio' },
        previous: { text: 'La propuesta de recién. Entrega mínima US$ 4.950.000. https://example.com', angle: 'color' },
        other: { text: 'El otro guion usa combustible.', angle: 'combustible' },
      },
    },
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.source, 'ai');
  assert.equal(result.provider, 'OpenAI');
  assert.equal(result.model, 'gpt-4.1-mini-2025-04-14');
  assert.equal(result.model_source, 'provider');
  assert.deepEqual(logs, [{
    event: 'rg_commercial_generated', kind: 'scripts', model: result.model,
    model_source: 'provider', request_id: result.request_id,
  }]);
  assert.equal(result.revision, 4);
  assert.equal(result.draft_id, draftId);
  assert.deepEqual(Object.keys(result.pieces), ['A']);
  assert.equal(result.pieces.A.template, sampleA.template);
  assert.deepEqual(requests.slice(0, 2).map(({ url }) => new URL(url).pathname), ['/auth/v1/user', '/rest/v1/rpc/rg_commercial_read']);
  const call = providerCalls()[0];
  assert.equal(call.options.headers.Authorization, 'Bearer fixture-provider');
  const prompt = JSON.parse(call.options.body).messages;
  assert.match(prompt[0].content, /pieza completa/);
  assert.match(prompt[0].content, /Toyota Etios XLS, A/);
  assert.match(prompt[0].content, /Toyota Etios XLS, B/);
  const task = JSON.parse(prompt[1].content);
  assert.deepEqual(task.tarjetas[0].comparar, {
    current: { text: 'Mi anterior versión. Sale [importe]. Correo [correo]', angle: 'anio' },
    previous: { text: 'La propuesta de recién. Entrega mínima [importe]. [enlace]', angle: 'color' },
    other: { text: 'El otro guion usa combustible.', angle: 'combustible' },
  });
  assert.ok(!task.tarjetas[0].datos_verificados.some(({ clave }) => clave === 'combustible'));
  assert.doesNotMatch(prompt[1].content, /PRIVATE_|4\.950\.000|16\.500\.000|images\.example|fixture-session|498166e7/);
});

test('explicit pre-save mode selects the correct editorial rules in both directions', async () => {
  const { invoke, providerCalls } = edgeTest({ mode: 'own', vehicle: chery, outputs: [{ copy: cheryCopy }] });
  for (const mode of ['own', 'consignment', 'own']) {
    const response = await invoke({ vehicle_id: id, kind: 'copy', mode });
    assert.equal(response.status, 200, JSON.stringify(await response.json()));
  }
  assert.deepEqual(providerCalls().map(({ options }) => {
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
    return [payload.modalidad, payload.transferencia_confirmada];
  }), [['own', true], ['consignment', false], ['own', true]]);
  const unresolved = edgeTest({ mode: null });
  assert.equal((await unresolved.invoke({ vehicle_id: id, kind: 'copy' })).status, 422);
  assert.equal(unresolved.providerCalls().length, 0);
});

test('repeated proposals are re-requested, and an unusable provider result never becomes a generic draft', async () => {
  const previousText = createCommercialDraft({ ...sampleA, kind: 'scripts' }, available('own')).text;
  const alternative = {
    angle: 'anio',
    template: 'Este Etios 2018 puede ser un punto de partida para ordenar tu compra. Tenés una entrega desde {{entrega_minima}} y el precio final es {{precio_final}}. Vení a conocerlo y fijate si es tu próximo Toyota.',
  };
  const { invoke, providerCalls } = edgeTest({ outputs: [{ A: sampleA }, { A: alternative }] });
  const response = await invoke({
    vehicle_id: id, kind: 'scripts', variants: ['A'], context: { A: { previous: { text: previousText, angle: 'caja' } } },
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(data.pieces.A.template, alternative.template);
  assert.equal(providerCalls().length, 2);
  assert.match(JSON.parse(providerCalls()[1].options.body).messages[1].content, /repite demasiado/);

  const invalid = edgeTest({ outputs: [{ A: { hook: '¿Qué combustible buscás?' } }] });
  const failed = await invalid.invoke({ vehicle_id: id, kind: 'scripts', variants: ['A'] });
  assert.equal(failed.status, 502);
  const error = await failed.json();
  assert.equal(error.code, 'provider_editorial_rejected');
  assert.equal(error.retryable, true);
  assert.ok(!Object.hasOwn(error, 'pieces'));
  assert.deepEqual(invalid.logs, [{
    event: 'rg_commercial_generation_failed', code: error.code, request_id: error.request_id,
  }]);
  assert.equal(invalid.providerCalls().length, 2);
});

test('provider failures and missing configuration are actionable and never expose provider credentials or substitute prose', async () => {
  const forbidden = edgeTest({ allowed: false });
  assert.equal((await forbidden.invoke({ vehicle_id: id, kind: 'scripts' }, '')).status, 401);
  assert.equal(forbidden.requests.length, 0);
  assert.equal((await forbidden.invoke({ vehicle_id: id, kind: 'scripts' })).status, 403);
  assert.equal(forbidden.providerCalls().length, 0);

  const noProvider = edgeTest({ provider: false });
  const missing = await noProvider.invoke({ vehicle_id: id, kind: 'scripts' });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /OPENAI_API_KEY.*vehicle-commercial-content/);
  assert.equal(noProvider.providerCalls().length, 0);

  const wrongCredentials = edgeTest({ outputs: [Response.json({ error: { message: 'PRIVATE_ACCESS_TOKEN' } }, { status: 401 })] });
  const denied = await wrongCredentials.invoke({ vehicle_id: id, kind: 'scripts' });
  assert.equal(denied.status, 503);
  assert.doesNotMatch(await denied.text(), /PRIVATE_ACCESS_TOKEN/);
  const wrongModel = edgeTest({ outputs: [Response.json({ error: { code: 'model_not_found', message: 'PRIVATE_SERVER_LOG' } }, { status: 404 })] });
  const invalidModel = await wrongModel.invoke({ vehicle_id: id, kind: 'scripts' });
  assert.equal(invalidModel.status, 503);
  assert.match((await invalidModel.json()).error, /OPENAI_MODEL/);
  const outage = edgeTest({ outputs: [() => { throw new Error('PRIVATE_NETWORK_LOG'); }] });
  const unavailable = await outage.invoke({ vehicle_id: id, kind: 'scripts' });
  assert.equal(unavailable.status, 502);
  assert.equal((await unavailable.json()).code, 'provider_unavailable');
});

test('sold regeneration uses the sold operation snapshot and the same retryable Edge contract', async () => {
  const { invoke, providerCalls, requests } = edgeTest({
    sold: soldRow, outputs: [{ copy: { text: firstSaleProposal } }, { copy: { text: secondSaleProposal } }],
  });
  const firstResponse = await invoke({ vehicle_id: id, kind: 'sold_copy' });
  const first = await firstResponse.json();
  assert.equal(firstResponse.status, 200, JSON.stringify(first));
  assert.equal(first.pieces.copy.kind, 'sold_copy');
  assert.equal(first.draft_id, draftId);
  const nextResponse = await invoke({
    vehicle_id: id, kind: 'sold_copy', context: { copy: { previous: { text: first.pieces.copy.text } } },
  });
  const next = await nextResponse.json();
  assert.equal(nextResponse.status, 200, JSON.stringify(next));
  assert.notEqual(first.pieces.copy.text, next.pieces.copy.text);
  assert.match(next.pieces.copy.text, /https:\/\/rgcars\.com\.ar\/index\.html#explorar-stock$/);
  assert.ok(!requests.some(({ url }) => url.includes('/rest/v1/vehicles?')));
  const prompt = JSON.parse(providerCalls()[1].options.body).messages[1].content;
  assert.match(prompt, /se cerró la venta/i);
  assert.doesNotMatch(prompt, /PRIVATE_FINANCE|rgcars\.com\.ar|1000/);
  const changed = await invoke({ vehicle_id: id, kind: 'copy' });
  assert.equal(changed.status, 409);
});
