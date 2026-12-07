import {
  commercialVehicle,
  correctCommercialDraft,
  createCommercialDraft,
  makeSoldCopy,
  reconcileCommercialDraft,
  soldIdentity,
  validateSoldCommercialCopy,
} from './commercial-domain.mjs?v=20261207-contenido';
import { commercialPhotoUrl, renderCommercialPiece } from './commercial-render.mjs?v=20261207-contenido';

const formats = [
  { id: 'feed', name: 'Feed', size: '1080 × 1350' },
  { id: 'story', name: 'Historias', size: '1080 × 1920' },
];
const defaultCrop = { x: 0, y: 0, zoom: 1 };
const eligible = vehicle => ['available', 'sold'].includes(vehicle?.status);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const slug = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'vehiculo';
const button = (label, action, value = '', emphasis = 'ghost') =>
  '<button class="btn btn-' + emphasis + '" type="button" data-cc-command="' + action
  + '" data-value="' + escape(value) + '">' + label + '</button>';

function photoSource(value, config) {
  try {
    return commercialPhotoUrl(value, { supabase: config.SUPABASE_URL });
  } catch {
    return '';
  }
}

function saleUrl(config) {
  const origin = String(config.SITE_URL || 'https://rgcars.com.ar').replace(/\/+$/, '');
  return origin + '/#explorar-stock';
}

function displayedDraft(session, key) {
  const draft = session.draft.data[key];
  if (!draft?.text) return null;
  if (session.draft.kind === 'sold') return draft;
  const current = reconcileCommercialDraft(draft, session.vehicle);
  return { ...draft, ...current, text: current.text ?? draft.text };
}

function offerKey(offer) {
  return JSON.stringify([offer?.currency, offer?.priceKey, offer?.downPaymentKey, offer?.transferIncluded]);
}

function validateText(session, text, key) {
  if (!String(text).trim()) throw new Error('Escribí el texto antes de guardarlo o copiarlo.');
  if (session.draft.kind === 'sold') {
    const issues = validateSoldCommercialCopy(text);
    if (issues.length) throw new Error(issues.join(' '));
    const sale = soldIdentity(session.vehicle, session.draft.data.gender);
    if (!sale || new RegExp('\\b' + (sale.label === 'VENDIDA' ? 'vendido' : 'vendida') + '\\b', 'i').test(text)) {
      throw new Error('Revisá que la concordancia del copy coincida con la pieza.');
    }
    return;
  }
  const offer = session.vehicle.offer;
  const checked = reconcileCommercialDraft({ text, offer, kind: key === 'copy' ? 'copy' : 'scripts' }, session.vehicle);
  if (checked.issues.length) throw new Error(checked.issues.join(' '));
  if (checked.conflict) throw new Error(checked.conflict.message);
}

