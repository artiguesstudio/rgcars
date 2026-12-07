import {
  commercialVehicle,
  correctCommercialDraft,
  createCommercialDraft,
  legacySoldCopy,
  makeAutomaticSoldDraft,
  normalizeCommercialMode,
  reconcileCommercialDraft,
  soldCommercialVehicle,
  soldIdentity,
  validateSoldCommercialCopy,
} from './commercial-domain.mjs?v=20261207-portadas';
import { commercialPhotoUrl, commercialTemplateVersion, renderCommercialPiece } from './commercial-render.mjs?v=20261207-portadas';

const formats = [
  { id: 'feed', name: 'Feed', size: '1080 × 1350' },
  { id: 'story', name: 'Historias', size: '1080 × 1920' },
];
const defaultCrop = { x: 0, y: 0, zoom: 1 };
const modeLabels = { own: 'Vehículo propio', consignment: 'En consignación' };
const eligible = vehicle => ['available', 'sold'].includes(vehicle?.status);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const slug = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'vehiculo';
const button = (label, action, value = '', emphasis = 'ghost', attributes = '') =>
  '<button class="btn btn-' + emphasis + '" type="button" data-cc-command="' + action
  + '" data-value="' + escape(value) + '"' + attributes + '>' + label + '</button>';

function knownMode(row, data) {
  // own_stock is the database default for units whose modality was never confirmed.
  return normalizeCommercialMode(data.mode) || normalizeCommercialMode(row.commercial_modality)
    || normalizeCommercialMode(row.modality) || (row.stock_source === 'consignment_stock' ? 'consignment'
      : normalizeCommercialMode(row.stock_source)) || '';
}

function postMode(data) {
  return normalizeCommercialMode(data.postMode) || (data.copy?.text
    ? normalizeCommercialMode(data.copy.offer?.modality) || normalizeCommercialMode(data.mode) || '' : '');
}

function publicationCopy(data, mode) {
  return mode && (postMode(data) === mode ? data.copy : data.otherPostCopies?.[mode]);
}

function publicationPatch(data, mode, copy) {
  const otherPostCopies = { ...data.otherPostCopies };
  const previousMode = postMode(data);
  if (previousMode && previousMode !== mode && data.copy?.text) otherPostCopies[previousMode] = data.copy;
  delete otherPostCopies[mode];
  return { mode, postMode: mode, copy, otherPostCopies };
}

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

function saleIdentityKey(session) {
  if (session.draft.kind !== 'sold') return '';
  const identity = soldIdentity(session.vehicle, session.draft.data.gender);
  return identity ? [identity.label, identity.noun].join(':') : '';
}

function displayedDraft(session, key) {
  const draft = session.draft.data[key];
  if (!draft?.text) return null;
  if (session.draft.kind === 'sold') {
    const snapshot = session.draft.sale_snapshot || session.row;
    const choice = session.draft.data.gender;
    const automatic = makeAutomaticSoldDraft(session.vehicle, choice, session.stockUrl);
    // Refresh generated text for display. Preserve the saved record until the team saves or applies its own copy.
    if (automatic?.text && (draft.origin === 'automatic_sold' && draft.gender !== automatic.gender
      || !draft.origin && (
        legacySoldCopy(draft.text, snapshot, session.stockUrl)
        || legacySoldCopy(draft.text, snapshot, session.stockUrl, choice)
      ))) return automatic;
    return { ...draft, issues: validateSoldCommercialCopy(draft.text, { vehicle: session.vehicle, choice }) };
  }
  const current = reconcileCommercialDraft(draft, textVehicle(session, key));
  return { ...draft, ...current, text: current.text ?? draft.text };
}

function textVehicle(session, key) {
  return key === 'copy' && session.draft.kind === 'available'
    ? commercialVehicle(session.row, { modality: postMode(session.draft.data) || session.mode })
    : session.vehicle;
}