async function writeClipboard(text, dialog) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const buffer = document.createElement('textarea');
    buffer.value = text;
    buffer.readOnly = true;
    dialog.append(buffer);
    buffer.select();
    const copied = document.execCommand('copy');
    buffer.remove();
    if (!copied) throw new Error('Este navegador bloquea el portapapeles. Seleccioná y copiá el texto de la tarjeta.');
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function createCommercialContent({ db, getVehicle, config, dialog, formEntry }) {
  const body = dialog.querySelector('[data-cc-body]');
  const subtitle = dialog.querySelector('[data-cc-subtitle]');
  const notice = dialog.querySelector('[data-cc-notice]');
  const title = dialog.querySelector('#ccDialogTitle');
  const modeInput = formEntry.querySelector('select');
  const formNotice = formEntry.querySelector('[data-cc-form-notice]');
  const pendingSales = new Map();
  let formVehicle = null;
  let active = null;

  function say(target, text = '', error = false) {
    target.textContent = text;
    target.dataset.error = String(error);
  }

  const errorMessage = error => error?.message || 'No se pudo completar la operación.';
  const current = session => active === session && dialog.open;

  async function rpc(name, params) {
    const { data, error } = await db.rpc(name, params);
    if (error) {
      if (error.code === 'PGRST202') throw new Error('El almacenamiento de contenido comercial todavía no está habilitado.');
      throw error;
    }
    return data;
  }

  const loadDraft = (id, create = false) => rpc(create ? 'rg_commercial_open' : 'rg_commercial_read', { p_vehicle_id: id });
  function saveDraft(draft, patch) {
    return rpc('rg_commercial_save', {
      p_draft_id: draft.id,
      p_revision: draft.revision,
      p_data: { ...draft.data, ...patch },
    });
  }

  function normalizeVehicle(row, draft) {
    return commercialVehicle(draft.kind === 'sold' ? (draft.sale_snapshot || row) : row, { modality: draft.data.mode });
  }

  async function refreshForm(vehicle) {
    formVehicle = eligible(vehicle) ? { id: vehicle.id, status: vehicle.status } : null;
    const expected = formVehicle;
    formEntry.hidden = !expected;
    say(formNotice);
    if (!expected) return;
    formEntry.querySelector('[data-cc-mode-field]').hidden = vehicle.status !== 'available';
    formEntry.querySelectorAll('[data-cc-entry]').forEach(control => {
      control.hidden = (control.dataset.ccEntry === 'sold') !== (vehicle.status === 'sold');
    });
    if (vehicle.status === 'sold') return;
    modeInput.value = '';
    modeInput.disabled = true;
    try {
      const draft = await loadDraft(vehicle.id);
      if (formVehicle === expected) modeInput.value = draft?.data?.mode || '';
    } catch (error) {
      if (formVehicle === expected) say(formNotice, errorMessage(error), true);
    } finally {
      if (formVehicle === expected) modeInput.disabled = false;
    }
  }

  async function fresh(session) {
    const [row, draft] = await Promise.all([getVehicle(session.id), loadDraft(session.id)]);
    if (!current(session)) return false;
    if (!eligible(row) || !draft || draft.id !== session.draft.id) {
      throw new Error('El estado de la unidad cambió. Cerrá este borrador y abrí el material vigente.');
    }
    if (draft.revision !== session.draft.revision) {
      session.draft = draft;
      session.row = row;
      session.vehicle = normalizeVehicle(row, draft);
      session.proposals.clear();
      session.crops = Object.fromEntries(formats.map(({ id }) => [id, { ...defaultCrop, ...draft.data.crops?.[id] }]));
      throw new Error('Cargué la versión guardada en otra sesión. Tu edición sigue en el campo para que la revises antes de guardar.');
    }
    session.row = row;
    session.vehicle = normalizeVehicle(row, draft);
    return true;
  }

  async function persist(session, patch) {
    if (!current(session)) return false;
    const draft = await saveDraft(session.draft, patch);
    if (!current(session)) return false;
    session.draft = draft;
    session.vehicle = normalizeVehicle(session.row, draft);
    return true;
  }

  function photosFor(session) {
    return [...new Set(session.vehicle.images.map(url => photoSource(url, config)).filter(Boolean))];
  }

  function selectedPhoto(session) {
    const photos = photosFor(session);
    const wanted = photoSource(session.draft.data.photoUrl, config);
    return photos.includes(wanted) ? wanted : photos[0] || '';
  }

  function canRender(session) {
    if (!selectedPhoto(session)) return false;
    return session.draft.kind === 'sold'
      ? Boolean(soldIdentity(session.vehicle, session.draft.data.gender))
      : Boolean(session.draft.data.mode && session.vehicle.offer.complete);
  }

  async function picture(session, format) {
    if (!canRender(session)) throw new Error('La pieza necesita una foto y los datos comerciales correspondientes.');
    const { vehicle, draft } = session;
    const sale = soldIdentity(vehicle, draft.data.gender);
    const identity = vehicle.identityName || vehicle.name;
    const detail = draft.kind === 'sold' ? String(vehicle.year ?? '') : [
      vehicle.year,
      Number.isFinite(vehicle.km) ? new Intl.NumberFormat('es-AR').format(vehicle.km) + ' km' : '',
      session.row.transmission,
    ].filter(value => value !== null && value !== undefined && value !== '').join(' · ');
    return renderCommercialPiece({
      kind: draft.kind,
      mode: draft.data.mode || 'own',
      format,
      title: identity,
      detail,
      price: vehicle.offer.priceText,
      downPayment: vehicle.offer.downPaymentText,
      saleLabel: sale?.label,
      photoUrl: selectedPhoto(session),
      crop: session.crops[format],
      benefits: { rto: vehicle.rtoConfirmed, service: vehicle.serviceConfirmed },
    });
  }

  async function paint(session, format) {
    const slot = body.querySelector('[data-cc-preview="' + format + '"]');
    if (!slot || !canRender(session)) return;
    const serial = (session.paint[format] || 0) + 1;
    session.paint[format] = serial;
    const visible = () => current(session) && slot.isConnected && session.paint[format] === serial;
    try {
      const result = await picture(session, format);
      if (visible()) {
        result.canvas.setAttribute('role', 'img');
        result.canvas.setAttribute('aria-label', 'Vista previa ' + format + ' de ' + session.vehicle.name);
        slot.replaceChildren(result.canvas);
      }
    } catch (error) {
      if (visible()) slot.innerHTML = '<p>' + escape(errorMessage(error)) + '</p>' + button('Reintentar vista previa', 'retry-preview', format);
    }
  }

  function textCard(session, key, name) {
    const displayed = displayedDraft(session, key);
    const editing = session.edits.has(key);
    const proposal = session.proposals.get(key);
    const conflict = displayed?.conflict;
    const prompt = conflict ? '<div class="cc-conflict"><p>' + escape(conflict.message) + '</p>'
      + (conflict.amounts?.length ? '<p>En el borrador ' + escape(conflict.amounts.join(' · ')) + '</p>' : '')
      + '<p>Oferta vigente ' + escape([conflict.current?.price, conflict.current?.downPayment].filter(Boolean).join(' · ')) + '</p>'
      + (!editing && conflict.canCorrect ? button('Actualizar importes', 'correct-offer', key) : '') + '</div>'
      : displayed?.issues?.length ? '<p class="cc-conflict">' + escape(displayed.issues.join(' ')) + '</p>' : '';
    const text = editing
      ? '<label>' + name + '<textarea class="textarea input cc-editor" data-cc-edit="' + key + '" maxlength="3500">' + escape(session.edits.get(key)) + '</textarea></label>'
      : displayed ? '<p class="cc-text">' + escape(displayed.text) + '</p>' : '<p class="cc-empty">Borrador pendiente.</p>';
    const actions = editing
      ? button('Guardar', 'save-text', key, 'primary')
        + button(key === 'copy' ? 'Regenerar copy' : 'Regenerar', 'generate', key)
        + button('Cancelar edición', 'cancel-edit', key)
      : button('Editar', 'edit', key) + button(displayed ? (key === 'copy' ? 'Regenerar copy' : 'Regenerar') : 'Generar', 'generate', key)
        + (displayed ? button(key === 'copy' ? 'Copiar texto' : 'Copiar', 'copy', key) : '');
    return '<article class="cc-card"><h3>' + name + '</h3>' + prompt + text + '<div class="cc-button-row">' + actions + '</div>'
      + (proposal ? '<section class="cc-proposal"><h4>Propuesta</h4><p class="cc-text">' + escape(proposal.text)
        + '</p><div class="cc-button-row">' + button('Aplicar propuesta', 'apply', key, 'primary')
        + button('Conservar texto anterior', 'discard', key) + '</div></section>' : '') + '</article>';
  }

  function artworkForm(session) {
    const photos = photosFor(session);
    const selected = selectedPhoto(session);
    if (!photos.length) return '<p class="cc-empty">La unidad necesita una foto guardada para generar las piezas.</p>';
    if (!canRender(session)) return '';
    const gallery = photos.map((url, index) =>
      '<button type="button" class="cc-photo" data-cc-command="photo" data-value="' + index + '" aria-label="Usar foto ' + (index + 1)
      + '" aria-pressed="' + (url === selected) + '"><img src="' + escape(url) + '" alt="" loading="lazy"></button>').join('');
    const frames = formats.map(format => {
      const crop = session.crops[format.id];
      const slider = (key, label, min, max) =>
        '<label>' + label + '<input type="range" min="' + min + '" max="' + max + '" step="0.05" value="' + Number(crop[key])
        + '" data-cc-format="' + format.id + '" data-cc-crop="' + key + '"></label>';
      return '<article class="cc-card"><div class="cc-preview-heading"><h3>' + format.name + '</h3><span>' + format.size
        + '</span></div><div class="cc-preview-slot" data-cc-preview="' + format.id + '">Preparando vista previa…</div>'
        + '<details' + (session.cropOpen.has(format.id) ? ' open' : '') + ' data-cc-crop-panel="' + format.id + '"><summary>Ajustar encuadre</summary>'
        + slider('zoom', 'Acercar', 1, 2.5) + slider('x', 'Horizontal', -1, 1) + slider('y', 'Vertical', -1, 1)
        + '</details><div class="cc-button-row">' + button('Descargar JPG', 'download', format.id, 'soft') + '</div></article>';
    }).join('');
    return '<div class="cc-gallery" aria-label="Fotos de la unidad">' + gallery + '</div><div class="cc-preview-grid">' + frames + '</div>';
  }

  function render(session) {
    if (!current(session)) return;
    const sold = session.draft.kind === 'sold';
    const sale = soldIdentity(session.vehicle, session.draft.data.gender);
    title.textContent = sold ? 'Material de venta' : 'Contenido comercial';
    subtitle.textContent = session.vehicle.name;
    const offer = session.vehicle.offer;
    const mode = session.draft.data.mode;
    const settings = sold ? (sale ? '<p class="cc-offer"><strong>' + sale.label + '</strong></p>'
      : '<label class="cc-mode">Leyenda de venta<select class="select" data-cc-gender><option value="">Elegí la concordancia</option>'
        + '<option value="VENDIDO">VENDIDO</option><option value="VENDIDA">VENDIDA</option></select></label>')
      : '<div class="cc-offer"><label class="cc-mode">Modalidad<select class="select" data-cc-modal-mode><option value="" disabled>Elegí la modalidad</option>'
        + '<option value="own"' + (mode === 'own' ? ' selected' : '') + '>Vehículo propio</option>'
        + '<option value="consignment"' + (mode === 'consignment' ? ' selected' : '') + '>En consignación</option></select></label>'
        + '<p><strong>Precio final</strong> ' + escape(offer.priceText || 'Pendiente')
        + '</p><p><strong>Entrega mínima</strong> ' + escape(offer.downPaymentText || 'Pendiente') + '</p></div>';
    const tabs = sold ? '' : '<div class="cc-tabs" aria-label="Piezas comerciales">'
      + ['scripts', 'post'].map(tab => '<button type="button" class="btn btn-ghost" data-cc-command="tab" data-value="'
        + tab + '" aria-pressed="' + (tab === session.tab) + '">' + (tab === 'scripts' ? 'Guiones A/B' : 'Portadas y copy') + '</button>').join('') + '</div>';
    let content = '';
    if (sold && !sale) content = '<p class="cc-empty">El tipo de vehículo requiere confirmar la concordancia del material.</p>';
    else if (!sold && !offer.complete) content = '<p class="cc-conflict">' + escape(offer.issues.join(' ')) + '</p>';
    else if (!sold && session.tab === 'post' && !mode) content = '<p class="cc-empty">Elegí la modalidad para generar las portadas y el copy.</p>';
    else if (session.tab === 'scripts') {
      content = (session.draft.data.A?.text || session.draft.data.B?.text ? '' : '<div class="cc-button-row">'
        + button('Generar guiones A/B', 'generate', 'pair', 'primary') + '</div>')
        + '<div class="cc-script-grid">' + textCard(session, 'A', 'Guion A') + textCard(session, 'B', 'Guion B') + '</div>';
    } else content = artworkForm(session) + textCard(session, 'copy', 'Copy de la publicación');
    body.innerHTML = settings + tabs + content;
    if (session.tab !== 'scripts') for (const format of formats) void paint(session, format.id);
  }

  async function generate(session, key, propose = true) {
    if (!await fresh(session)) return;
    if (session.draft.kind === 'sold') {
      const version = Number(session.draft.data.copy?.version || 0) + (propose ? 1 : 0);
      const text = makeSoldCopy(session.vehicle, session.draft.data.gender, saleUrl(config), version);
      if (!text) throw new Error('Elegí la concordancia para generar el copy de venta.');
      const piece = { text, version };
      if (propose && (session.draft.data.copy?.text || session.edits.has('copy'))) session.proposals.set('copy', piece);
      else await persist(session, { copy: piece });
      return;
    }
    if (!session.vehicle.offer.complete) throw new Error('Completá el precio final y la entrega mínima en la ficha.');
    if (key === 'copy' && !session.draft.data.mode) throw new Error('Elegí la modalidad de la unidad.');

    const variants = key === 'pair' ? ['A', 'B'] : [key];
    const other = key === 'A' ? 'B' : key === 'B' ? 'A' : '';
    const { data, error } = await db.functions.invoke('vehicle-commercial-content', {
      body: {
        vehicle_id: session.id,
        kind: key === 'copy' ? 'copy' : 'scripts',
        variants: key === 'copy' ? undefined : variants,
        avoid_angle: other ? session.draft.data[other]?.angle : undefined,
        previous_angle: session.draft.data[key]?.angle,
      },
    });
    if (error) {
      const details = await error.context?.json?.().catch(() => null);
      throw new Error(details?.error || 'No se pudo generar el texto. Volvé a intentar.');
    }
    if (!current(session) || !await fresh(session)) return;
    if (data?.revision != null && data.revision !== session.draft.revision) {
      throw new Error('El borrador cambió durante la generación. Volvé a intentar con la versión actual.');
    }
    if (!session.vehicle.offer.complete) throw new Error('La oferta cambió. Completá los importes en la ficha.');
    const created = {};
    for (const variant of variants) {
      const piece = createCommercialDraft(data?.pieces?.[variant], session.vehicle);
      if (!piece?.text) throw new Error('La respuesta no incluyó un borrador utilizable. Volvé a intentar.');
      validateText(session, piece.text, variant);
      created[variant] = piece;
    }
    if (key !== 'pair' && propose && (session.draft.data[key]?.text || session.edits.has(key))) {
      session.proposals.set(key, created[key]);
    } else {
      for (const variant of variants) {
        if (session.draft.data[variant]?.text || session.edits.has(variant)) {
          session.proposals.set(variant, created[variant]);
          delete created[variant];
        }
      }
      if (Object.keys(created).length) await persist(session, created);
    }
    if (data?.notice) say(notice, data.notice);
  }

  function sessionFor(id, row, draft, tab) {
    return {
      id, row, draft, vehicle: normalizeVehicle(row, draft),
      tab: draft.kind === 'sold' ? 'sold' : tab === 'scripts' ? 'scripts' : 'post',
      edits: new Map(), proposals: new Map(), paint: {}, cropOpen: new Set(), busy: false,
      crops: Object.fromEntries(formats.map(({ id }) => [id, { ...defaultCrop, ...draft.data.crops?.[id] }])),
    };
  }

  async function work(session, task, message = '') {
    if (!current(session) || session.busy) return;
    session.busy = true;
    body.setAttribute('aria-busy', 'true');
    say(notice, message);
    try {
      await task();
      if (current(session) && notice.textContent === message) say(notice);
    } catch (error) {
      if (current(session)) say(notice, errorMessage(error), true);
    } finally {
      if (current(session)) {
        session.busy = false;
        body.removeAttribute('aria-busy');
        render(session);
      }
    }
  }

  async function open(id, tab) {
    const request = { id };
    active = request;
    title.textContent = 'Contenido comercial';
    subtitle.textContent = '';
    body.replaceChildren();
    say(notice, 'Abriendo el borrador…');
    if (!dialog.open) dialog.showModal();
    try {
      await pendingSales.get(id);
      const [row, draft] = await Promise.all([getVehicle(id), loadDraft(id, true)]);
      if (!current(request)) return;
      if (!eligible(row) || !draft) throw new Error('El contenido está disponible para unidades disponibles o vendidas.');
      const session = sessionFor(id, row, draft, tab);
      active = session;
      say(notice);
      render(session);
      const canGenerate = draft.kind === 'sold'
        ? soldIdentity(session.vehicle, draft.data.gender)
        : session.vehicle.offer.complete && (session.tab === 'scripts' || draft.data.mode);
      if (canGenerate && session.tab === 'scripts' && !draft.data.A?.text && !draft.data.B?.text) {
        await work(session, () => generate(session, 'pair'), 'Generando guiones A/B…');
      } else if (canGenerate && session.tab !== 'scripts' && !draft.data.copy?.text) {
        await work(session, () => generate(session, 'copy', false), 'Generando el copy…');
      }
    } catch (error) {
      if (current(request)) say(notice, errorMessage(error), true);
    }
  }

  function prepareSale(vehicle) {
    if (vehicle.status !== 'sold' || pendingSales.has(vehicle.id)) return;
    const preparation = (async () => {
      let draft = await loadDraft(vehicle.id, true);
      if (draft?.kind !== 'sold' || draft.data.artwork === 'ready') return;
      const session = sessionFor(vehicle.id, vehicle, draft, 'sold');
      const text = makeSoldCopy(session.vehicle, draft.data.gender, saleUrl(config));
      if (text && !draft.data.copy?.text) {
        draft = await saveDraft(draft, { copy: { text } });
        session.draft = draft;
      }
      if (!canRender(session)) return;
      for (const { id } of formats) await picture(session, id);
      await saveDraft(draft, { artwork: 'ready' });
    })().catch(error => {
      console.warn('El material de venta quedó pendiente.', errorMessage(error));
    }).finally(() => pendingSales.delete(vehicle.id));
    pendingSales.set(vehicle.id, preparation);
  }

  formEntry.addEventListener('click', event => {
    const target = event.target.closest('[data-cc-entry]');
    if (target && formVehicle) void open(formVehicle.id, target.dataset.ccEntry);
  });
  modeInput.addEventListener('change', async () => {
    const vehicle = formVehicle;
    const mode = modeInput.value;
    if (!vehicle || !mode) return;
    modeInput.disabled = true;
    try {
      const draft = await loadDraft(vehicle.id, true);
      if (draft?.kind !== 'available') throw new Error('El estado de la unidad cambió. Volvé a abrir la ficha.');
      await saveDraft(draft, { mode });
      if (formVehicle === vehicle) say(formNotice, 'Modalidad guardada.');
    } catch (error) {
      if (formVehicle === vehicle) say(formNotice, errorMessage(error), true);
    } finally {
      if (formVehicle === vehicle) modeInput.disabled = false;
    }
  });

  dialog.addEventListener('close', () => {
    active = null;
    body.replaceChildren();
    body.removeAttribute('aria-busy');
  });
  body.addEventListener('toggle', event => {
    const panel = event.target.dataset?.ccCropPanel;
    if (!active?.cropOpen || !panel) return;
    if (event.target.open) active.cropOpen.add(panel);
    else active.cropOpen.delete(panel);
  }, true);
  body.addEventListener('input', event => {
    const key = event.target.dataset.ccEdit;
    if (key && active?.edits) active.edits.set(key, event.target.value);
  });
  body.addEventListener('change', event => {
    const session = active;
    if (!session?.draft || session.busy) return;
    const input = event.target;
    const value = input.value;
    const { ccCrop, ccFormat } = input.dataset;
    if (ccCrop) void work(session, async () => {
      if (!await fresh(session)) return;
      const crops = { ...session.crops, [ccFormat]: { ...session.crops[ccFormat], [ccCrop]: Number(value) } };
      if (await persist(session, { crops, ...(session.draft.kind === 'sold' ? { artwork: 'pending' } : {}) })) session.crops = crops;
    });
    if (input.hasAttribute('data-cc-modal-mode') && value) void work(session, async () => {
      if (!await fresh(session) || !await persist(session, { mode: value })) return;
      if (formVehicle?.id === session.id) modeInput.value = value;
      if (session.tab === 'post' && session.vehicle.offer.complete) await generate(session, 'copy');
    }, 'Actualizando la modalidad…');
    if (input.hasAttribute('data-cc-gender') && value) void work(session, async () => {
      if (!await fresh(session) || !await persist(session, { gender: value })) return;
      await generate(session, 'copy', false);
    }, 'Preparando el material de venta…');
  });
  body.addEventListener('click', event => {
    const control = event.target.closest('[data-cc-command]');
    const session = active;
    if (!control || !session?.draft || session.busy) return;
    const { ccCommand: action, value: key } = control.dataset;
    if (action === 'tab') {
      session.tab = key;
      render(session);
      return;
    }
    if (action === 'edit') {
      session.edits.set(key, displayedDraft(session, key)?.text || '');
      render(session);
      body.querySelector('[data-cc-edit="' + key + '"]')?.focus();
      return;
    }
    if (action === 'cancel-edit' || action === 'discard') {
      (action === 'cancel-edit' ? session.edits : session.proposals).delete(key);
      render(session);
      return;
    }
    if (action === 'retry-preview') {
      void paint(session, key);
      return;
    }
    void work(session, async () => {
      if (action === 'generate') return generate(session, key);
      const oldOffer = offerKey(session.vehicle.offer);
      if (!await fresh(session)) return;
      if (action === 'photo') {
        const photoUrl = photosFor(session)[Number(key)];
        const crops = { feed: { ...defaultCrop }, story: { ...defaultCrop } };
        if (photoUrl && await persist(session, { photoUrl, crops, ...(session.draft.kind === 'sold' ? { artwork: 'pending' } : {}) })) session.crops = crops;
      }
      if (action === 'download') {
        if (oldOffer !== offerKey(session.vehicle.offer) && session.draft.kind === 'available') {
          say(notice, 'Actualicé los importes en ambas piezas. Revisá las vistas y volvé a descargar.');
          return;
        }
        const result = await picture(session, key);
        if (!await fresh(session)) return;
        if (oldOffer !== offerKey(session.vehicle.offer) && session.draft.kind === 'available') {
          say(notice, 'La oferta cambió durante la exportación. Revisá las vistas actualizadas antes de descargar.');
          return;
        }
        if (session.draft.kind === 'sold' && session.draft.data.artwork !== 'ready') {
          await persist(session, { artwork: 'ready' });
        }
        if (current(session)) download(result.blob, slug(session.vehicle.name) + '-' + (session.draft.kind === 'sold' ? 'venta-' : '') + key + '.jpg');
      }
      if (action === 'copy') {
        const piece = displayedDraft(session, key);
        if (piece?.conflict) throw new Error('Confirmá los importes vigentes en la tarjeta antes de copiar.');
        validateText(session, piece?.text || '', key);
        await writeClipboard(piece.text, dialog);
        say(notice, 'Texto copiado.');
      }
      if (action === 'correct-offer') {
        const original = session.draft.data[key];
        const corrected = correctCommercialDraft(original, session.vehicle);
        if (corrected.conflict || corrected.issues.length) throw new Error('Ajustá los importes en el editor y guardá el texto.');
        validateText(session, corrected.text, key);
        if (await persist(session, { [key]: { ...original, text: corrected.text, offer: corrected.offer } })) {
          say(notice, 'Importes actualizados.');
        }
      }
      if (action === 'save-text' || action === 'apply') {
        const proposal = session.proposals.get(key);
        let piece = action === 'apply' ? proposal : {
          ...session.draft.data[key], text: session.edits.get(key)?.trim(),
          offer: session.draft.kind === 'available' ? session.vehicle.offer : undefined,
        };
        if (action === 'apply' && proposal && session.draft.kind === 'available') {
          const reconciled = reconcileCommercialDraft(proposal, session.vehicle);
          if (reconciled.conflict) throw new Error('La oferta cambió. Regenerá la propuesta con los importes actuales.');
          piece = { ...proposal, text: reconciled.text, offer: reconciled.offer };
        }
        validateText(session, piece?.text || '', key);
        if (await persist(session, { [key]: piece })) {
          session.edits.delete(key);
          session.proposals.delete(key);
          say(notice, 'Borrador guardado.');
        }
      }
    }, action === 'generate' ? 'Generando…' : '');
  });

  return { open, prepareSale, refreshForm };
}