function offerKey(offer) {
  return JSON.stringify([offer?.currency, offer?.priceKey, offer?.downPaymentKey, offer?.transferIncluded, offer?.modality]);
}

function validateText(session, text, key, vehicle = session.vehicle) {
  if (!String(text).trim()) throw new Error('Escribí el texto antes de guardarlo o copiarlo.');
  if (session.draft.kind === 'sold') {
    const issues = validateSoldCommercialCopy(text, { vehicle, choice: session.draft.data.gender });
    if (issues.length) throw new Error(issues.join(' '));
    return;
  }
  const checked = reconcileCommercialDraft({ text, offer: vehicle.offer, kind: key === 'copy' ? 'copy' : 'scripts' }, vehicle);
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
    return draft.kind === 'sold' ? soldCommercialVehicle(draft.sale_snapshot, row)
      : commercialVehicle(row, { modality: knownMode(row, draft.data) });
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
      if (formVehicle === expected) modeInput.value = knownMode(vehicle, draft?.data || {});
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

  function canRender(session, vehicle = session.vehicle, mode = postMode(session.draft.data)) {
    if (!selectedPhoto(session)) return false;
    return session.draft.kind === 'sold'
      ? Boolean(soldIdentity(vehicle, session.draft.data.gender))
      : Boolean(mode && vehicle.offer.complete);
  }

  function artworkVehicle(session, mode = postMode(session.draft.data)) {
    return session.draft.kind === 'available' ? commercialVehicle(session.row, { modality: mode }) : session.vehicle;
  }

  async function picture(session, format, mode = postMode(session.draft.data)) {
    const vehicle = artworkVehicle(session, mode);
    if (!canRender(session, vehicle, mode)) throw new Error('La pieza necesita una foto y los datos comerciales correspondientes.');
    const { draft } = session;
    const sale = soldIdentity(vehicle, draft.data.gender);
    const identity = draft.kind === 'sold' ? vehicle.name || vehicle.identityName : vehicle.identityName || vehicle.name;
    const detail = draft.kind === 'sold' ? '' : [
      vehicle.year ? 'MOD. ' + vehicle.year : '',
      Number.isFinite(vehicle.km) ? new Intl.NumberFormat('es-AR').format(vehicle.km) + ' km' : '',
      session.row.transmission,
    ].filter(value => value !== null && value !== undefined && value !== '').join(' · ');
    const options = {
      kind: draft.kind,
      mode: mode || 'own',
      format,
      title: identity,
      detail,
      price: vehicle.offer.priceText,
      downPayment: vehicle.offer.downPaymentText,
      saleLabel: sale?.label,
      photoUrl: selectedPhoto(session),
      crop: session.crops[format],
    };
    const signature = JSON.stringify([session.id, commercialTemplateVersion(draft.kind), options]);
    let cached = session.pictures[format];
    if (cached?.signature !== signature) {
      cached = { signature, result: renderCommercialPiece(options) };
      session.pictures[format] = cached;
      cached.result.catch(() => {
        if (session.pictures[format] === cached) delete session.pictures[format];
      });
    }
    return cached.result;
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

  function generationButton(session, label, command, value, key, emphasis) {
    const pending = session.requests.has(key) || (['A', 'B'].includes(key) && session.requests.has('pair'))
      || (key === 'pair' && ['A', 'B'].some(variant => session.requests.has(variant)));
    return button(label, command, value, emphasis, pending ? ' aria-disabled="true" aria-busy="true"' : '');
  }

  function generationError(session, key) {
    const error = session.generationErrors.get(key);
    return error ? '<div class="cc-conflict"><p role="alert">' + escape(error)
      + '</p>' + generationButton(session, 'Reintentar', 'retry-generation', key, key) + '</div>' : '';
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
        + button('Cancelar', 'cancel-edit', key)
      : button('Editar', 'edit', key)
        + generationButton(session, key === 'copy' ? 'Regenerar copy' : 'Regenerar guion', 'generate', key, key)
        + button('Copiar texto', 'copy', key, 'ghost', displayed ? '' : ' disabled');
    return '<article class="cc-card"><h3>' + name + '</h3>' + prompt + text + '<div class="cc-button-row">' + actions + '</div>'
      + (proposal ? '<section class="cc-proposal"><h4>Propuesta</h4><p class="cc-text">' + escape(proposal.text)
        + '</p><div class="cc-button-row">' + generationButton(session, 'Generar otra', 'generate', key, key, 'soft')
        + button('Aplicar propuesta', 'apply', key, 'primary')
        + button('Conservar texto anterior', 'discard', key) + '</div></section>' : '')
      + generationError(session, key) + '</article>';
  }

  function artworkForm(session, stale = false) {
    const photos = photosFor(session);
    const selected = selectedPhoto(session);
    if (!photos.length) return '<p class="cc-empty">La unidad necesita una foto guardada para generar las piezas.</p>';
    if (!canRender(session)) return '';
    const gallery = photos.map((url, index) =>
      '<button type="button" class="cc-photo" data-cc-command="photo" data-value="' + index + '" aria-label="Usar foto ' + (index + 1)
      + '" aria-pressed="' + (url === selected) + '"' + (stale ? ' disabled' : '')
      + '><img src="' + escape(url) + '" alt="" loading="lazy"></button>').join('');
    const frames = formats.map(format => {
      const crop = session.crops[format.id];
      const slider = (key, label, min, max) =>
        '<label>' + label + '<input type="range" min="' + min + '" max="' + max + '" step="0.05" value="' + Number(crop[key])
        + '" data-cc-format="' + format.id + '" data-cc-crop="' + key + '"></label>';
      return '<article class="cc-card"><div class="cc-preview-heading"><h3>' + format.name + '</h3><span>' + format.size
        + '</span></div><div class="cc-preview-slot" data-cc-preview="' + format.id + '">Preparando vista previa…</div>'
        + (stale ? '' : '<details' + (session.cropOpen.has(format.id) ? ' open' : '') + ' data-cc-crop-panel="' + format.id + '"><summary>Ajustar encuadre</summary>'
        + slider('zoom', 'Acercar', 1, 2.5) + slider('x', 'Horizontal', -1, 1) + slider('y', 'Vertical', -1, 1)
        + '</details>') + '<div class="cc-button-row">' + button('Descargar JPG', 'download', format.id, 'soft', stale ? ' disabled' : '') + '</div></article>';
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
    const choice = session.draft.data.gender;
    const automatic = sold && soldIdentity(session.vehicle);
    const settings = sold ? '<div class="cc-offer">'
      + (sale ? '<p><strong>' + sale.label + '</strong></p>' : '')
      + '<label class="cc-mode">Leyenda de venta<select class="select" data-cc-gender>'
      + '<option value=""' + (choice ? '' : ' selected') + '>' + (automatic ? 'Automática' : 'Elegí la concordancia') + '</option>'
      + ['VENDIDO', 'VENDIDA'].map(label => '<option value="' + label + '"' + (choice === label ? ' selected' : '') + '>' + label + '</option>').join('')
      + '</select></label></div>'
      : '<div class="cc-offer"><p><strong>Precio final</strong> ' + escape(offer.priceText || 'Pendiente')
        + '</p><p><strong>Entrega mínima</strong> ' + escape(offer.downPaymentText || 'Pendiente') + '</p></div>';
    const tabs = sold ? '' : '<div class="cc-tabs" role="group" aria-label="Piezas comerciales">'
      + ['scripts', 'post'].map(tab => '<button type="button" class="btn btn-ghost" data-cc-command="tab" data-value="'
        + tab + '" aria-pressed="' + (tab === session.tab) + '">' + (tab === 'scripts' ? 'Guiones A/B' : 'Portadas y copy') + '</button>').join('') + '</div>';
    let content = '';
    if (sold && !sale) content = '<p class="cc-empty">El tipo de vehículo requiere confirmar la concordancia del material.</p>';
    else if (session.tab === 'scripts') {
      content = !offer.complete ? '<p class="cc-conflict">' + escape(offer.issues.join(' ')) + '</p>'
        : (session.draft.data.A?.text && session.draft.data.B?.text ? '' : '<div class="cc-button-row">'
          + generationButton(session, 'Generar guiones A/B', 'generate', 'pair', 'pair', 'primary') + '</div>')
          + generationError(session, 'pair')
          + '<div class="cc-script-grid">' + textCard(session, 'A', 'Guion A') + textCard(session, 'B', 'Guion B') + '</div>';
    } else if (sold) {
      content = artworkForm(session) + textCard(session, 'copy', 'Copy de la publicación');
    } else {
      const mode = session.mode;
      const generatedMode = postMode(session.draft.data);
      const stale = Boolean(generatedMode && generatedMode !== mode);
      const ready = Boolean(mode && offer.complete && selectedPhoto(session));
      const options = Object.entries(modeLabels).map(([value, label]) =>
        '<option value="' + value + '"' + (mode === value ? ' selected' : '') + '>' + label + '</option>').join('');
      content = '<div class="cc-generation-controls"><label class="cc-mode">Modalidad<select class="select" data-cc-modal-mode>'
        + '<option value="" disabled' + (mode ? '' : ' selected') + '>Elegí la modalidad</option>'
        + options + '</select></label>'
        + (ready ? generationButton(session, 'Generar', 'generate-post', '', 'post', 'primary')
          : button('Generar', 'generate-post', '', 'primary', ' disabled')) + '</div>'
        + generationError(session, 'post');
      if (!offer.complete) content += '<p class="cc-conflict">' + escape(offer.issues.join(' ')) + '</p>';
      if (!mode) content += '<p class="cc-empty">Elegí la modalidad para generar las portadas y el copy.</p>';
      if (!selectedPhoto(session)) content += '<p class="cc-empty">La unidad necesita una foto guardada para generar las piezas.</p>';
      if (generatedMode) {
        if (stale) {
          content += '<p class="cc-conflict">Estas piezas corresponden a <strong>' + modeLabels[generatedMode]
            + '</strong>. Pulsá Generar para preparar la modalidad elegida.</p>';
        } else {
          content += '<p class="cc-offer"><strong>Piezas generadas</strong> ' + modeLabels[generatedMode] + '</p>';
        }
        if (offer.complete && selectedPhoto(session)) content += artworkForm(session, stale);
        if (stale) {
          const previousText = displayedDraft(session, 'copy');
          if (previousText?.text) content += '<article class="cc-card"><h3>Copy de la publicación anterior</h3><p class="cc-text">'
            + escape(previousText.text) + '</p></article>';
        } else content += textCard(session, 'copy', 'Copy de la publicación');
      }
    }
    const focused = body.contains(document.activeElement) && document.activeElement;
    body.innerHTML = settings + tabs + content;
    if (focused) {
      const focusTarget = Array.from(body.querySelectorAll('[data-cc-command], [data-cc-modal-mode], [data-cc-gender], [data-cc-edit], [data-cc-crop]'))
        .find(element => JSON.stringify(element.dataset) === JSON.stringify(focused.dataset));
      const key = focused.dataset.value || focused.dataset.ccEdit;
      const fallback = key === 'post' ? body.querySelector('[data-cc-command="generate-post"]')
        : body.querySelector('[data-cc-command="generate"][data-value="' + key + '"]');
      (focusTarget || fallback)?.focus({ preventScroll: true });
      if (focused instanceof HTMLTextAreaElement && focusTarget instanceof HTMLTextAreaElement) {
        focusTarget.setSelectionRange(focused.selectionStart, focused.selectionEnd);
      }
    }
    if (session.tab !== 'scripts') for (const format of formats) void paint(session, format.id);
  }

  function queueSave(session, task) {
    const turn = session.writes.then(task);
    session.writes = turn.catch(() => {});
    return turn;
  }

  function initialSoldCopy(session) {
    if (session.draft.data.copy?.text) return;
    const copy = makeAutomaticSoldDraft(session.vehicle, session.draft.data.gender, session.stockUrl);
    if (copy?.text) return persist(session, { copy });
  }

  function copyWork(session, mode) {
    if (mode !== postMode(session.draft.data)) return session.otherCopyWork.get(mode) || {};
    return {
      edit: session.edits.get('copy'),
      proposal: session.proposals.get('copy'),
      previous: session.lastProposals.get('copy'),
    };
  }

  function restoreCopyWork(session, work) {
    for (const [map, value] of [
      [session.edits, work.edit], [session.proposals, work.proposal], [session.lastProposals, work.previous],
    ]) {
      if (value == null) map.delete('copy');
      else map.set('copy', value);
    }
  }

  function generationContext(session, variants, mode) {
    const summarize = piece => piece?.text ? { text: piece.text, angle: piece.angle } : undefined;
    return Object.fromEntries(variants.map(variant => {
      const other = variant === 'A' ? 'B' : variant === 'B' ? 'A' : '';
      const post = variant === 'copy' && session.draft.kind === 'available';
      const work = post ? copyWork(session, mode) : {
        proposal: session.proposals.get(variant), previous: session.lastProposals.get(variant),
      };
      return [variant, {
        current: summarize(post ? publicationCopy(session.draft.data, mode) : displayedDraft(session, variant)),
        previous: summarize(work.proposal || work.previous),
        other: other ? summarize(displayedDraft(session, other)) : undefined,
      }];
    }));
  }

  async function invokeGenerator(session, variants, kind, mode) {
    const { data, error } = await db.functions.invoke('vehicle-commercial-content', {
      body: {
        vehicle_id: session.id,
        kind,
        variants: kind === 'scripts' ? variants : undefined,
        mode: kind === 'copy' ? mode : undefined,
        context: generationContext(session, variants, mode),
      },
    });
    if (error) {
      const details = await error.context?.json?.().catch(() => null);
      throw new Error(details?.error || 'No se pudo generar el texto. Volvé a intentar.');
    }
    if (!data || data.source === 'fallback') throw new Error('El generador no devolvió una propuesta. Volvé a intentar.');
    return data;
  }

  async function applyGeneration(session, key, request, data) {
    const { mode, valid, variants, kind, revision, saleIdentity } = request;
    if (!valid() || !await fresh(session) || !valid()) return;
    if (kind === 'sold_copy' && saleIdentity !== saleIdentityKey(session)) {
      throw new Error('La leyenda de venta cambió durante la generación. Volvé a pedir una propuesta.');
    }
    if (key === 'copy' && kind === 'copy' && mode !== postMode(session.draft.data)) return;
    if (data.draft_id && data.draft_id !== session.draft.id
      || data.revision != null && (data.revision < revision || data.revision > session.draft.revision)) {
      throw new Error('El borrador cambió durante la generación. Volvé a intentar con la versión actual.');
    }
    const vehicle = kind === 'copy' ? artworkVehicle(session, mode) : session.vehicle;
    if (kind !== 'sold_copy' && !vehicle.offer.complete) throw new Error('La oferta cambió. Completá los importes en la ficha.');
    const pieces = Object.fromEntries(variants.map(variant => {
      const raw = data.pieces?.[variant];
      const piece = kind === 'sold_copy' ? raw : createCommercialDraft(raw, vehicle);
      if (!piece?.text) throw new Error('La respuesta no incluyó una propuesta utilizable.');
      validateText(session, piece.text, variant, vehicle);
      return [variant, piece];
    }));
    const additions = {};
    for (const variant of variants) {
      if (session.draft.data[variant]?.text || session.edits.has(variant)) session.proposals.set(variant, pieces[variant]);
      else additions[variant] = pieces[variant];
    }
    if (Object.keys(additions).length) await persist(session, additions);
  }

  async function preparePublication(session, { mode, valid }) {
    await Promise.all(formats.map(({ id }) => picture(session, id, mode)));
    return queueSave(session, async () => {
      if (!valid() || !await fresh(session) || !valid()) return false;
      // Reuse the rendered pieces if the catalogue did not change while they loaded.
      await Promise.all(formats.map(({ id }) => picture(session, id, mode)));
      if (!valid()) return false;
      const draft = session.draft.data;
      const oldMode = postMode(draft);
      const oldWork = copyWork(session, oldMode);
      const targetWork = copyWork(session, mode);
      if ((draft.mode !== mode || draft.postMode !== mode)
        && !await persist(session, publicationPatch(draft, mode, publicationCopy(draft, mode) || null))) return false;
      if (oldMode !== mode) {
        if (oldMode) session.otherCopyWork.set(oldMode, oldWork);
        restoreCopyWork(session, targetWork);
      }
      if (formVehicle?.id === session.id) modeInput.value = mode;
      return valid();
    });
  }

  async function generate(session, key) {
    if (!current(session) || session.requests.has(key)) return;
    if (['A', 'B'].includes(key) && session.requests.has('pair')
      || key === 'pair' && ['A', 'B'].some(variant => session.requests.has(variant))) return;
    const publication = key === 'copy' || key === 'post';
    const kind = !publication ? 'scripts' : session.draft.kind === 'sold' ? 'sold_copy' : 'copy';
    const mode = kind === 'copy' ? session.mode : '';
    if (kind === 'copy' && (!mode || key === 'copy' && mode !== postMode(session.draft.data))) return;
    const variants = key === 'pair' ? ['A', 'B'] : publication ? ['copy'] : [key];
    const request = { mode, variants, kind, revision: session.draft.revision };
    request.valid = () => current(session) && session.requests.get(key) === request;
    session.requests.set(key, request);
    session.generationErrors.delete(key);
    say(notice, key === 'post' ? 'Generando portadas…' : 'Generando texto…');
    render(session);
    let prepared = false;
    try {
      const ready = await queueSave(session, () => request.valid() && fresh(session));
      if (!ready || !request.valid()) return;
      request.revision = session.draft.revision;
      request.saleIdentity = saleIdentityKey(session);
      if (kind !== 'sold_copy' && !session.vehicle.offer.complete) throw new Error('Completá el precio final y la entrega mínima en la ficha.');
      if (key === 'post') {
        prepared = await preparePublication(session, request);
      } else {
        const response = await invokeGenerator(session, variants, kind, mode);
        if (request.valid()) await queueSave(session, () => applyGeneration(session, key, request, response));
      }
    } catch (error) {
      if (request.valid()) session.generationErrors.set(key, errorMessage(error));
    } finally {
      if (request.valid()) {
        session.requests.delete(key);
        if (!session.requests.size && !session.busy) say(notice);
        render(session);
      }
    }
    if (prepared && current(session) && session.mode === mode) void generate(session, 'copy');
  }

  function sessionFor(id, row, draft, tab) {
    return {
      id, row, draft, vehicle: normalizeVehicle(row, draft),
      tab: draft.kind === 'sold' ? 'sold' : tab === 'scripts' ? 'scripts' : 'post',
      stockUrl: saleUrl(config),
      mode: knownMode(row, draft.data),
      edits: new Map(), proposals: new Map(), lastProposals: new Map(), otherCopyWork: new Map(),
      generationErrors: new Map(), requests: new Map(), writes: Promise.resolve(),
      paint: {}, pictures: {}, cropOpen: new Set(), busy: false,
      crops: Object.fromEntries(formats.map(({ id }) => [id, { ...defaultCrop, ...draft.data.crops?.[id] }])),
    };
  }

  async function work(session, task, message = '') {
    if (!current(session) || session.busy) return;
    session.busy = true;
    say(notice, message);
    try {
      await queueSave(session, task);
      if (current(session) && notice.textContent === message) say(notice);
    } catch (error) {
      if (current(session)) say(notice, errorMessage(error), true);
    } finally {
      if (current(session)) {
        session.busy = false;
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
      if (session.tab === 'scripts' && session.vehicle.offer.complete && !draft.data.A?.text && !draft.data.B?.text) {
        void generate(session, 'pair');
      } else if (draft.kind === 'sold' && soldIdentity(session.vehicle, draft.data.gender) && !draft.data.copy?.text) {
        void work(session, () => initialSoldCopy(session), 'Preparando el material de venta…');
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
      const copy = makeAutomaticSoldDraft(session.vehicle, draft.data.gender, session.stockUrl);
      if (copy?.text && !draft.data.copy?.text) {
        draft = await saveDraft(draft, { copy });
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
    if (dialog.open) return;
    active = null;
    body.replaceChildren();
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
    if (!session?.draft) return;
    const input = event.target;
    const value = input.value;
    if (input.hasAttribute('data-cc-modal-mode') && modeLabels[value]) {
      session.mode = value;
      for (const key of ['post', 'copy']) {
        session.requests.delete(key);
        session.generationErrors.delete(key);
      }
      if (!session.requests.size && !session.busy) say(notice);
      render(session);
      return;
    }
    if (session.busy) return;
    const { ccCrop, ccFormat } = input.dataset;
    if (ccCrop) void work(session, async () => {
      if (!await fresh(session)) return;
      const crops = { ...session.crops, [ccFormat]: { ...session.crops[ccFormat], [ccCrop]: Number(value) } };
      if (await persist(session, { crops, ...(session.draft.kind === 'sold' ? { artwork: 'pending' } : {}) })) session.crops = crops;
    });
    if (input.hasAttribute('data-cc-gender')) {
      session.requests.delete('copy');
      session.generationErrors.delete('copy');
      void work(session, async () => {
        if (!await fresh(session) || !await persist(session, { gender: value || null })) return;
        session.proposals.delete('copy');
        session.lastProposals.delete('copy');
        await initialSoldCopy(session);
      }, 'Actualizando la leyenda de venta…');
    }
  });
  body.addEventListener('click', event => {
    const control = event.target.closest('[data-cc-command]');
    const session = active;
    if (!control || !session?.draft || control.getAttribute('aria-disabled') === 'true') return;
    const { ccCommand: action, value: key } = control.dataset;
    if (action === 'tab') {
      session.tab = key;
      render(session);
      return;
    }
    if (action === 'generate' || action === 'generate-post' || action === 'retry-generation') {
      void generate(session, action === 'generate-post' ? 'post' : key);
      return;
    }
    if (action === 'edit') {
      session.edits.set(key, displayedDraft(session, key)?.text || '');
      render(session);
      body.querySelector('[data-cc-edit="' + key + '"]')?.focus();
      return;
    }
    if (action === 'cancel-edit' || action === 'discard') {
      if (action === 'discard') {
        const rejected = session.proposals.get(key);
        if (rejected) session.lastProposals.set(key, rejected);
        session.requests.delete(key);
        session.generationErrors.delete(key);
        if (!session.requests.size && !session.busy) say(notice);
      }
      (action === 'cancel-edit' ? session.edits : session.proposals).delete(key);
      render(session);
      return;
    }
    if (action === 'retry-preview') {
      void paint(session, key);
      return;
    }
    if (session.busy) return;
    const publication = session.draft.kind === 'available' && (key === 'copy' || action === 'download' || action === 'photo');
    const selection = session.mode;
    const publicationIsCurrent = () => !publication || selection === session.mode && selection === postMode(session.draft.data);
    const selectionDraft = action === 'apply' ? session.proposals.get(key) : null;
    const editedValue = session.edits.get(key);
    void work(session, async () => {
      const oldOffer = offerKey(textVehicle(session, 'copy').offer);
      if (!await fresh(session) || !publicationIsCurrent()) return;
      const vehicle = textVehicle(session, key);
      if (action === 'photo') {
        const photoUrl = photosFor(session)[Number(key)];
        const crops = { feed: { ...defaultCrop }, story: { ...defaultCrop } };
        if (photoUrl && await persist(session, { photoUrl, crops, ...(session.draft.kind === 'sold' ? { artwork: 'pending' } : {}) })) session.crops = crops;
      }
      if (action === 'download') {
        if (oldOffer !== offerKey(textVehicle(session, 'copy').offer) && session.draft.kind === 'available') {
          say(notice, 'Actualicé los importes en ambas piezas. Revisá las vistas y volvé a descargar.');
          return;
        }
        const saleLabel = saleIdentityKey(session);
        const result = await picture(session, key);
        if (!await fresh(session) || !publicationIsCurrent()) return;
        if (oldOffer !== offerKey(textVehicle(session, 'copy').offer) && session.draft.kind === 'available') {
          say(notice, 'La oferta cambió durante la exportación. Revisá las vistas actualizadas antes de descargar.');
          return;
        }
        if (saleLabel !== saleIdentityKey(session)) {
          say(notice, 'La leyenda cambió durante la exportación. Revisá las vistas y volvé a descargar.');
          return;
        }
        if (current(session)) download(result.blob, slug(session.vehicle.name) + '-' + (session.draft.kind === 'sold' ? 'venta-' : '') + key + '.jpg');
      }
      if (action === 'copy') {
        const piece = displayedDraft(session, key);
        if (piece?.conflict) throw new Error('Confirmá los importes vigentes en la tarjeta antes de copiar.');
        validateText(session, piece?.text || '', key, vehicle);
        await writeClipboard(piece.text, dialog);
        say(notice, 'Texto copiado.');
      }
      if (action === 'correct-offer') {
        const original = session.draft.data[key];
        const corrected = correctCommercialDraft(original, vehicle);
        if (corrected.conflict || corrected.issues.length) throw new Error('Ajustá los importes en el editor y guardá el texto.');
        validateText(session, corrected.text, key, vehicle);
        if (await persist(session, { [key]: { ...original, text: corrected.text, offer: corrected.offer } })) {
          say(notice, 'Importes actualizados.');
        }
      }
      if (action === 'save-text' || action === 'apply') {
        const proposal = selectionDraft;
        let piece = action === 'apply' ? proposal : {
          ...session.draft.data[key], text: editedValue?.trim(),
          kind: key === 'copy' ? session.draft.kind === 'sold' ? 'sold_copy' : 'copy' : 'scripts',
          ...(session.draft.kind === 'sold' ? { origin: 'manual' } : {}),
          offer: session.draft.kind === 'available' ? vehicle.offer : undefined,
        };
        if (action === 'apply' && proposal && session.draft.kind === 'available') {
          const reconciled = reconcileCommercialDraft(proposal, vehicle);
          if (reconciled.conflict) throw new Error('La oferta cambió. Regenerá la propuesta con los importes actuales.');
          piece = { ...proposal, text: reconciled.text, offer: reconciled.offer };
        }
        validateText(session, piece?.text || '', key, vehicle);
        if (await persist(session, { [key]: piece })) {
          if (proposal && action === 'apply') session.lastProposals.set(key, proposal);
          if (session.edits.get(key) === editedValue) session.edits.delete(key);
          if (action === 'apply' && session.proposals.get(key) === selectionDraft) session.proposals.delete(key);
          say(notice, 'Borrador guardado.');
        }
      }
    });
  });

  return { open, prepareSale, refreshForm };
}
