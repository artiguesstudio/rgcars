const sb = window.supabase.createClient(RG.SUPABASE_URL, RG.SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);

const state = {
  currentView: 'overview',
  currentLeadTab: 'all',
  currentVehiclePanel: 'stock',
  vehicleFormMode: 'quick',
  vehicleSearch: '',
  vehicleStatusFilter: 'all',
  quickPriceStatus: {},
  leadSearch: '',
  leadFilters: {
    dateFrom: '',
    dateTo: '',
    assignee: '',
    stage: '',
    campaign: '',
    vehicle: '',
  },
  applicantFilters: {
    fit: '',
    status: '',
    automotive: '',
  },
  vehicles: [],
  leads: {
    consignments: [],
    scouting: [],
    financing: [],
    insurance: [],
    peritaje: [],
    feedback: [],
    applications: [],
    matches: [],
  },
  applicationsError: '',
  rateProfiles: [],
  access: null,
  session: null,
  openLeadKeys: {},
  leadHistory: {},
  historyMissing: false,
  crmStageMissing: false,
  assignees: [],
  vehicleMaintenance: {},
  photoVehicle: null,
  pendingVehiclePhotos: [],
  selectedPendingPhoto: '',
  selectedVehiclePhoto: '',
  draggedVehiclePhoto: null,
  vehicleSaving: false,
  photoReorderSaving: false,
  vehicleAlerts: [],
  vehicleAlertsMissing: false,
  analyticsViews: [],
  analyticsEvents: [],
  adSpend: [],
  analyticsMissing: false,
  analyticsError: '',
  analyticsStatus: 'idle',
  metricsPeriodDays: 30,
  aiSuggestion: null,
  sidebarCollapsed: false,
};

let supportsPlate = true;
let supportsVehicleLifecycle = true;
let lastSavedVehicle = null;
let nextPendingPhotoId = 0;
let heicPhotoPreparation = Promise.resolve();
let commercialContentModule = null;
const MAX_VEHICLE_PHOTO_BYTES = 15 * 1024 * 1024;
const SIDEBAR_COLLAPSED_KEY = 'rg-admin-sidebar-collapsed';

function vehicleFinancingAvailable(vehicle) {
  const helper = window.RGShared?.vehicleFinancingAvailable;
  return typeof helper === 'function' ? helper(vehicle) : true;
}

function vehicleInsuranceAvailable(vehicle) {
  const helper = window.RGShared?.vehicleInsuranceAvailable;
  return typeof helper === 'function' ? helper(vehicle) : true;
}

const ACCESS_DEFAULTS = {
  key: 'full_admin',
  label: 'Administrador',
  allowedViews: ['overview', 'vehicles', 'leads', 'insurance', 'financing', 'metrics', 'settings'],
  landingView: 'overview',
  canChangePassword: true,
  restricted: false,
  note: '',
};

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function resolveAccessProfile(sessionOrUser = null) {
  const user = sessionOrUser?.user || sessionOrUser || null;
  const email = normalizeEmail(user?.email);
  const registry = window.RGAdminAccess || {};
  const defaultProfile = {
    ...ACCESS_DEFAULTS,
    ...(registry.defaultProfile || {}),
  };
  const customProfile = email && registry.users ? registry.users[email] : null;
  const profile = {
    ...defaultProfile,
    ...(customProfile || {}),
  };

  const allowedViews = Array.isArray(profile.allowedViews) && (profile.allowedViews.length || profile.landingPath)
    ? profile.allowedViews.filter(Boolean)
    : [...defaultProfile.allowedViews];

  profile.allowedViews = Array.from(new Set(allowedViews));
  if (!profile.allowedViews.includes(profile.landingView)) {
    profile.landingView = profile.allowedViews[0] || defaultProfile.landingView;
  }
  profile.email = email;
  return profile;
}

function hasViewAccess(view) {
  const allowed = state.access?.allowedViews || ACCESS_DEFAULTS.allowedViews;
  return allowed.includes(view);
}

function canManageCommercialContent() {
  return Boolean($('vehicleCommercialDialog')) && hasViewAccess('vehicles') && ['full_admin', 'ventas'].includes(state.access?.key);
}

function getCommercialContent() {
  commercialContentModule ||= import('./commercial-content.mjs?v=20261207-contenido-r1').then(({ createCommercialContent }) =>
    createCommercialContent({
      db: sb,
      config: window.RG,
      getVehicle: getVehicleById,
      dialog: $('vehicleCommercialDialog'),
      formEntry: $('vehicleCommercialActions'),
    })
  ).catch(error => {
    commercialContentModule = null;
    throw error;
  });
  return commercialContentModule;
}

function refreshCommercialEntry(vehicle) {
  const entry = $('vehicleCommercialActions');
  if (!entry || !canManageCommercialContent()) return;
  entry.hidden = true;
  if (!commercialContentModule && !['available', 'sold'].includes(vehicle?.status)) return;
  void getCommercialContent().then(content => {
    if (currentVehicleId() === String(vehicle?.id || '')) return content.refreshForm(vehicle);
  }).catch(error => console.warn('No se pudo abrir el contenido comercial.', error.message));
}

function commercialActionHTML(vehicle) {
  if (!canManageCommercialContent() || !['available', 'sold'].includes(vehicle.status)) return '';
  const label = vehicle.status === 'sold' ? 'Abrir material de venta' : 'Contenido comercial';
  return '<button type="button" class="btn btn-ghost" data-vehicle-content="' + escape(vehicle.id) + '">' + label + '</button>';
}

function prepareCommercialSale(vehicle, previousStatus) {
  if (!canManageCommercialContent() || vehicle?.status !== 'sold' || previousStatus === 'sold') return;
  void getCommercialContent().then(content => content.prepareSale(vehicle))
    .catch(error => console.warn('El material de venta quedó pendiente.', error.message));
}

function firstAllowedView() {
  return state.access?.landingView || state.access?.allowedViews?.[0] || ACCESS_DEFAULTS.landingView;
}

function cleanupNavGroups() {
  document.querySelectorAll('.admin-nav-group').forEach((group) => {
    const visibleItems = Array.from(group.querySelectorAll('[data-view]')).filter((button) => !button.hidden);
    group.hidden = visibleItems.length === 0;
  });
}

function applyAccessControl() {
  const access = state.access || ACCESS_DEFAULTS;

  document.querySelectorAll('[data-view]').forEach((button) => {
    const allowed = hasViewAccess(button.dataset.view);
    button.hidden = !allowed;
    button.disabled = !allowed;
  });

  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.hidden = !hasViewAccess(panel.dataset.viewPanel);
  });

  document.querySelectorAll('[data-quick-view]').forEach((button) => {
    const allowed = hasViewAccess(button.dataset.quickView);
    button.hidden = !allowed;
    button.disabled = !allowed;
  });

  const changePass = $('changePass');
  if (changePass) {
    changePass.hidden = access.canChangePassword === false;
    changePass.disabled = access.canChangePassword === false;
  }
  const newPass = $('newpass');
  if (newPass) {
    const wrap = newPass.closest('.field');
    if (wrap) wrap.hidden = access.canChangePassword === false;
    newPass.disabled = access.canChangePassword === false;
  }

  cleanupNavGroups();

  document.body.classList.toggle('admin-has-restricted-access', !!access.restricted);

  const topbarEyebrow = document.querySelector('.admin-topbar__eyebrow');
  if (topbarEyebrow && access.restricted) {
    topbarEyebrow.textContent = `${topbarEyebrow.textContent} · ${access.label}`;
  }
}

function escape(value) {
  return window.RGShared.escapeHTML(value ?? '');
}

function boolValue(id) {
  return $(id)?.value === 'true';
}

function listValue(id) {
  const value = $(id)?.value || '';
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function multilineListValue(id) {
  const value = $(id)?.value || '';
  return value
    .split(/\r?\n|,/)
    .map((item) => item.trim().replace(/^[-•·]\s*/, ''))
    .filter(Boolean);
}

function showMsg(message, ok = true) {
  const msg = $('msg');
  if (!msg) return;
  msg.textContent = message || '';
  msg.classList.toggle('is-success', !!ok);
  msg.classList.toggle('is-error', !ok);
}

function hideMsg() {
  const msg = $('msg');
  if (!msg) return;
  msg.textContent = '';
  msg.classList.remove('is-success', 'is-error');
}

function setView(view) {
  const titles = {
    overview: ['Resumen', 'Visual general de stock, leads y pendientes del día.'],
    vehicles: ['Vehículos', 'Publicá, editá y administrá el stock en una única vista operativa.'],
    leads: ['Leads', 'Gestioná consultas comerciales y postulantes desde un único lugar.'],
    insurance: ['Seguros', 'Seguimiento dedicado de pre-cotizaciones y contacto comercial.'],
    financing: ['Financiación', 'Configurá líneas y tasas del simulador sin mezclarlo con el stock.'],
    metrics: ['Métricas', 'Dashboard con tráfico web, mix comercial, embudo CRM y alertas operativas.'],
    settings: ['Configuración', 'Seguridad del panel y estructura general del sistema.'],
  };

  const fallbackView = firstAllowedView();
  const nextView = titles[view] ? view : fallbackView;
  state.currentView = hasViewAccess(nextView) ? nextView : fallbackView;
  document.querySelectorAll('[data-view-panel]').forEach((panel) => panel.classList.toggle('is-active', !panel.hidden && panel.dataset.viewPanel === state.currentView));
  document.querySelectorAll('[data-view]').forEach((button) => button.classList.toggle('is-active', !button.hidden && button.dataset.view === state.currentView));
  const [title, baseCopy] = titles[state.currentView] || titles[fallbackView];
  const restrictedNote = state.access?.restricted && state.access?.note ? ` ${state.access.note}` : '';
  if ($('adminViewTitle')) $('adminViewTitle').textContent = title;
  if ($('adminViewCopy')) $('adminViewCopy').textContent = `${baseCopy}${restrictedNote}`.trim();
  window.location.hash = state.currentView;
}

function setLeadTab(tab) {
  const tabs = ['all', 'consignment', 'scouting', 'financing', 'insurance', 'peritaje', 'feedback', 'applications'];
  state.currentLeadTab = tabs.includes(tab) ? tab : 'all';
  document.querySelectorAll('[data-tab]').forEach((button) => button.classList.toggle('is-active', button.dataset.tab === state.currentLeadTab));
  tabs.forEach((key) => {
    $(`${key}Panel`)?.classList.toggle('is-active', key === state.currentLeadTab);
  });
  document.querySelectorAll('.applicant-only-filter').forEach((field) => {
    field.hidden = state.currentLeadTab !== 'applications';
  });
}

function readSidebarPreference() {
  try {
    return window.localStorage?.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch (error) {
    return false;
  }
}

function persistSidebarPreference(collapsed) {
  try {
    window.localStorage?.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  } catch (error) {
    // The layout still works when storage is disabled.
  }
}

function setSidebarCollapsed(collapsed, { persist = true } = {}) {
  state.sidebarCollapsed = !!collapsed;
  const shell = document.querySelector('.admin-saas-shell');
  shell?.classList.toggle('is-sidebar-collapsed', state.sidebarCollapsed);
  document.body?.classList.toggle('admin-sidebar-collapsed', state.sidebarCollapsed);
  if (state.sidebarCollapsed) {
    document.querySelectorAll('.admin-nav-group').forEach((group) => {
      group.open = true;
    });
  }

  const expanded = !state.sidebarCollapsed;
  const label = expanded ? 'Contraer menú lateral' : 'Expandir menú lateral';
  const toggle = $('adminSidebarToggle');
  if (toggle) {
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.title = label;
    const icon = toggle.querySelector('[aria-hidden="true"]');
    if (icon) icon.textContent = expanded ? '‹' : '›';
  }

  if (persist) persistSidebarPreference(state.sidebarCollapsed);
}

function initSidebarState() {
  setSidebarCollapsed(readSidebarPreference(), { persist: false });
  $('adminSidebarToggle')?.addEventListener('click', () => {
    setSidebarCollapsed(!state.sidebarCollapsed);
  });
}

function setVehiclePanel(panel = 'stock') {
  state.currentVehiclePanel = ['stock', 'prices', 'form'].includes(panel) ? panel : 'stock';
  document.querySelectorAll('[data-vehicle-panel]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.vehiclePanel === state.currentVehiclePanel);
  });
  document.querySelectorAll('[data-vehicle-pane]').forEach((pane) => {
    pane.classList.toggle('is-active', pane.dataset.vehiclePane === state.currentVehiclePanel);
  });
}

function setVehicleFormMode(mode = 'quick') {
  state.vehicleFormMode = mode === 'advanced' ? 'advanced' : 'quick';
  const formPane = document.querySelector('[data-vehicle-pane="form"]');
  if (formPane) formPane.dataset.formModeState = state.vehicleFormMode;
  document.querySelectorAll('[data-form-mode]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.formMode === state.vehicleFormMode);
  });
  document.querySelectorAll('[data-advanced-section]').forEach((section) => {
    section.hidden = state.vehicleFormMode !== 'advanced';
  });
}

function resetVehicleFoldState({ advanced = false } = {}) {
  document.querySelectorAll('.vehicle-fold').forEach((fold) => {
    const key = fold.dataset.fold;
    fold.open = advanced ? true : ['primary', 'photos'].includes(key);
  });
}

async function requireSession() {
  const { data, error } = await sb.auth.getSession();
  if (error) throw error;
  if (!data.session) {
    window.location.href = './login.html';
    return null;
  }
  return data.session;
}

function jobApplicationsEndpoint(params = {}) {
  const configured = String(window.RG?.JOB_APPLICATION_ENDPOINT || '../api/job-applications.php').trim();
  const url = new URL(configured, window.location.href);
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== '') url.searchParams.set(key, String(value));
  });
  return url.toString();
}

async function jobApplicationsRequest({ method = 'GET', params = {}, payload = null } = {}) {
  const token = state.session?.access_token || '';
  if (!token) throw new Error('La sesión de administrador no está disponible.');
  const response = await fetch(jobApplicationsEndpoint(params), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.ok !== true) {
    throw new Error(result?.error || 'No se pudo conectar con las postulaciones.');
  }
  return result;
}

async function loadJobApplications() {
  try {
    const result = await jobApplicationsRequest({ params: { action: 'list' } });
    state.applicationsError = '';
    return Array.isArray(result.items) ? result.items : [];
  } catch (error) {
    state.applicationsError = error.message || 'No se pudieron cargar los postulantes.';
    console.warn('No se pudieron cargar los postulantes:', error.message || error);
    return [];
  }
}

function leadMatchesCount(requestId) {
  return state.leads.matches.filter((item) => item.scouting_request_id === requestId).length;
}

function scoutingServiceLabel(item) {
  const labels = {
    comprar_auto: 'Comprar un auto',
    busqueda_personalizada: 'Búsqueda personalizada',
  };
  return labels[item?.use_case] || 'Búsqueda personalizada';
}

function statusOptions(type, current) {
  return window.RGShared.leadStatusOptions(type, current);
}


function defaultLeadStatus(type) {
  const defaults = {
    consignment: 'new',
    scouting: 'active',
    financing: 'new',
    insurance: 'new',
    peritaje: 'new',
    feedback: 'new',
    application: 'new',
  };
  return defaults[type] || 'new';
}

function normalizeLeadStage(value = 'lead') {
  const current = String(value || '').trim().toLowerCase();
  const allowed = new Set(['lead', 'opportunity', 'proposal', 'negotiation', 'won', 'lost']);
  return allowed.has(current) ? current : 'lead';
}

function leadTableName(type) {
  const map = {
    consignment: 'consignment_leads',
    scouting: 'scouting_requests',
    financing: 'financing_leads',
    insurance: 'insurance_leads',
    peritaje: 'peritaje_leads',
    feedback: 'feedback_submissions',
  };
  return map[type] || '';
}

function leadKey(type, id) {
  return `${type}:${id}`;
}

function leadCollectionKey(type) {
  const map = {
    consignment: 'consignments',
    scouting: 'scouting',
    financing: 'financing',
    insurance: 'insurance',
    peritaje: 'peritaje',
    feedback: 'feedback',
    application: 'applications',
  };
  return map[type] || '';
}

function findLeadByType(type, id) {
  const list = state.leads?.[leadCollectionKey(type)] || [];
  return list.find((item) => String(item.id) === String(id)) || null;
}

function isSchemaMissingError(error, keyword = '') {
  const message = String(error?.message || '').toLowerCase();
  return (
    (message.includes('does not exist') || message.includes('schema cache') || message.includes('relation'))
    && (!keyword || message.includes(String(keyword).toLowerCase()))
  ) || (keyword && message.includes('column') && message.includes(String(keyword).toLowerCase()));
}

function currentUserDisplayName() {
  const user = state.session?.user || null;
  const meta = user?.user_metadata || {};
  return String(meta.full_name || meta.name || meta.display_name || user?.email || 'Usuario RG Cars');
}

function personNameFromEmail(value) {
  const email = normalizeEmail(value);
  if (!email) return 'Sin asignar';
  const local = email.split('@')[0] || email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function assigneeDisplayName(email, fallback = '') {
  return String(fallback || personNameFromEmail(email) || 'Sin asignar');
}

function leadPriorityLabel(value = 'normal') {
  const map = {
    low: 'Baja',
    normal: 'Media',
    high: 'Alta',
    urgent: 'Urgente',
  };
  return map[value] || 'Media';
}

function leadPriorityOptions(current = 'normal') {
  return [
    ['low', 'Baja'],
    ['normal', 'Media'],
    ['high', 'Alta'],
    ['urgent', 'Urgente'],
  ].map(([value, label]) => `<option value="${escape(value)}" ${value === current ? 'selected' : ''}>${escape(label)}</option>`).join('');
}

function leadAssigneeOptions(currentEmail = '', currentName = '') {
  const options = ['<option value="">Sin asignar</option>'];
  const seen = new Set();
  const normalizedCurrent = normalizeEmail(currentEmail);
  const list = Array.isArray(state.assignees) ? state.assignees : [];
  list.forEach((item) => {
    const email = normalizeEmail(item.email);
    if (!email || seen.has(email)) return;
    seen.add(email);
    const label = assigneeDisplayName(email, item.label || item.name || item.display_name || item.role_key || 'Usuario RG Cars');
    options.push(`<option value="${escape(email)}" ${email === normalizedCurrent ? 'selected' : ''}>${escape(label)} · ${escape(email)}</option>`);
  });
  if (normalizedCurrent && !seen.has(normalizedCurrent)) {
    options.push(`<option value="${escape(normalizedCurrent)}" selected>${escape(assigneeDisplayName(normalizedCurrent, currentName))} · ${escape(normalizedCurrent)}</option>`);
  }
  return options.join('');
}

function toDateTimeLocalValue(value) {
  if (!value) return '';
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (num) => String(num).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  } catch {
    return '';
  }
}

function formatAdminDateTime(value) {
  if (!value) return '-';
  try {
    return new Date(value).toLocaleString('es-AR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  } catch {
    return String(value);
  }
}

function leadTypeLabel(type) {
  const map = {
    consignment: 'Consignación',
    scouting: 'Búsqueda personalizada',
    financing: 'Financiación',
    insurance: 'Seguros',
    peritaje: 'Peritaje',
    feedback: 'Sugerencia',
    application: 'Postulante',
  };
  return map[type] || 'Lead';
}

function leadContactName(type, item = {}) {
  if (type === 'consignment') return item.owner_name || '';
  if (type === 'feedback') return item.visitor_name || '';
  if (type === 'application') return item.full_name || '';
  return item.customer_name || '';
}

function leadPhone(type, item = {}) {
  if (type === 'consignment') return item.owner_phone || '';
  if (type === 'application') return item.phone || '';
  if (type === 'feedback') {
    const contact = String(item.visitor_contact || '');
    return contact.includes('@') ? '' : contact;
  }
  return item.phone || '';
}

function leadEmail(type, item = {}) {
  if (type === 'consignment') return item.owner_email || '';
  if (type === 'application') return item.email || '';
  if (type === 'feedback') {
    const contact = String(item.visitor_contact || '');
    return contact.includes('@') ? contact : '';
  }
  return item.email || '';
}

function leadVehicleText(type, item = {}) {
  if (type === 'consignment') return [item.brand, item.model, item.version].filter(Boolean).join(' ') || item.condition_summary || 'Vendé tu auto';
  if (type === 'scouting') return [item.brand, item.model, item.version].filter(Boolean).join(' ') || item.must_have || 'Búsqueda personalizada';
  if (type === 'financing') return item.vehicle_title || item.operation_context || 'Financiación';
  if (type === 'insurance') return item.vehicle_title || [item.vehicle_brand, item.vehicle_model].filter(Boolean).join(' ') || 'Seguro automotor';
  if (type === 'peritaje') return [item.vehicle_brand, item.vehicle_model, item.vehicle_year].filter(Boolean).join(' ') || item.vehicle_reference || 'Peritaje';
  if (type === 'feedback') return item.source_title || item.message || 'Sugerencia web';
  if (type === 'application') return item.position || 'Vendedor/a con experiencia';
  return '';
}

function leadOriginText(type, item = {}) {
  return item.origin || item.source_page || item.source || leadTypeLabel(type);
}

function normalizeWhatsAppNumber(value = '') {
  let digits = String(value || '').replace(/\D+/g, '');
  digits = digits.replace(/^0+/, '');
  if (!digits) return '';
  if (digits.startsWith('54')) return digits;
  if (digits.length >= 8 && digits.length <= 11) return `549${digits}`;
  return digits;
}

function leadWhatsAppHref(type, item = {}) {
  const phone = normalizeWhatsAppNumber(leadPhone(type, item));
  if (!phone) return '';
  const name = leadContactName(type, item) || 'Hola';
  const service = leadTypeLabel(type).toLowerCase();
  const message = `Hola ${name}, soy de RG Cars TDF. Recibimos tu consulta sobre ${service}. Te escribo para ayudarte.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function leadCommercialStatus(type, item = {}) {
  if (type === 'application') {
    const status = String(item.status || 'new').toLowerCase();
    const map = {
      new: { label: 'Nuevo', className: 'is-hidden', rank: 0 },
      review: { label: 'En revisión', className: 'is-reserved', rank: 1 },
      interview: { label: 'Entrevista', className: 'is-reserved', rank: 1 },
      rejected: { label: 'Descartado', className: 'is-sold', rank: 2 },
      hired: { label: 'Contratado', className: 'is-available', rank: 2 },
    };
    return map[status] || map.new;
  }
  const stage = String(item.crm_stage || 'lead').toLowerCase();
  const status = String(item.status || defaultLeadStatus(type)).toLowerCase();
  if (status === 'archived') return { label: 'Archivado', className: 'is-hidden', rank: 3 };
  if (stage === 'won' || ['done', 'completed'].includes(status)) return { label: 'Cerrado ganado', className: 'is-available', rank: 2 };
  if (stage === 'lost' || ['rejected', 'closed', 'archived'].includes(status)) return { label: 'Cerrado perdido', className: 'is-sold', rank: 2 };
  if (['contacted', 'quoted', 'sent_to_entity', 'scheduled'].includes(status)) return { label: 'Contactado', className: 'is-reserved', rank: 1 };
  if (['paused'].includes(status) || item.follow_up_at) return { label: 'Esperando respuesta', className: 'is-reserved', rank: 1 };
  if (['opportunity', 'proposal', 'negotiation'].includes(stage) || ['review', 'approved', 'prequalified'].includes(status)) return { label: 'En gestión', className: 'is-reserved', rank: 1 };
  return { label: 'Nuevo', className: 'is-hidden', rank: 0 };
}

function leadQuickActionsHTML(type, item = {}) {
  const id = item.id;
  const email = leadEmail(type, item);
  const waHref = leadWhatsAppHref(type, item);
  return `
    <div class="lead-quick-actions">
      ${waHref ? `<a class="btn btn-ghost" href="${escape(waHref)}" data-lead-contact="${type}" data-id="${id}" target="_blank" rel="noreferrer">WhatsApp</a>` : ''}
      ${email ? `<a class="btn btn-ghost" href="mailto:${escape(email)}" data-lead-contact="${type}" data-id="${id}">Email</a>` : ''}
      <button type="button" class="btn btn-ghost" data-lead-copy="${type}" data-id="${id}">Copiar datos</button>
      <button type="button" class="btn btn-ghost" data-lead-toggle="${type}" data-id="${id}">Detalle</button>
      <button type="button" class="btn btn-soft" data-lead-archive="${type}" data-id="${id}">Archivar</button>
    </div>
  `;
}

function noteActionsHTML(type, item) {
  const id = item.id;
  const currentStatus = item.status || defaultLeadStatus(type);
  const currentStage = item.crm_stage || 'lead';
  const notes = item.admin_notes || '';
  const assigneeEmail = normalizeEmail(item.assigned_to_email || '');
  const assigneeName = item.assigned_to_name || '';
  const priority = item.lead_priority || 'normal';
  const nextAction = item.next_action || '';
  const followUpAt = item.follow_up_at || '';
  const validity = item.lead_validity || 'pending';
  const lossReason = item.loss_reason || '';
  const visitScheduledAt = item.visit_scheduled_at || '';
  const visitCompletedAt = item.visit_completed_at || '';
  return `
    <div class="lead-admin-box">
      <div class="lead-admin-grid lead-admin-grid--triple">
        <label class="field">
          <span>Etapa comercial</span>
          <select class="select lead-inline-select" data-lead-stage-type="${type}" data-id="${id}">
            ${window.RGShared.leadStageOptions(currentStage)}
          </select>
        </label>
        <label class="field">
          <span>Estado operativo</span>
          <select class="select lead-inline-select" data-lead-status-type="${type}" data-id="${id}">
            ${statusOptions(type, currentStatus)}
          </select>
        </label>
        <label class="field">
          <span>Vendedor asignado</span>
          <select class="select lead-inline-select" data-lead-assignee="${type}" data-id="${id}">
            ${leadAssigneeOptions(assigneeEmail, assigneeName)}
          </select>
        </label>
        <label class="field">
          <span>Prioridad</span>
          <select class="select lead-inline-select" data-lead-priority="${type}" data-id="${id}">
            ${leadPriorityOptions(priority)}
          </select>
        </label>
        <label class="field">
          <span>Próxima acción</span>
          <input class="input lead-inline-input" data-lead-next-action="${type}" data-id="${id}" value="${escape(nextAction)}" placeholder="Ej: llamar, enviar propuesta, pedir documentación" />
        </label>
        <label class="field">
          <span>Fecha de seguimiento</span>
          <input class="input lead-inline-input" type="datetime-local" data-lead-follow-up="${type}" data-id="${id}" value="${escape(toDateTimeLocalValue(followUpAt))}" />
        </label>
        <label class="field">
          <span>Calidad del lead</span>
          <select class="select lead-inline-select" data-lead-validity="${type}" data-id="${id}">
            <option value="pending" ${validity === 'pending' ? 'selected' : ''}>Pendiente de validar</option>
            <option value="valid" ${validity === 'valid' ? 'selected' : ''}>Válido</option>
            <option value="qualified" ${validity === 'qualified' ? 'selected' : ''}>Calificado</option>
            <option value="disqualified" ${validity === 'disqualified' ? 'selected' : ''}>Descalificado</option>
          </select>
        </label>
        <label class="field">
          <span>Visita / prueba agendada</span>
          <input class="input lead-inline-input" type="datetime-local" data-lead-visit-scheduled="${type}" data-id="${id}" value="${escape(toDateTimeLocalValue(visitScheduledAt))}" />
        </label>
        <label class="field">
          <span>Visita / prueba realizada</span>
          <input class="input lead-inline-input" type="datetime-local" data-lead-visit-completed="${type}" data-id="${id}" value="${escape(toDateTimeLocalValue(visitCompletedAt))}" />
        </label>
        <label class="field">
          <span>Motivo de pérdida o descalificación</span>
          <input class="input lead-inline-input" data-lead-loss-reason="${type}" data-id="${id}" value="${escape(lossReason)}" placeholder="Obligatorio al perder o descalificar" />
        </label>
      </div>
      <p class="field-help">Primera respuesta: ${escape(item.first_response_at ? formatAdminDateTime(item.first_response_at) : 'Todavía no registrada. Se marca al abrir WhatsApp o email desde el panel.')}</p>
      <textarea class="textarea lead-inline-notes" rows="4" data-lead-notes="${type}" data-id="${id}" placeholder="Notas internas y próximos pasos">${escape(notes)}</textarea>
      <div class="lead-admin-row lead-admin-row--split">
        <div class="lead-admin-row__main-actions">
          <button type="button" class="btn btn-soft" data-lead-save="${type}" data-id="${id}">Guardar cambios</button>
          <button type="button" class="btn btn-ghost" data-lead-download="${type}" data-id="${id}">Ficha imprimible</button>
        </div>
        <button type="button" class="btn btn-danger" data-lead-delete="${type}" data-id="${id}">Eliminar lead</button>
      </div>
    </div>
  `;
}

function historyItemTitle(entry) {
  const stageChanged = (entry.previous_stage || 'lead') !== (entry.next_stage || 'lead');
  const statusChanged = (entry.previous_status || '') !== (entry.next_status || '');
  const notesChanged = (entry.previous_notes || '') !== (entry.next_notes || '');
  const assigneeChanged = normalizeEmail(entry.previous_assignee_email || '') !== normalizeEmail(entry.next_assignee_email || '');
  const priorityChanged = (entry.previous_priority || 'normal') !== (entry.next_priority || 'normal');
  const nextActionChanged = (entry.previous_next_action || '') !== (entry.next_next_action || '');
  const followUpChanged = (entry.previous_follow_up_at || '') !== (entry.next_follow_up_at || '');
  if (entry.action_type === 'opened') return 'Abrió el lead';
  if (entry.action_type === 'created') return 'Lead recibido';
  if (entry.action_type === 'deleted') return 'Eliminó el lead';
  if (assigneeChanged && !stageChanged && !statusChanged && !notesChanged && !priorityChanged && !nextActionChanged && !followUpChanged) {
    return `Asignó a ${assigneeDisplayName(entry.next_assignee_email, entry.next_assignee_name)}`;
  }
  if (priorityChanged && !stageChanged && !statusChanged && !notesChanged && !assigneeChanged && !nextActionChanged && !followUpChanged) {
    return `Cambió prioridad a ${leadPriorityLabel(entry.next_priority || 'normal')}`;
  }
  if (stageChanged && !statusChanged && !notesChanged && !assigneeChanged && !priorityChanged && !nextActionChanged && !followUpChanged) return `Cambió etapa a ${window.RGShared.leadStageLabel(entry.next_stage || 'lead')}`;
  if (statusChanged && !stageChanged && !notesChanged && !assigneeChanged && !priorityChanged && !nextActionChanged && !followUpChanged) return `Cambió estado a ${window.RGShared.leadStatusLabel(entry.lead_type, entry.next_status || defaultLeadStatus(entry.lead_type))}`;
  if (nextActionChanged && !stageChanged && !statusChanged && !notesChanged && !assigneeChanged && !priorityChanged && !followUpChanged) return 'Actualizó la próxima acción';
  if (followUpChanged && !stageChanged && !statusChanged && !notesChanged && !assigneeChanged && !priorityChanged && !nextActionChanged) return 'Actualizó la fecha de seguimiento';
  if (notesChanged && !stageChanged && !statusChanged && !assigneeChanged && !priorityChanged && !nextActionChanged && !followUpChanged) return 'Actualizó notas internas';
  return 'Actualizó el lead';
}

function historyItemDetails(entry) {
  const rows = [];
  const prevStage = entry.previous_stage || 'lead';
  const nextStage = entry.next_stage || 'lead';
  const prevStatus = entry.previous_status || '';
  const nextStatus = entry.next_status || '';
  const prevNotes = entry.previous_notes || '';
  const nextNotes = entry.next_notes || '';
  const prevAssignee = normalizeEmail(entry.previous_assignee_email || '');
  const nextAssignee = normalizeEmail(entry.next_assignee_email || '');
  const prevPriority = entry.previous_priority || 'normal';
  const nextPriority = entry.next_priority || 'normal';
  const prevNextAction = entry.previous_next_action || '';
  const nextNextAction = entry.next_next_action || '';
  const prevFollowUp = entry.previous_follow_up_at || '';
  const nextFollowUp = entry.next_follow_up_at || '';

  if (prevStage !== nextStage) {
    rows.push(`<div><strong>Etapa</strong><span>${escape(window.RGShared.leadStageLabel(prevStage))} → ${escape(window.RGShared.leadStageLabel(nextStage))}</span></div>`);
  }
  if (prevStatus !== nextStatus) {
    rows.push(`<div><strong>Estado</strong><span>${escape(window.RGShared.leadStatusLabel(entry.lead_type, prevStatus || defaultLeadStatus(entry.lead_type)))} → ${escape(window.RGShared.leadStatusLabel(entry.lead_type, nextStatus || defaultLeadStatus(entry.lead_type)))}</span></div>`);
  }
  if (prevAssignee !== nextAssignee) {
    rows.push(`<div><strong>Asignación</strong><span>${escape(assigneeDisplayName(prevAssignee, entry.previous_assignee_name))} → ${escape(assigneeDisplayName(nextAssignee, entry.next_assignee_name))}</span></div>`);
  }
  if (prevPriority !== nextPriority) {
    rows.push(`<div><strong>Prioridad</strong><span>${escape(leadPriorityLabel(prevPriority))} → ${escape(leadPriorityLabel(nextPriority))}</span></div>`);
  }
  if (prevNextAction !== nextNextAction) {
    rows.push(`<div><strong>Próxima acción</strong><span>${escape(nextNextAction || 'Sin próxima acción')}</span></div>`);
  }
  if (prevFollowUp !== nextFollowUp) {
    rows.push(`<div><strong>Seguimiento</strong><span>${escape(nextFollowUp ? formatAdminDateTime(nextFollowUp) : 'Sin fecha')}</span></div>`);
  }
  if (prevNotes !== nextNotes) {
    rows.push(`<div><strong>Notas</strong><span>${escape(nextNotes || 'Sin notas internas')}</span></div>`);
  }
  if (entry.message) {
    rows.push(`<div><strong>Detalle</strong><span>${escape(entry.message)}</span></div>`);
  }
  return rows.length ? `<div class="lead-history-deltas">${rows.join('')}</div>` : '';
}

function leadHistoryHeadline(entry) {
  return historyItemTitle(entry);
}

function leadHistoryDetail(entry) {
  return historyItemDetails(entry);
}

function leadHistoryHTML(type, id) {
  if (state.historyMissing) {
    return '<div class="lead-history-empty"><strong>Historial pendiente de SQL</strong><span>Ejecutá el patch incluido para activar trazabilidad por usuario.</span></div>';
  }

  const bucket = state.leadHistory[leadKey(type, id)];
  if (!bucket || bucket.loading) {
    return '<div class="lead-history-empty"><strong>Cargando historial…</strong><span>Consultando movimientos registrados para este lead.</span></div>';
  }
  if (bucket.error) {
    return `<div class="lead-history-empty"><strong>No se pudo cargar</strong><span>${escape(bucket.error)}</span></div>`;
  }
  const items = bucket.items || [];
  if (!items.length) {
    return '<div class="lead-history-empty"><strong>Sin actividad todavía</strong><span>Los próximos cambios de estado, etapa, notas y aperturas van a quedar registrados acá.</span></div>';
  }
  return `
    <ol class="lead-history-list">
      ${items.map((entry) => `
        <li class="lead-history-item">
          <div class="lead-history-item__head">
            <strong>${escape(historyItemTitle(entry))}</strong>
            <span>${escape(entry.actor_name || entry.actor_email || 'Usuario RG Cars')} · ${escape(formatAdminDateTime(entry.created_at))}</span>
          </div>
          ${historyItemDetails(entry)}
        </li>
      `).join('')}
    </ol>
  `;
}

async function loadLeadHistory(type, id, { force = false } = {}) {
  if (state.historyMissing) return [];
  const key = leadKey(type, id);
  const current = state.leadHistory[key];
  if (!force && current?.loaded) return current.items || [];

  state.leadHistory[key] = {
    loaded: false,
    loading: true,
    error: '',
    items: current?.items || [],
  };
  renderLeads();

  const { data, error } = await sb
    .from('lead_activity_log')
    .select('*')
    .eq('lead_type', type)
    .eq('lead_id', id)
    .order('created_at', { ascending: false });

  if (error) {
    if (isSchemaMissingError(error, 'lead_activity_log')) {
      state.historyMissing = true;
      state.leadHistory[key] = { loaded: true, loading: false, error: '', items: [] };
      renderLeads();
      return [];
    }
    state.leadHistory[key] = { loaded: true, loading: false, error: error.message || 'No se pudo cargar el historial.', items: [] };
    renderLeads();
    return [];
  }

  state.leadHistory[key] = { loaded: true, loading: false, error: '', items: data || [] };
  renderLeads();
  return data || [];
}

async function logLeadOpened(type, id) {
  if (state.historyMissing) return;
  const user = state.session?.user || null;
  const payload = {
    lead_type: type,
    lead_id: id,
    action_type: 'opened',
    actor_user_id: user?.id || null,
    actor_email: normalizeEmail(user?.email || ''),
    actor_name: currentUserDisplayName(),
    message: 'Abrió el lead desde el backoffice.',
    metadata: {
      source_view: state.currentView,
      source_tab: state.currentLeadTab,
    },
  };
  const { error } = await sb.from('lead_activity_log').insert(payload);
  if (error) {
    if (isSchemaMissingError(error, 'lead_activity_log')) {
      state.historyMissing = true;
      renderLeads();
      return;
    }
    console.warn('No se pudo registrar la apertura del lead:', error.message || error);
  }
}

async function toggleLead(type, id) {
  const key = leadKey(type, id);
  if (state.openLeadKeys[key]) {
    delete state.openLeadKeys[key];
    renderLeads();
    return;
  }

  state.openLeadKeys[key] = true;
  renderLeads();
  await logLeadOpened(type, id);
  await loadLeadHistory(type, id, { force: true });
}

function leadCardShell({ type, item, title, subtitle, statusLabel, statusClass, previewHtml = '', mainHtml = '', mediaHtml = '' }) {
  const id = item.id;
  const key = leadKey(type, id);
  const isOpen = !!state.openLeadKeys[key];
  const stage = item.crm_stage || 'lead';
  const commercialStatus = leadCommercialStatus(type, item);
  const assigneeEmail = normalizeEmail(item.assigned_to_email || '');
  const firstTouch = item.first_touch || {};
  const lastTouch = item.last_touch || {};
  const attributionHtml = `
    <section class="lead-admin-box">
      <strong>Recorrido y atribución</strong>
      <div class="lead-history-deltas">
        <div><strong>Primera interacción</strong><span>${escape([firstTouch.utm_source || 'direct', firstTouch.utm_medium, firstTouch.utm_campaign].filter(Boolean).join(' · '))}</span></div>
        <div><strong>Última interacción</strong><span>${escape([lastTouch.utm_source || firstTouch.utm_source || 'direct', lastTouch.utm_medium, lastTouch.utm_campaign].filter(Boolean).join(' · '))}</span></div>
        <div><strong>Landing</strong><span>${escape(item.landing_url || firstTouch.url || '-')}</span></div>
        <div><strong>Conversión</strong><span>${escape(item.conversion_url || lastTouch.url || '-')}</span></div>
        <div><strong>Sesión / vehículo</strong><span>${escape([item.session_key, item.vehicle_id || lastTouch.vehicle_id].filter(Boolean).join(' · ') || '-')}</span></div>
      </div>
    </section>`;
  const crmMetaHtml = `
    <div class="lead-meta lead-meta--crm">
      <span>Tipo: ${escape(leadTypeLabel(type))}</span>
      <span>Prioridad: ${escape(leadPriorityLabel(item.lead_priority || 'normal'))}</span>
      <span>${escape(assigneeEmail ? `Asignado a ${assigneeDisplayName(assigneeEmail, item.assigned_to_name)}` : 'Sin asignar')}</span>
      <span>${escape(item.follow_up_at ? `Seguimiento ${formatAdminDateTime(item.follow_up_at)}` : 'Sin seguimiento')}</span>
      <span>Origen: ${escape(leadOriginText(type, item))}</span>
    </div>
  `;

  return `
    <article class="lead-card lead-card-full ${isOpen ? 'is-open' : ''}">
      ${mediaHtml ? `<div class="lead-card-media">${mediaHtml}</div>` : ''}
      <div class="lead-card-body">
        <div class="lead-card-head lead-card-head--crm">
          <div>
            <div class="lead-pill-row">
              <span class="status-pill is-inline ${commercialStatus.className}">${escape(commercialStatus.label)}</span>
              <span class="status-pill is-inline is-reserved">${escape(leadTypeLabel(type))}</span>
              <span class="status-pill is-inline ${window.RGShared.leadStageClass(stage)}">${escape(window.RGShared.leadStageLabel(stage))}</span>
              <span class="status-pill is-inline ${statusClass}">${escape(statusLabel)}</span>
            </div>
            <h3>${title}</h3>
            <p>${subtitle}</p>
            ${crmMetaHtml}
          </div>
          <button type="button" class="btn btn-soft lead-toggle-btn" data-lead-toggle="${type}" data-id="${id}" aria-expanded="${isOpen ? 'true' : 'false'}">${isOpen ? 'Cerrar lead' : 'Abrir lead'}</button>
        </div>
        ${leadQuickActionsHTML(type, item)}
        ${isOpen ? `
          <div class="lead-detail-grid">
            <div class="lead-detail-main">
              ${previewHtml}
              ${mainHtml}
              ${attributionHtml}
            </div>
            <aside class="lead-history-card">
              <div class="lead-history-head">
                <span class="eyebrow">Timeline</span>
                <strong>Actividad del lead</strong>
              </div>
              ${leadHistoryHTML(type, id)}
            </aside>
          </div>
        ` : `<div class="lead-preview-wrap">${previewHtml}</div>`}
      </div>
    </article>
  `;
}

function consignmentCardHTML(item) {
  const photos = Array.isArray(item.consignment_lead_photos) ? item.consignment_lead_photos : [];
  const cover = photos.find((photo) => photo.is_cover) || photos[0];
  const priceRange = [
    item.min_acceptable_price ? `mín. ${window.RGShared.formatPrice(item.min_acceptable_price)}` : '',
    item.expected_price ? `ideal ${window.RGShared.formatPrice(item.expected_price)}` : '',
    item.max_expected_price ? `techo ${window.RGShared.formatPrice(item.max_expected_price)}` : '',
  ].filter(Boolean).join(' · ');
  const previewHtml = `
    <div class="lead-meta">
      <span>${escape(item.year || '-')}</span>
      <span>${window.RGShared.formatKm(item.km)}</span>
      <span>${escape(window.RGShared.categoryLabel(item.category))}</span>
      <span>${escape(item.plate || '-')}</span>
    </div>
    <p class="lead-copy lead-copy--preview"><strong>Precio:</strong> ${escape(priceRange || 'Sin rango económico')}</p>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.condition_summary || 'Sin resumen cargado.')}</p>
    <div class="table-actions">
      <a class="btn btn-ghost" href="mailto:${escape(item.owner_email || '')}">Email</a>
      <a class="btn btn-ghost" href="https://wa.me/${String(item.owner_phone || '').replace(/\D+/g, '')}" target="_blank" rel="noreferrer">WhatsApp</a>
    </div>
    ${noteActionsHTML('consignment', item)}
    ${photos.length > 1 ? `<div class="lead-gallery">${photos.map((photo) => `<a href="${photo.public_url}" target="_blank" rel="noreferrer"><img src="${photo.public_url}" alt="Foto lead" loading="lazy"></a>`).join('')}</div>` : ''}
  `;
  const mediaHtml = cover ? `<img src="${cover.public_url}" alt="${escape(item.brand)} ${escape(item.model)}" loading="lazy">` : '<div class="media-placeholder">Sin fotos</div>';
  return leadCardShell({
    type: 'consignment',
    item,
    title: escape([item.brand, item.model, item.version].filter(Boolean).join(' ')) || 'Consignación',
    subtitle: `${escape(item.owner_name || '')} · ${escape(item.owner_phone || '')} · ${escape(item.owner_email || '')}`,
    statusLabel: window.RGShared.leadStatusLabel('consignment', item.status || 'new'),
    statusClass: window.RGShared.leadStatusClass('consignment', item.status || 'new'),
    previewHtml,
    mainHtml,
    mediaHtml,
  });
}

function scoutingCardHTML(item) {
  const matches = leadMatchesCount(item.id);
  const serviceLabel = scoutingServiceLabel(item);
  const previewHtml = `
    <div class="lead-meta">
      <span>${escape(serviceLabel)}</span>
      <span>${escape(window.RGShared.categoryLabel(item.category))}</span>
      <span>${item.year_min || '-'} / ${item.year_max || '-'}</span>
      <span>${window.RGShared.formatPrice(item.price_min, item.currency)} - ${window.RGShared.formatPrice(item.price_max, item.currency)}</span>
      <span>${matches} match${matches === 1 ? '' : 'es'}</span>
    </div>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.must_have || item.notes || 'Sin observaciones adicionales.')}</p>
    <div class="table-actions">
      <a class="btn btn-ghost" href="mailto:${escape(item.email || '')}">Email</a>
      <a class="btn btn-ghost" href="https://wa.me/${String(item.phone || '').replace(/\D+/g, '')}" target="_blank" rel="noreferrer">WhatsApp</a>
    </div>
    ${noteActionsHTML('scouting', item)}
  `;
  return leadCardShell({
    type: 'scouting',
    item,
    title: escape([item.brand, item.model, item.version].filter(Boolean).join(' ')) || serviceLabel,
    subtitle: `${escape(item.customer_name || '')} · ${escape(item.phone || '')} · ${escape(item.email || '')}`,
    statusLabel: window.RGShared.leadStatusLabel('scouting', item.status || 'active'),
    statusClass: window.RGShared.leadStatusClass('scouting', item.status || 'active'),
    previewHtml,
    mainHtml,
  });
}

function financingCardHTML(item) {
  const previewHtml = `
    <div class="lead-meta lead-meta-grid">
      <span><strong>Entidad:</strong> ${escape(item.entity || '-')}</span>
      <span><strong>Línea:</strong> ${escape(item.profile_code || '-')}</span>
      <span><strong>A financiar:</strong> ${window.RGShared.formatPrice(item.requested_amount)}</span>
      <span><strong>Cuotas:</strong> ${escape(item.installments || '-')}</span>
      <span><strong>Cuota estimada:</strong> ${window.RGShared.formatPrice(item.estimated_monthly_payment)}</span>
      <span><strong>Localidad:</strong> ${escape(item.city || '-')}</span>
    </div>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.operation_context || item.notes || 'Sin observaciones adicionales.')}</p>
    <div class="table-actions">
      ${item.email ? `<a class="btn btn-ghost" href="mailto:${escape(item.email)}">Email</a>` : ''}
      ${item.phone ? `<a class="btn btn-ghost" href="https://wa.me/${String(item.phone || '').replace(/\D+/g, '')}" target="_blank" rel="noreferrer">WhatsApp</a>` : ''}
      ${item.vehicle_id ? `<a class="btn btn-ghost" href="../vehicle.html?id=${item.vehicle_id}" target="_blank" rel="noreferrer">Ver unidad</a>` : ''}
    </div>
    ${noteActionsHTML('financing', item)}
  `;
  return leadCardShell({
    type: 'financing',
    item,
    title: escape(item.vehicle_title || 'Simulación de financiación'),
    subtitle: `${escape(item.customer_name || '')} · ${escape(item.phone || 'Sin celular')} · ${escape(item.email || 'Sin email')} · ${escape(item.cuil || '')}`,
    statusLabel: window.RGShared.leadStatusLabel('financing', item.status || 'new'),
    statusClass: window.RGShared.leadStatusClass('financing', item.status || 'new'),
    previewHtml,
    mainHtml,
  });
}

function insuranceCardHTML(item) {
  const previewHtml = `
    <div class="lead-meta lead-meta-grid">
      <span><strong>Cobertura:</strong> ${escape(item.coverage_type || '-')}</span>
      <span><strong>Uso:</strong> ${escape(item.use_type || '-')}</span>
      <span><strong>Preferencia:</strong> ${escape(item.insurer_preference || '-')}</span>
      <span><strong>Patente:</strong> ${escape(item.plate || '-')}</span>
      <span><strong>Valor a asegurar:</strong> ${window.RGShared.formatPrice(item.insured_amount)}</span>
      <span><strong>Financiación:</strong> ${item.needs_financing ? 'Sí' : 'No'}</span>
    </div>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.notes || 'Sin observaciones adicionales.')}</p>
    <div class="table-actions">
      <a class="btn btn-ghost" href="mailto:${escape(item.email || '')}">Email</a>
      <a class="btn btn-ghost" href="https://wa.me/${String(item.phone || '').replace(/\D+/g, '')}" target="_blank" rel="noreferrer">WhatsApp</a>
      ${item.vehicle_id ? `<a class="btn btn-ghost" href="../vehicle.html?id=${item.vehicle_id}" target="_blank" rel="noreferrer">Ver unidad</a>` : ''}
    </div>
    ${noteActionsHTML('insurance', item)}
  `;
  return leadCardShell({
    type: 'insurance',
    item,
    title: escape(item.vehicle_title || 'Pre-cotización de seguro'),
    subtitle: `${escape(item.customer_name || '')} · ${escape(item.phone || '')} · ${escape(item.email || '')} · ${escape(item.cuil || '')}`,
    statusLabel: window.RGShared.leadStatusLabel('insurance', item.status || 'new'),
    statusClass: window.RGShared.leadStatusClass('insurance', item.status || 'new'),
    previewHtml,
    mainHtml,
  });
}

function peritajeCardHTML(item) {
  const previewHtml = `
    <div class="lead-meta lead-meta-grid">
      <span><strong>Fecha:</strong> ${escape(item.appointment_date || '-')}</span>
      <span><strong>Horario:</strong> ${escape(item.appointment_time || '-')}</span>
      <span><strong>Ciudad:</strong> ${escape(item.city || '-')}</span>
      <span><strong>Patente:</strong> ${escape(item.plate || '-')}</span>
      <span><strong>Km:</strong> ${item.km ? window.RGShared.formatKm(item.km) : '-'}</span>
      <span><strong>Motivo:</strong> ${escape(item.inspection_reason || '-')}</span>
    </div>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.notes || 'Sin observaciones adicionales.')}</p>
    <div class="table-actions">
      ${item.email ? `<a class="btn btn-ghost" href="mailto:${escape(item.email)}">Email</a>` : ''}
      ${item.phone ? `<a class="btn btn-ghost" href="https://wa.me/${String(item.phone || '').replace(/\D+/g, '')}" target="_blank" rel="noreferrer">WhatsApp</a>` : ''}
      ${item.vehicle_id ? `<a class="btn btn-ghost" href="../vehicle.html?id=${item.vehicle_id}" target="_blank" rel="noreferrer">Ver unidad</a>` : ''}
    </div>
    ${noteActionsHTML('peritaje', item)}
  `;
  return leadCardShell({
    type: 'peritaje',
    item,
    title: escape([item.vehicle_brand, item.vehicle_model, item.vehicle_year].filter(Boolean).join(' ') || 'Solicitud de peritaje'),
    subtitle: `${escape(item.customer_name || '')} · ${escape(item.phone || 'Sin celular')} · ${escape(item.email || 'Sin email')}`,
    statusLabel: window.RGShared.leadStatusLabel('peritaje', item.status || 'new'),
    statusClass: window.RGShared.leadStatusClass('peritaje', item.status || 'new'),
    previewHtml,
    mainHtml,
  });
}

function feedbackCardHTML(item) {
  const pageLabelMap = {
    home: 'Home',
    vehicle: 'Ficha de vehículo',
    financing: 'Financiación',
    insurance: 'Seguros',
    search: 'Búsqueda personalizada',
    consignment: 'Vendé tu auto',
  };
  const pageLabel = pageLabelMap[item.source_page] || item.source_page || '-';
  const previewHtml = `
    <div class="lead-meta lead-meta-grid">
      <span><strong>Página:</strong> ${escape(pageLabel)}</span>
      <span><strong>Fecha:</strong> ${item.created_at ? formatAdminDateTime(item.created_at) : '-'}</span>
      <span><strong>Título:</strong> ${escape(item.source_title || '-')}</span>
    </div>
  `;
  const mainHtml = `
    <p class="lead-copy">${escape(item.message || 'Sin mensaje.')}</p>
    <div class="table-actions">
      ${item.source_url ? `<a class="btn btn-ghost" href="${escape(item.source_url)}" target="_blank" rel="noreferrer">Abrir página</a>` : ''}
    </div>
    ${noteActionsHTML('feedback', item)}
  `;
  return leadCardShell({
    type: 'feedback',
    item,
    title: `Sugerencia desde ${escape(pageLabel)}`,
    subtitle: `${escape(item.visitor_name || 'Anónimo')} · ${escape(item.visitor_contact || 'Sin contacto')}`,
    statusLabel: window.RGShared.leadStatusLabel('feedback', item.status || 'new'),
    statusClass: window.RGShared.leadStatusClass('feedback', item.status || 'new'),
    previewHtml,
    mainHtml,
  });
}

function applicationStatusMeta(value = 'new') {
  const map = {
    new: { label: 'Nuevo', className: 'is-hidden' },
    review: { label: 'En revisión', className: 'is-reserved' },
    interview: { label: 'Entrevista', className: 'is-reserved' },
    rejected: { label: 'Descartado', className: 'is-sold' },
    hired: { label: 'Contratado', className: 'is-available' },
  };
  return map[String(value || 'new')] || map.new;
}

function applicationStatusOptions(current = 'new') {
  return [
    ['new', 'Nuevo'],
    ['review', 'En revisión'],
    ['interview', 'Entrevista'],
    ['rejected', 'Descartado'],
    ['hired', 'Contratado'],
  ].map(([value, label]) => `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`).join('');
}

function applicantFitClass(score) {
  const value = Number(score || 0);
  if (value >= 85) return 'is-very-high';
  if (value >= 70) return 'is-high';
  if (value >= 50) return 'is-medium';
  return 'is-initial';
}

function applicantYesNo(value) {
  return value === true ? 'Sí' : 'No';
}

function applicantCardHTML(item) {
  const id = String(item.id || '');
  const key = leadKey('application', id);
  const isOpen = !!state.openLeadKeys[key];
  const score = Math.max(0, Math.min(100, Number(item.fit_score || 0)));
  const status = applicationStatusMeta(item.status);
  const breakdown = Array.isArray(item.fit_breakdown) ? item.fit_breakdown : [];
  const phone = normalizeWhatsAppNumber(item.phone || '');
  const whatsappMessage = `Hola ${item.full_name || ''}, soy de RG Cars TDF. Recibimos tu postulación para vendedor/a y quería conversar sobre tu perfil.`;
  const whatsappUrl = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage)}` : '';
  const scoreRows = breakdown.map((criterion) => {
    const points = Number(criterion.points || 0);
    const max = Math.max(1, Number(criterion.max || 1));
    const width = Math.max(0, Math.min(100, Math.round((points / max) * 100)));
    return `
      <div class="applicant-score-row">
        <div><span>${escape(criterion.label || '')}</span><strong>${points}/${max}</strong></div>
        <span class="applicant-score-row__track"><span style="width:${width}%"></span></span>
      </div>`;
  }).join('');

  return `
    <article class="lead-card lead-card-full applicant-card ${isOpen ? 'is-open' : ''}">
      <div class="lead-card-body">
        <div class="applicant-card__head">
          <div class="applicant-score ${applicantFitClass(score)}" style="--applicant-score:${score}" aria-label="Afinidad ${score} de 100">
            <div><strong>${score}</strong><span>/100</span></div>
          </div>
          <div class="applicant-card__identity">
            <div class="lead-pill-row">
              <span class="status-pill is-inline ${status.className}">${escape(status.label)}</span>
              <span class="status-pill is-inline ${applicantFitClass(score)}">Afinidad ${escape(item.fit_label || 'Inicial')}</span>
              ${item.automotive_sales_experience ? '<span class="status-pill is-inline is-available">Experiencia automotriz</span>' : ''}
            </div>
            <h3>${escape(item.full_name || 'Postulante sin nombre')}</h3>
            <p>${escape(item.phone || 'Sin teléfono')} · ${escape(item.email || 'Sin email')} · ${formatAdminDateTime(item.created_at)}</p>
          </div>
          <button type="button" class="btn btn-soft lead-toggle-btn" data-applicant-toggle="${escape(id)}" aria-expanded="${isOpen ? 'true' : 'false'}">${isOpen ? 'Cerrar ficha' : 'Revisar perfil'}</button>
        </div>

        <div class="lead-meta applicant-card__summary">
          <span><strong>${Number(item.sales_experience_years || 0)}</strong> años en ventas</span>
          <span>Experiencia automotriz: <strong>${applicantYesNo(item.automotive_sales_experience)}</strong></span>
          <span>Carnet: <strong>Sí</strong></span>
        </div>

        <div class="lead-quick-actions">
          ${whatsappUrl ? `<a class="btn btn-ghost" href="${escape(whatsappUrl)}" target="_blank" rel="noreferrer">WhatsApp</a>` : ''}
          ${item.email ? `<a class="btn btn-ghost" href="mailto:${escape(item.email)}">Email</a>` : ''}
          <button type="button" class="btn btn-ghost" data-lead-copy="application" data-id="${escape(id)}">Copiar datos</button>
          <button type="button" class="btn btn-primary" data-applicant-download="${escape(id)}" data-applicant-name="${escape(item.full_name || 'postulante')}" ${item.cv_available ? '' : 'disabled'}>Descargar CV</button>
        </div>

        ${isOpen ? `
          <div class="applicant-detail-grid">
            <div class="applicant-detail-main">
              <section class="lead-admin-box applicant-section">
                <div class="applicant-section__head"><strong>Experiencia declarada</strong><span>Información para validar en entrevista</span></div>
                <p class="lead-copy">${escape(item.experience || 'Sin detalle de experiencia.')}</p>
              </section>
              <section class="lead-admin-box applicant-section">
                <div class="applicant-section__head"><strong>Datos de postulación</strong><span>No participan del puntaje automático</span></div>
                <div class="lead-history-deltas">
                  <div><strong>Edad</strong><span>${escape(item.age ?? '-')}</span></div>
                  <div><strong>Estado civil</strong><span>${escape(item.marital_status_label || '-')}</span></div>
                  <div><strong>Hijos</strong><span>${escape(item.children_count ?? '-')}</span></div>
                  <div><strong>Archivo</strong><span>${escape(item.cv_original_name || 'CV adjunto')}</span></div>
                </div>
              </section>
              <section class="lead-admin-box applicant-management">
                <div class="applicant-management__grid">
                  <label class="field"><span>Estado del postulante</span><select class="select" data-applicant-status="${escape(id)}">${applicationStatusOptions(item.status || 'new')}</select></label>
                  <label class="field applicant-management__notes"><span>Notas internas</span><textarea class="textarea" rows="4" data-applicant-notes="${escape(id)}" placeholder="Fortalezas, dudas y próximos pasos…">${escape(item.admin_notes || '')}</textarea></label>
                </div>
                <div class="applicant-management__actions"><button type="button" class="btn btn-soft" data-applicant-save="${escape(id)}">Guardar seguimiento</button></div>
              </section>
            </div>
            <aside class="applicant-score-detail">
              <span class="eyebrow">Ranking preliminar</span>
              <strong>${score}/100 · Afinidad ${escape(item.fit_label || 'Inicial')}</strong>
              <p>El puntaje ordena la revisión; no acepta ni descarta postulantes automáticamente.</p>
              <div class="applicant-score-list">${scoreRows}</div>
              <small>Edad, estado civil e hijos están excluidos del cálculo.</small>
            </aside>
          </div>
        ` : ''}
      </div>
    </article>`;
}

function matchesApplicantFitFilter(item) {
  const score = Number(item.fit_score || 0);
  const fit = state.applicantFilters.fit;
  if (fit === 'very_high' && score < 85) return false;
  if (fit === 'high' && score < 70) return false;
  if (fit === 'medium' && (score < 50 || score >= 70)) return false;
  if (fit === 'initial' && score >= 50) return false;
  if (state.applicantFilters.status && String(item.status || 'new') !== state.applicantFilters.status) return false;
  if (state.applicantFilters.automotive === 'yes' && item.automotive_sales_experience !== true) return false;
  if (state.applicantFilters.automotive === 'no' && item.automotive_sales_experience === true) return false;
  return true;
}

function filteredApplications() {
  const dateFrom = state.leadFilters.dateFrom;
  const dateTo = state.leadFilters.dateTo;
  return state.leads.applications.filter((item) => {
    const createdDay = String(item.created_at || '').slice(0, 10);
    if (dateFrom && (!createdDay || createdDay < dateFrom)) return false;
    if (dateTo && (!createdDay || createdDay > dateTo)) return false;
    if (!matchesApplicantFitFilter(item)) return false;
    if (!state.leadSearch) return true;
    const haystack = [
      item.full_name, item.email, item.phone, item.position, item.experience,
      item.fit_label, item.fit_score, item.status, item.admin_notes,
    ].join(' ').toLowerCase();
    return haystack.includes(state.leadSearch);
  }).sort((a, b) => {
    const scoreDiff = Number(b.fit_score || 0) - Number(a.fit_score || 0);
    if (scoreDiff) return scoreDiff;
    return (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0);
  });
}

function renderApplicationsPanel() {
  const panel = $('applicationsPanel');
  if (!panel) return;
  const rows = filteredApplications();
  const total = state.leads.applications.length;
  const highFit = state.leads.applications.filter((item) => Number(item.fit_score || 0) >= 70).length;
  const pending = state.leads.applications.filter((item) => ['new', 'review'].includes(item.status || 'new')).length;
  const header = `
    <section class="applicant-ranking-intro">
      <div><span class="eyebrow">Priorización automática</span><strong>Perfiles ordenados de mayor a menor afinidad</strong><p>El cálculo usa sólo años en ventas y experiencia automotriz. Sirve para ordenar la revisión, no para tomar la decisión final.</p></div>
      <div class="applicant-ranking-stats"><span><strong>${total}</strong> postulantes</span><span><strong>${highFit}</strong> afinidad alta</span><span><strong>${pending}</strong> pendientes</span></div>
    </section>`;
  if (state.applicationsError) {
    panel.innerHTML = `${header}<div class="empty-state"><strong>No pudimos cargar los postulantes.</strong><span>${escape(state.applicationsError)}</span></div>`;
    return;
  }
  panel.innerHTML = `${header}${rows.length
    ? rows.map(applicantCardHTML).join('')
    : '<div class="empty-state"><strong>Sin postulantes para mostrar.</strong><span>Aún no ingresaron postulaciones o no coinciden con los filtros.</span></div>'}`;
}

function matchesLeadFilters(type, item = {}) {
  const filters = state.leadFilters || {};
  const createdDay = String(leadCreatedAt(item) || '').slice(0, 10);
  if (filters.dateFrom && (!createdDay || createdDay < filters.dateFrom)) return false;
  if (filters.dateTo && (!createdDay || createdDay > filters.dateTo)) return false;
  if (type === 'application') return matchesApplicantFitFilter(item);
  if (filters.assignee && normalizeEmail(item.assigned_to_email || '') !== filters.assignee) return false;
  if (filters.stage && String(item.crm_stage || 'lead') !== filters.stage) return false;
  if (filters.campaign) {
    const campaignText = [leadOriginText(type, item), JSON.stringify(item.first_touch || {}), JSON.stringify(item.last_touch || {})].join(' ').toLowerCase();
    if (!campaignText.includes(filters.campaign)) return false;
  }
  if (filters.vehicle) {
    const vehicleText = [item.vehicle_id, leadVehicleText(type, item)].join(' ').toLowerCase();
    if (!vehicleText.includes(filters.vehicle)) return false;
  }
  return true;
}

function filterItems(items, fields, type) {
  return items.filter((item) => {
    if (!matchesLeadFilters(type, item)) return false;
    if (!state.leadSearch) return true;
    return fields.some((field) => String(item[field] || '').toLowerCase().includes(state.leadSearch));
  });
}

function renderPanel(panelId, items, renderer, emptyTitle, emptyCopy) {
  const panel = $(panelId);
  if (!panel) return;
  panel.innerHTML = items.length
    ? items.map(renderer).join('')
    : `<div class="empty-state"><strong>${emptyTitle}</strong><span>${emptyCopy}</span></div>`;
}

function allLeadRows() {
  return [
    ...state.leads.consignments,
    ...state.leads.scouting,
    ...state.leads.financing,
    ...state.leads.insurance,
    ...state.leads.peritaje,
    ...state.leads.feedback,
    ...state.leads.applications,
  ];
}

function allLeadEntries() {
  return [
    ...state.leads.consignments.map((item) => ({ type: 'consignment', item })),
    ...state.leads.scouting.map((item) => ({ type: 'scouting', item })),
    ...state.leads.financing.map((item) => ({ type: 'financing', item })),
    ...state.leads.insurance.map((item) => ({ type: 'insurance', item })),
    ...state.leads.peritaje.map((item) => ({ type: 'peritaje', item })),
    ...state.leads.feedback.map((item) => ({ type: 'feedback', item })),
    ...state.leads.applications.map((item) => ({ type: 'application', item })),
  ];
}

function leadCreatedAt(item = {}) {
  return item.created_at || item.matched_at || item.updated_at || item.notified_at || '';
}

function filterLeadEntries(entries) {
  return entries.filter(({ type, item }) => {
    if (!matchesLeadFilters(type, item)) return false;
    if (!state.leadSearch) return true;
    const haystack = [
      leadTypeLabel(type),
      leadContactName(type, item),
      leadPhone(type, item),
      leadEmail(type, item),
      leadVehicleText(type, item),
      leadOriginText(type, item),
      item.status,
      item.crm_stage,
      item.assigned_to_name,
      item.assigned_to_email,
      item.next_action,
      item.admin_notes,
      item.notes,
      item.message,
      item.cuil,
      item.plate,
      item.experience,
      item.fit_label,
      item.fit_score,
    ].join(' ').toLowerCase();
    return haystack.includes(state.leadSearch);
  });
}

function sortLeadEntries(entries) {
  return [...entries].sort((a, b) => {
    const statusDiff = leadCommercialStatus(a.type, a.item).rank - leadCommercialStatus(b.type, b.item).rank;
    if (statusDiff) return statusDiff;
    const aTime = new Date(leadCreatedAt(a.item)).getTime() || 0;
    const bTime = new Date(leadCreatedAt(b.item)).getTime() || 0;
    return bTime - aTime;
  });
}

function renderAllLeadPanel(entries) {
  const panel = $('allPanel');
  if (!panel) return;
  const rows = sortLeadEntries(filterLeadEntries(entries));
  panel.innerHTML = rows.length
    ? rows.map(({ type, item }) => {
      const renderers = {
        consignment: consignmentCardHTML,
        scouting: scoutingCardHTML,
        financing: financingCardHTML,
        insurance: insuranceCardHTML,
        peritaje: peritajeCardHTML,
        feedback: feedbackCardHTML,
        application: applicantCardHTML,
      };
      return renderers[type] ? renderers[type](item) : '';
    }).join('')
    : '<div class="empty-state"><strong>Sin leads para mostrar.</strong><span>No hay consultas cargadas o no coinciden con la búsqueda actual.</span></div>';
}

function leadStageCounts() {
  return allLeadRows().reduce((acc, item) => {
    const key = item.crm_stage || 'lead';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function renderLeadStats() {
  const wrap = $('leadStats');
  if (!wrap) return;
  const all = allLeadRows();
  const now = Date.now();
  const items = [
    ['Total', all.length],
    ['Válidos', all.filter((item) => ['valid', 'qualified'].includes(item.lead_validity)).length],
    ['Calificados', all.filter((item) => item.lead_validity === 'qualified').length],
    ['Ganados', all.filter((item) => item.crm_stage === 'won').length],
    ['Acciones vencidas', all.filter((item) => item.follow_up_at && new Date(item.follow_up_at).getTime() < now && !['won', 'lost'].includes(item.crm_stage)).length],
    ['Sin asignar', allLeadEntries().filter(({ type, item }) => type !== 'application' && !normalizeEmail(item.assigned_to_email || '')).length],
    ['Postulantes', state.leads.applications.length],
  ];
  wrap.innerHTML = items.map(([label, value]) => `<div class="admin-kpi-card admin-kpi-card--small"><strong>${value}</strong><span>${label}</span></div>`).join('');
}

function renderLeads() {
  const consignmentRows = filterItems(state.leads.consignments, ['owner_name', 'owner_phone', 'owner_email', 'brand', 'model', 'plate'], 'consignment');
  const scoutingRows = filterItems(state.leads.scouting, ['customer_name', 'phone', 'email', 'brand', 'model', 'version'], 'scouting');
  const financingRows = filterItems(state.leads.financing, ['customer_name', 'phone', 'email', 'cuil', 'vehicle_title', 'vehicle_brand', 'vehicle_model'], 'financing');
  const insuranceRows = filterItems(state.leads.insurance, ['customer_name', 'phone', 'email', 'cuil', 'vehicle_title', 'vehicle_brand', 'vehicle_model', 'plate'], 'insurance');
  const peritajeRows = filterItems(state.leads.peritaje, ['customer_name', 'phone', 'email', 'vehicle_brand', 'vehicle_model', 'plate'], 'peritaje');
  const feedbackRows = filterItems(state.leads.feedback, ['visitor_name', 'visitor_contact', 'message', 'source_page', 'source_title'], 'feedback');

  renderAllLeadPanel(allLeadEntries());
  renderPanel('consignmentPanel', consignmentRows, consignmentCardHTML, 'Sin leads de consignación.', 'Aún no hay fichas cargadas o no coinciden con la búsqueda actual.');
  renderPanel('scoutingPanel', scoutingRows, scoutingCardHTML, 'Sin búsquedas personalizadas.', 'Aún no hay búsquedas cargadas o no coinciden con la búsqueda actual.');
  renderPanel('financingPanel', financingRows, financingCardHTML, 'Sin leads de financiación.', 'Todavía no ingresaron simulaciones o no coinciden con la búsqueda actual.');
  renderPanel('insurancePanel', insuranceRows, insuranceCardHTML, 'Sin leads de seguros.', 'Todavía no ingresaron pre-cotizaciones o no coinciden con la búsqueda actual.');
  renderPanel('peritajePanel', peritajeRows, peritajeCardHTML, 'Sin leads de peritaje.', 'Todavía no ingresaron solicitudes de peritaje o no coinciden con la búsqueda actual.');
  renderPanel('feedbackPanel', feedbackRows, feedbackCardHTML, 'Sin sugerencias.', 'Todavía no ingresaron comentarios desde el sitio o no coinciden con la búsqueda actual.');
  renderApplicationsPanel();

  if ($('leadsMeta')) {
    const baseMeta = `${state.leads.consignments.length} consignaciones · ${state.leads.scouting.length} búsquedas · ${state.leads.financing.length} financiaciones · ${state.leads.insurance.length} seguros · ${state.leads.peritaje.length} peritajes · ${state.leads.feedback.length} sugerencias · ${state.leads.applications.length} postulantes.`;
    const warnings = [];
    if (state.historyMissing) warnings.push('Ejecutá el SQL de historial para activar la timeline por usuario.');
    if (state.crmStageMissing) warnings.push('La etapa comercial necesita el SQL CRM para guardarse.');
    $('leadsMeta').textContent = warnings.length ? `${baseMeta} ${warnings.join(' ')}` : baseMeta;
  }
  renderLeadStats();
  updateLeadBadge();
  setLeadTab(state.currentLeadTab);
  renderInsuranceStandalone();
  renderOverview();
}

function filteredLeadEntriesForExport() {
  const entries = filterLeadEntries(allLeadEntries());
  const scopedType = state.currentLeadTab === 'applications' ? 'application' : state.currentLeadTab;
  const scoped = scopedType === 'all' ? entries : entries.filter((entry) => entry.type === scopedType);
  return sortLeadEntries(scoped);
}

function csvCell(value) {
  let normalized = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@]/.test(normalized)) normalized = `'${normalized}`;
  return `"${normalized.replace(/"/g, '""')}"`;
}

function exportLeadsCsv() {
  const rows = filteredLeadEntriesForExport();
  const headers = ['id', 'servicio', 'creado', 'nombre', 'telefono', 'email', 'vehiculo', 'fuente', 'campaña', 'responsable', 'estado', 'etapa', 'calidad', 'primera_respuesta', 'proxima_accion', 'seguimiento', 'visita_agendada', 'visita_realizada', 'cierre', 'motivo_perdida', 'afinidad', 'anios_ventas', 'experiencia_automotriz'];
  const lines = [headers.map(csvCell).join(',')];
  rows.forEach(({ type, item }) => {
    const firstTouch = item.first_touch || {};
    lines.push([
      item.id, leadTypeLabel(type), leadCreatedAt(item), leadContactName(type, item), leadPhone(type, item), leadEmail(type, item),
      leadVehicleText(type, item), firstTouch.utm_source || leadOriginText(type, item), firstTouch.utm_campaign || '', item.assigned_to_email || '',
      item.status || '', item.crm_stage || 'lead', item.lead_validity || 'pending', item.first_response_at || '', item.next_action || '', item.follow_up_at || '',
      item.visit_scheduled_at || '', item.visit_completed_at || '', item.closed_at || '', item.loss_reason || '',
      type === 'application' ? item.fit_score || 0 : '', type === 'application' ? item.sales_experience_years || 0 : '', type === 'application' ? applicantYesNo(item.automotive_sales_experience) : '',
    ].map(csvCell).join(','));
  });
  const blob = new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `rgcars-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function updateLeadBadge() {
  const badge = $('adminLeadBadge');
  if (!badge) return;
  const fresh = state.leads.consignments.filter((item) => !item.status || item.status === 'new').length
    + state.leads.financing.filter((item) => !item.status || item.status === 'new').length
    + state.leads.insurance.filter((item) => !item.status || item.status === 'new').length
    + state.leads.peritaje.filter((item) => !item.status || item.status === 'new').length
    + state.leads.feedback.filter((item) => !item.status || item.status === 'new').length
    + state.leads.applications.filter((item) => !item.status || item.status === 'new').length;
  badge.textContent = String(fresh);
  badge.hidden = fresh < 1;
}

function renderInsuranceStandalone() {
  const list = $('insuranceStandaloneList');
  if (!list) return;
  const rows = filterItems(state.leads.insurance, ['customer_name', 'phone', 'email', 'cuil', 'vehicle_title', 'vehicle_brand', 'vehicle_model', 'plate'], 'insurance');
  list.innerHTML = rows.length
    ? rows.map(insuranceCardHTML).join('')
    : '<div class="empty-state"><strong>Sin leads de seguros.</strong><span>Todavía no ingresaron pre-cotizaciones.</span></div>';

  if ($('insuranceMeta')) $('insuranceMeta').textContent = `${state.leads.insurance.length} solicitud${state.leads.insurance.length === 1 ? '' : 'es'} cargadas.`;
  if ($('insuranceSummary')) {
    const quoted = state.leads.insurance.filter((item) => item.status === 'quoted').length;
    const newItems = state.leads.insurance.filter((item) => !item.status || item.status === 'new').length;
    const closed = state.leads.insurance.filter((item) => item.status === 'closed').length;
    $('insuranceSummary').innerHTML = `
      <div class="admin-summary-item"><strong>${newItems}</strong><span>Nuevas</span></div>
      <div class="admin-summary-item"><strong>${quoted}</strong><span>Cotizadas</span></div>
      <div class="admin-summary-item"><strong>${closed}</strong><span>Cerradas</span></div>
    `;
  }
}

async function safeSelect(query) {
  const { data, error } = await query;
  if (error) {
    const msg = String(error.message || '').toLowerCase();
    if (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('relation')) return [];
    throw error;
  }
  return data || [];
}

async function loadAssignees() {
  try {
    const rows = await safeSelect(
      sb.from('admin_access_profiles')
        .select('email, role_key, restricted, is_active')
        .eq('is_active', true)
        .order('restricted', { ascending: true })
        .order('email', { ascending: true })
    );
    const mapped = (rows || []).map((item) => ({
      email: normalizeEmail(item.email),
      role_key: item.role_key || '',
      restricted: !!item.restricted,
      label: assigneeDisplayName(item.email),
    })).filter((item) => item.email);
    const currentEmail = normalizeEmail(state.session?.user?.email || '');
    if (currentEmail && !mapped.some((item) => item.email === currentEmail)) {
      mapped.unshift({ email: currentEmail, role_key: 'session_user', restricted: false, label: assigneeDisplayName(currentEmail) });
    }
    state.assignees = mapped;
  } catch (error) {
    const currentEmail = normalizeEmail(state.session?.user?.email || '');
    state.assignees = currentEmail ? [{ email: currentEmail, role_key: 'session_user', restricted: false, label: assigneeDisplayName(currentEmail) }] : [];
  }
  const assigneeFilter = $('leadAssigneeFilter');
  if (assigneeFilter) {
    assigneeFilter.innerHTML = '<option value="">Todos</option>' + state.assignees.map((item) => `<option value="${escape(item.email)}">${escape(item.label || item.email)}</option>`).join('');
    assigneeFilter.value = state.leadFilters.assignee || '';
  }
  if ($('consignmentPanel')) renderLeads();
}


async function loadLeads() {
  const results = await Promise.allSettled([
    safeSelect(sb.from('consignment_leads').select('*, consignment_lead_photos(*)').order('created_at', { ascending: false })),
    safeSelect(sb.from('scouting_requests').select('*').order('created_at', { ascending: false })),
    safeSelect(sb.from('scouting_matches').select('*').order('matched_at', { ascending: false })),
    safeSelect(sb.from('financing_leads').select('*').order('created_at', { ascending: false })),
    safeSelect(sb.from('insurance_leads').select('*').order('created_at', { ascending: false })),
    safeSelect(sb.from('peritaje_leads').select('*').order('created_at', { ascending: false })),
    safeSelect(sb.from('feedback_submissions').select('*').order('created_at', { ascending: false })),
    loadJobApplications(),
  ]);
  const [consignments, scouting, matches, financing, insurance, peritaje, feedback, applications] = results.map((result) => (
    result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : []
  ));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.warn(`No se pudo cargar la fuente de leads ${index + 1}:`, result.reason?.message || result.reason);
    }
  });

  state.leads.consignments = Array.isArray(consignments) ? consignments : [];
  state.leads.scouting = Array.isArray(scouting) ? scouting : [];
  state.leads.matches = Array.isArray(matches) ? matches : [];
  state.leads.financing = Array.isArray(financing) ? financing : [];
  state.leads.insurance = Array.isArray(insurance) ? insurance : [];
  state.leads.peritaje = Array.isArray(peritaje) ? peritaje : [];
  state.leads.feedback = Array.isArray(feedback) ? feedback : [];
  state.leads.applications = Array.isArray(applications) ? applications : [];

  renderLeads();
}

function crmEventsForTransition(previous = {}, next = {}) {
  const events = [];
  if (!previous.first_response_at && next.first_response_at) events.push('working_lead');
  if (previous.lead_validity !== next.lead_validity && next.lead_validity === 'qualified') events.push('qualify_lead');
  if (previous.lead_validity !== next.lead_validity && next.lead_validity === 'disqualified') events.push('disqualify_lead');
  if (previous.visit_scheduled_at !== next.visit_scheduled_at && next.visit_scheduled_at) events.push('schedule_test_drive');
  if (previous.crm_stage !== next.crm_stage && next.crm_stage === 'won') events.push('close_convert_lead');
  if (previous.crm_stage !== next.crm_stage && next.crm_stage === 'lost') events.push('close_unconvert_lead');
  return [...new Set(events)];
}

async function syncCrmTransitionEvents(type, id, previous = {}, next = {}) {
  if (type === 'feedback') return;
  const events = crmEventsForTransition(previous, next);
  for (const eventName of events) {
    const { error } = await sb.functions.invoke('sync-crm-event', {
      body: { lead_type: type, lead_id: id, event_name: eventName },
    });
    if (error) throw error;
  }
}

async function markLeadFirstResponse(type, id) {
  const table = leadTableName(type);
  const collection = leadCollectionKey(type);
  const current = findLeadByType(type, id);
  if (!table || !collection || !current || current.first_response_at) return;
  const firstResponseAt = new Date().toISOString();
  const payload = {
    first_response_at: firstResponseAt,
    last_touched_at: firstResponseAt,
  };
  const { data, error } = await sb.from(table).update(payload).eq('id', id).select('*').single();
  if (error) throw error;
  state.leads[collection] = (state.leads[collection] || []).map((item) => (String(item.id) === String(id) ? { ...item, ...data } : item));
  await syncCrmTransitionEvents(type, id, current, data || { ...current, ...payload });
  renderLeads();
}

async function updateLead(type, id) {
  const table = leadTableName(type);
  if (!table) return;
  const current = findLeadByType(type, id) || {};

  const status = document.querySelector(`[data-lead-status-type="${type}"][data-id="${id}"]`)?.value || defaultLeadStatus(type);
  const stage = normalizeLeadStage(document.querySelector(`[data-lead-stage-type="${type}"][data-id="${id}"]`)?.value || 'lead');
  const assignedEmail = normalizeEmail(document.querySelector(`[data-lead-assignee="${type}"][data-id="${id}"]`)?.value || '');
  const assignedName = assignedEmail ? assigneeDisplayName(assignedEmail) : null;
  const priority = document.querySelector(`[data-lead-priority="${type}"][data-id="${id}"]`)?.value || 'normal';
  const nextAction = document.querySelector(`[data-lead-next-action="${type}"][data-id="${id}"]`)?.value?.trim() || null;
  const followUpRaw = document.querySelector(`[data-lead-follow-up="${type}"][data-id="${id}"]`)?.value || '';
  const notes = document.querySelector(`[data-lead-notes="${type}"][data-id="${id}"]`)?.value?.trim() || null;
  const validity = document.querySelector(`[data-lead-validity="${type}"][data-id="${id}"]`)?.value || 'pending';
  const lossReason = document.querySelector(`[data-lead-loss-reason="${type}"][data-id="${id}"]`)?.value?.trim() || null;
  const visitScheduledRaw = document.querySelector(`[data-lead-visit-scheduled="${type}"][data-id="${id}"]`)?.value || '';
  const visitCompletedRaw = document.querySelector(`[data-lead-visit-completed="${type}"][data-id="${id}"]`)?.value || '';
  if ((stage === 'lost' || validity === 'disqualified') && !lossReason) {
    throw new Error('Ingresá el motivo de pérdida o descalificación antes de guardar.');
  }

  const nowIso = new Date().toISOString();

  const payload = {
    status,
    crm_stage: stage,
    assigned_to_email: assignedEmail || null,
    assigned_to_name: assignedName,
    lead_priority: priority,
    next_action: nextAction,
    follow_up_at: followUpRaw ? new Date(followUpRaw).toISOString() : null,
    admin_notes: notes,
    lead_validity: validity,
    qualified_at: validity === 'qualified' ? (current.qualified_at || nowIso) : current.qualified_at || null,
    disqualified_at: validity === 'disqualified' ? (current.disqualified_at || nowIso) : current.disqualified_at || null,
    visit_scheduled_at: visitScheduledRaw ? new Date(visitScheduledRaw).toISOString() : null,
    visit_completed_at: visitCompletedRaw ? new Date(visitCompletedRaw).toISOString() : null,
    proposal_at: ['proposal', 'negotiation', 'won'].includes(stage) ? (current.proposal_at || nowIso) : current.proposal_at || null,
    closed_at: ['won', 'lost'].includes(stage) ? (current.closed_at || nowIso) : current.closed_at || null,
    loss_reason: lossReason,
    last_touched_at: nowIso,
  };

  const { data, error } = await sb.from(table).update(payload).eq('id', id).select('*').single();
  if (error) throw error;

  const collection = leadCollectionKey(type);
  if (collection && state.leads[collection]) {
    state.leads[collection] = state.leads[collection].map((item) => (String(item.id) === String(id) ? { ...item, ...data } : item));
  }

  await loadLeadHistory(type, id, { force: true });
  renderLeads();

  if (data && type !== 'feedback' && window.RGShared?.sendLeadNotification) {
    await window.RGShared.sendLeadNotification(type, status || data.status || defaultLeadStatus(type), data, { event: 'status_update' }).catch((err) => console.warn('No se pudo enviar el email de actualización:', err.message || err));
  }

  await syncCrmTransitionEvents(type, id, current, data).catch((error) => {
    console.warn('No se pudo sincronizar el resultado comercial:', error.message || error);
  });
}

function leadCopyText(type, item = {}) {
  if (type === 'application') {
    return [
      'Tipo: Postulante',
      `Nombre: ${item.full_name || '-'}`,
      `WhatsApp: ${item.phone || '-'}`,
      `Email: ${item.email || '-'}`,
      `Afinidad: ${item.fit_score || 0}/100 · ${item.fit_label || 'Sin evaluar'}`,
      `Años en ventas: ${item.sales_experience_years ?? '-'}`,
      `Experiencia automotriz: ${applicantYesNo(item.automotive_sales_experience)}`,
      `Estado: ${applicationStatusMeta(item.status).label}`,
      `Experiencia declarada: ${item.experience || '-'}`,
      `Notas internas: ${item.admin_notes || '-'}`,
    ].join('\n');
  }
  return [
    `Tipo: ${leadTypeLabel(type)}`,
    `Nombre: ${leadContactName(type, item) || '-'}`,
    `WhatsApp: ${leadPhone(type, item) || '-'}`,
    `Email: ${leadEmail(type, item) || '-'}`,
    `Vehículo / consulta: ${leadVehicleText(type, item) || '-'}`,
    `Estado comercial: ${leadCommercialStatus(type, item).label}`,
    `Estado interno: ${window.RGShared.leadStatusLabel(type, item.status || defaultLeadStatus(type))}`,
    `Origen: ${leadOriginText(type, item) || '-'}`,
    `Asignado a: ${item.assigned_to_email || 'Sin asignar'}`,
    `Próxima acción: ${item.next_action || '-'}`,
    `Notas: ${item.admin_notes || item.notes || item.message || '-'}`,
  ].join('\n');
}

async function copyLeadData(type, id) {
  const item = findLeadByType(type, id);
  if (!item) throw new Error('No encontramos ese lead.');
  const text = leadCopyText(type, item);
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  } else {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

function toggleApplicant(id) {
  const key = leadKey('application', id);
  if (state.openLeadKeys[key]) delete state.openLeadKeys[key];
  else state.openLeadKeys[key] = true;
  renderLeads();
}

async function updateApplicant(id) {
  const status = document.querySelector(`[data-applicant-status="${id}"]`)?.value || 'new';
  const notes = document.querySelector(`[data-applicant-notes="${id}"]`)?.value?.trim() || '';
  const result = await jobApplicationsRequest({
    method: 'POST',
    payload: { action: 'update', id, status, admin_notes: notes },
  });
  if (!result.item) throw new Error('El servidor no devolvió la postulación actualizada.');
  state.leads.applications = state.leads.applications.map((item) => (String(item.id) === String(id) ? result.item : item));
  renderLeads();
}

async function downloadApplicantCv(id, applicantName = 'postulante') {
  const token = state.session?.access_token || '';
  if (!token) throw new Error('La sesión de administrador no está disponible.');
  const response = await fetch(jobApplicationsEndpoint({ action: 'download', id }), {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result?.error || 'No se pudo descargar el CV.');
  }
  const blob = await response.blob();
  const contentDisposition = response.headers.get('Content-Disposition') || '';
  const encodedMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  const fallbackName = `CV-${String(applicantName || 'postulante').replace(/[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._-]+/g, '-')}.pdf`;
  let fileName = fallbackName;
  if (encodedMatch?.[1]) {
    try { fileName = decodeURIComponent(encodedMatch[1]); } catch { fileName = fallbackName; }
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function archivedStatusForLead(type) {
  const map = {
    consignment: 'rejected',
    scouting: 'closed',
    financing: 'rejected',
    insurance: 'rejected',
    peritaje: 'rejected',
    feedback: 'archived',
  };
  return map[type] || defaultLeadStatus(type);
}

async function archiveLead(type, id) {
  const table = leadTableName(type);
  const collection = leadCollectionKey(type);
  if (!table || !collection) return;

  const current = findLeadByType(type, id);
  const nextStatus = archivedStatusForLead(type);
  const lossReason = window.prompt('Motivo de pérdida o descalificación (obligatorio):', current?.loss_reason || '')?.trim() || '';
  if (!lossReason) return;
  const nowIso = new Date().toISOString();
  const payload = {
    status: nextStatus,
    crm_stage: 'lost',
    loss_reason: lossReason,
    closed_at: current?.closed_at || nowIso,
    last_touched_at: nowIso,
  };

  let response = await sb.from(table).update(payload).eq('id', id).select('*').single();
  if (response.error && (isSchemaMissingError(response.error, 'crm_stage') || isSchemaMissingError(response.error, 'last_touched_at'))) {
    const { crm_stage, last_touched_at, ...fallbackPayload } = payload;
    response = await sb.from(table).update(fallbackPayload).eq('id', id).select('*').single();
  }
  if (response.error) throw response.error;

  const updated = response.data || { ...(current || {}), ...payload };
  state.leads[collection] = (state.leads[collection] || []).map((item) => (String(item.id) === String(id) ? { ...item, ...updated } : item));
  await loadLeadHistory(type, id, { force: true }).catch(() => []);
  await syncCrmTransitionEvents(type, id, current || {}, updated).catch((error) => console.warn('No se pudo sincronizar el cierre perdido:', error.message || error));
  renderLeads();
}

async function deleteLead(type, id) {
  const table = leadTableName(type);
  const collection = leadCollectionKey(type);
  if (!table || !collection) return;
  const confirmed = window.confirm('¿Eliminar este lead? Esta acción no se puede deshacer.');
  if (!confirmed) return;

  const current = findLeadByType(type, id);
  if (current) {
    const { error: logError } = await sb.from('lead_activity_log').insert({
      lead_type: type,
      lead_id: id,
      action_type: 'deleted',
      actor_user_id: state.session?.user?.id || null,
      actor_email: normalizeEmail(state.session?.user?.email || ''),
      actor_name: currentUserDisplayName(),
      message: 'Eliminó el lead desde el backoffice.',
      previous_stage: current.crm_stage || 'lead',
      next_stage: current.crm_stage || 'lead',
      previous_status: current.status || defaultLeadStatus(type),
      next_status: current.status || defaultLeadStatus(type),
      previous_notes: current.admin_notes || null,
      next_notes: current.admin_notes || null,
      previous_assignee_email: normalizeEmail(current.assigned_to_email || ''),
      next_assignee_email: normalizeEmail(current.assigned_to_email || ''),
      previous_assignee_name: current.assigned_to_name || null,
      next_assignee_name: current.assigned_to_name || null,
      previous_priority: current.lead_priority || 'normal',
      next_priority: current.lead_priority || 'normal',
      previous_next_action: current.next_action || null,
      next_next_action: current.next_action || null,
      previous_follow_up_at: current.follow_up_at || null,
      next_follow_up_at: current.follow_up_at || null,
    });
    if (logError && !isSchemaMissingError(logError, 'lead_activity_log')) {
      console.warn('No se pudo registrar la eliminación del lead:', logError.message || logError);
    }
  }

  const { error } = await sb.from(table).delete().eq('id', id);
  if (error) throw error;

  state.leads[collection] = (state.leads[collection] || []).filter((item) => String(item.id) !== String(id));
  delete state.openLeadKeys[leadKey(type, id)];
  delete state.leadHistory[leadKey(type, id)];
  renderLeads();
}

function leadSheetTitle(type, item) {
  if (type === 'consignment') return [item.brand, item.model, item.version].filter(Boolean).join(' ') || 'Lead de consignación';
  if (type === 'scouting') return [item.brand, item.model, item.version].filter(Boolean).join(' ') || 'Búsqueda personalizada';
  if (type === 'financing') return item.vehicle_title || 'Lead de financiación';
  if (type === 'insurance') return item.vehicle_title || [item.vehicle_brand, item.vehicle_model].filter(Boolean).join(' ') || 'Lead de seguros';
  if (type === 'peritaje') return [item.vehicle_brand, item.vehicle_model].filter(Boolean).join(' ') || 'Lead de peritaje';
  return item.source_title || 'Sugerencia web';
}

async function downloadLeadSheet(type, id) {
  const item = findLeadByType(type, id);
  if (!item) throw new Error('No encontramos ese lead.');
  const bucket = state.leadHistory[leadKey(type, id)];
  const history = bucket?.loaded ? bucket.items || [] : await loadLeadHistory(type, id, { force: false });
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 16;

  const stripHtml = (value = '') => String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const pushBlock = (label, value) => {
    if (y > 274) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text(String(label || '').toUpperCase(), 16, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(String(value || '—'), 178);
    doc.text(lines, 16, y);
    y += Math.max(7, lines.length * 5 + 3);
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('Ficha de lead', 16, y);
  y += 8;
  doc.setFontSize(11);
  doc.setTextColor(100, 116, 139);
  doc.text(`${leadTypeLabel(type)} · ${leadSheetTitle(type, item)}`, 16, y);
  y += 10;

  pushBlock('Etapa comercial', window.RGShared.leadStageLabel(item.crm_stage || 'lead'));
  pushBlock('Estado operativo', window.RGShared.leadStatusLabel(type, item.status || defaultLeadStatus(type)));
  pushBlock('Prioridad', leadPriorityLabel(item.lead_priority || 'normal'));
  pushBlock('Asignado a', item.assigned_to_email ? `${assigneeDisplayName(item.assigned_to_email, item.assigned_to_name)} · ${item.assigned_to_email}` : 'Sin asignar');
  pushBlock('Próxima acción', item.next_action || 'Sin próxima acción');
  pushBlock('Fecha de seguimiento', item.follow_up_at ? formatAdminDateTime(item.follow_up_at) : 'Sin fecha');

  const contactLines = [];
  if (item.owner_name || item.customer_name || item.visitor_name) contactLines.push(item.owner_name || item.customer_name || item.visitor_name);
  if (item.owner_phone || item.phone || item.visitor_contact) contactLines.push(item.owner_phone || item.phone || item.visitor_contact);
  if (item.owner_email || item.email) contactLines.push(item.owner_email || item.email);
  if (item.cuil) contactLines.push(`CUIL: ${item.cuil}`);
  pushBlock('Contacto', contactLines.join(' · ') || 'Sin datos de contacto');

  const detailCandidates = [item.condition_summary, item.must_have, item.operation_context, item.notes, item.message, item.admin_notes].filter(Boolean);
  pushBlock('Detalle / notas', detailCandidates.join('\n\n') || 'Sin notas internas.');

  if (Array.isArray(history) && history.length) {
    if (y > 250) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Historial', 16, y);
    y += 8;
    history.slice(0, 12).forEach((entry, index) => {
      if (y > 274) { doc.addPage(); y = 16; }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(`${index + 1}. ${leadHistoryHeadline(entry)}`, 16, y);
      y += 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      const meta = `${entry.actor_name || entry.actor_email || 'Usuario RG Cars'} · ${formatAdminDateTime(entry.created_at)}`;
      doc.text(doc.splitTextToSize(meta, 178), 16, y);
      y += 5;
      const detail = stripHtml(leadHistoryDetail(entry) || entry.message || 'Sin detalle adicional.');
      const lines = doc.splitTextToSize(detail, 178).slice(0, 3);
      doc.text(lines, 16, y);
      y += lines.length * 4.6 + 5;
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(107, 114, 128);
  doc.text('Documento generado automáticamente desde el backoffice de RG Cars TDF.', 16, 286);
  doc.save(`lead-${type}-${String(id).slice(0, 8)}.pdf`);
}

function currentVehicleId() {
  return $('id')?.value || '';
}

function vehicleMaintenanceBucket(vehicleId) {
  return state.vehicleMaintenance[String(vehicleId)] || { items: [], loaded: false, loading: false, error: '' };
}

async function loadVehicleMaintenance(vehicleId, { force = false } = {}) {
  if (!vehicleId) {
    renderVehicleMaintenance();
    return [];
  }
  const key = String(vehicleId);
  const current = state.vehicleMaintenance[key];
  if (!force && current?.loaded) {
    renderVehicleMaintenance();
    return current.items || [];
  }
  state.vehicleMaintenance[key] = { loaded: false, loading: true, error: '', items: current?.items || [] };
  renderVehicleMaintenance();
  const { data, error } = await sb
    .from('vehicle_maintenance_log')
    .select('*')
    .eq('vehicle_id', vehicleId)
    .order('event_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    state.vehicleMaintenance[key] = { loaded: true, loading: false, error: error.message || 'No se pudo cargar el historial.', items: [] };
    renderVehicleMaintenance();
    return [];
  }
  state.vehicleMaintenance[key] = { loaded: true, loading: false, error: '', items: data || [] };
  renderVehicleMaintenance();
  return data || [];
}

function maintenanceTypeLabel(value = '') {
  const map = {
    revision: 'Revisión',
    service: 'Service',
    reparacion: 'Reparación',
    estetica: 'Estética',
    documentacion: 'Documentación',
    movimiento: 'Movimiento comercial',
    otro: 'Otro',
  };
  return map[value] || value || 'Movimiento';
}

function renderVehicleMaintenance() {
  const list = $('vehicleMaintenanceList');
  const meta = $('vehicleMaintenanceMeta');
  const downloadButton = $('downloadMaintenanceSheet');
  const vehicleId = currentVehicleId();
  if (!list || !meta || !downloadButton) return;
  if (!vehicleId) {
    meta.textContent = 'Guardá el vehículo primero para habilitar historial, ficha imprimible y monitoreo.';
    list.innerHTML = '<div class="empty-state compact-empty"><strong>Sin vehículo seleccionado.</strong><span>Primero guardá o editá una unidad existente.</span></div>';
    downloadButton.disabled = true;
    return;
  }
  const bucket = vehicleMaintenanceBucket(vehicleId);
  downloadButton.disabled = bucket.loading || !!bucket.error || !(bucket.items || []).length;
  if (bucket.loading) {
    meta.textContent = 'Cargando movimientos del vehículo…';
    list.innerHTML = '<div class="empty-state compact-empty"><strong>Cargando historial…</strong><span>Consultando movimientos registrados.</span></div>';
    return;
  }
  if (bucket.error) {
    meta.textContent = 'El historial de mantenimiento requiere ejecutar el SQL incluido en el proyecto.';
    list.innerHTML = `<div class="empty-state compact-empty"><strong>Historial pendiente de SQL</strong><span>${escape(bucket.error)}</span></div>`;
    return;
  }
  const items = bucket.items || [];
  meta.textContent = `${items.length} movimiento${items.length === 1 ? '' : 's'} registrado${items.length === 1 ? '' : 's'} para esta unidad.`;
  if (!items.length) {
    list.innerHTML = '<div class="empty-state compact-empty"><strong>Sin movimientos cargados.</strong><span>Registrá services, reparaciones o controles para activar la ficha y el monitoreo.</span></div>';
    return;
  }
  list.innerHTML = items.map((entry) => `
    <div class="admin-summary-item admin-summary-item--maintenance">
      <div>
        <strong>${escape(entry.title || maintenanceTypeLabel(entry.entry_type))}</strong>
        <span>${escape(maintenanceTypeLabel(entry.entry_type))} · ${escape(formatAdminDateTime(entry.event_date || entry.created_at))} · ${escape(entry.km ? window.RGShared.formatKm(entry.km) : 'Sin km')}</span>
      </div>
      <div class="admin-summary-item__aside">
        <span>${escape(entry.cost_ars ? window.RGShared.formatPrice(entry.cost_ars) : 'Sin costo cargado')}</span>
        ${entry.next_due_date ? `<span>Próximo control: ${escape(formatAdminDateTime(entry.next_due_date))}</span>` : ''}
        ${entry.notes ? `<span>${escape(entry.notes)}</span>` : ''}
      </div>
    </div>
  `).join('');
}

async function saveVehicleMaintenanceEntry() {
  const vehicleId = currentVehicleId();
  if (!vehicleId) return alert('Guardá el vehículo primero para registrar mantenimiento.');
  const payload = {
    vehicle_id: vehicleId,
    event_date: $('maintenanceDate')?.value || new Date().toISOString().slice(0, 10),
    entry_type: $('maintenanceType')?.value || 'revision',
    title: $('maintenanceTitle')?.value?.trim() || null,
    km: Number($('maintenanceKm')?.value || 0) || null,
    cost_ars: Number($('maintenanceCost')?.value || 0) || null,
    next_due_date: $('maintenanceNextDue')?.value || null,
    notes: $('maintenanceNotes')?.value?.trim() || null,
    actor_user_id: state.session?.user?.id || null,
    actor_email: normalizeEmail(state.session?.user?.email || ''),
    actor_name: currentUserDisplayName(),
  };
  const { error } = await sb.from('vehicle_maintenance_log').insert(payload);
  if (error) return alert(error.message || 'No se pudo guardar el movimiento.');
  ['maintenanceTitle', 'maintenanceKm', 'maintenanceCost', 'maintenanceNextDue', 'maintenanceNotes'].forEach((id) => { if ($(id)) $(id).value = ''; });
  if ($('maintenanceType')) $('maintenanceType').value = 'revision';
  if ($('maintenanceDate')) $('maintenanceDate').value = new Date().toISOString().slice(0, 10);
  if ($('spendMonth')) $('spendMonth').value = new Date().toISOString().slice(0, 7);
  await loadVehicleMaintenance(vehicleId, { force: true });
  await loadVehicleAlerts();
}

async function downloadVehicleMaintenanceSheet(vehicle, entries = []) {
  if (!window.jspdf?.jsPDF) throw new Error('La librería de PDF no está disponible.');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setFillColor(255,255,255); doc.rect(0,0,210,297,'F');
  doc.setFillColor(200,16,46); doc.rect(0,0,210,7,'F');
  doc.setFillColor(15,23,42); doc.roundedRect(14,14,182,24,8,8,'F');
  doc.setFont('helvetica','bold'); doc.setFontSize(17); doc.setTextColor(255,255,255); doc.text('Historial de mantenimiento', 18, 24);
  doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(214,220,231); doc.text('RG Cars TDF · seguimiento interno de stock', 18, 31);
  doc.setFont('helvetica','bold'); doc.setFontSize(18); doc.setTextColor(15,23,42); doc.text(doc.splitTextToSize(vehicle.title || 'Vehículo', 170), 16, 50);
  doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(71,85,105);
  doc.text(`Patente: ${window.RGShared.textOrDash(vehicle.plate)} · Año: ${window.RGShared.textOrDash(vehicle.year)} · Km: ${window.RGShared.formatKm(vehicle.km)}`, 16, 59);
  doc.text(`Alerta por inactividad: ${vehicle.stock_alert_days || 30} días`, 16, 65);
  let y = 78;
  if (!entries.length) {
    doc.setFont('helvetica','normal'); doc.text('Sin movimientos cargados todavía.', 16, y);
  } else {
    entries.forEach((entry, index) => {
      if (y > 264) { doc.addPage(); y = 22; }
      doc.setFillColor(248,250,252); doc.roundedRect(16, y - 5, 178, 13, 3, 3, 'F');
      doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(15,23,42);
      doc.text(`${index + 1}. ${entry.title || maintenanceTypeLabel(entry.entry_type)}`, 20, y);
      doc.setFont('helvetica','normal'); doc.setFontSize(9.3); doc.setTextColor(71,85,105);
      const meta = [maintenanceTypeLabel(entry.entry_type), formatAdminDateTime(entry.event_date || entry.created_at), entry.km ? window.RGShared.formatKm(entry.km) : '', entry.cost_ars ? window.RGShared.formatPrice(entry.cost_ars) : ''].filter(Boolean).join(' · ');
      doc.text(doc.splitTextToSize(meta, 168)[0], 20, y + 5);
      y += 11;
      const notes = entry.notes || 'Sin detalle adicional.';
      const lines = doc.splitTextToSize(notes, 168);
      doc.text(lines.slice(0, 3), 20, y + 3);
      y += lines.slice(0, 3).length * 4.6 + 7;
      if (entry.next_due_date) {
        doc.setTextColor(100,116,139);
        doc.text(`Próximo control: ${formatAdminDateTime(entry.next_due_date)}`, 20, y);
        y += 7;
      }
    });
  }
  doc.setTextColor(107,114,128); doc.setFontSize(8.5); doc.text('Documento generado automáticamente desde el backoffice de RG Cars TDF.', 16, 286);
  doc.save(`mantenimiento-${String(vehicle.id || 'vehiculo').slice(0,8)}.pdf`);
}

async function loadVehicleAlerts() {
  state.vehicleAlertsMissing = false;

  const candidates = [
    {
      table: 'vehicle_stock_monitoring',
      normalize: (row) => ({
        ...row,
        updated_at: row.updated_at || row.last_activity_at || null,
        stock_alert_days: row.stock_alert_days || row.alert_after_days || 30,
      }),
      orderColumns: [
        ['is_stale', { ascending: false }],
        ['last_activity_at', { ascending: true }],
      ],
    },
    {
      table: 'vehicle_alert_status',
      normalize: (row) => row,
      orderColumns: [
        ['is_stale', { ascending: false }],
        ['updated_at', { ascending: true }],
      ],
    },
  ];

  let lastSchemaError = null;

  for (const candidate of candidates) {
    let query = sb.from(candidate.table).select('*');
    candidate.orderColumns.forEach(([column, options]) => {
      query = query.order(column, options);
    });
    const { data, error } = await query.limit(12);

    if (!error) {
      state.vehicleAlerts = Array.isArray(data) ? data.map(candidate.normalize) : [];
      renderOverview();
      return;
    }

    if (isSchemaMissingError(error, candidate.table)) {
      lastSchemaError = error;
      continue;
    }

    throw error;
  }

  state.vehicleAlertsMissing = true;
  state.vehicleAlerts = [];
  if (lastSchemaError) console.warn('No se encontró la vista de monitoreo de stock.', lastSchemaError);
  renderOverview();
}

function analyticsPageLabel(key = '') {
  const map = {
    home: 'Home',
    vehicle: 'Ficha vehículo',
    financing: 'Financiación',
    consignment: 'Consignación',
    scouting: 'Búsqueda',
    insurance: 'Seguros',
    peritaje: 'Peritaje',
    other: 'Otras',
  };
  return map[key] || key || 'Otras';
}

function rangeDayKeys(days = 14) {
  const items = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    items.push(date.toISOString().slice(0, 10));
  }
  return items;
}

async function loadAnalyticsViews() {
  state.analyticsMissing = false;
  state.analyticsError = '';
  state.analyticsStatus = 'loading';

  const probe = await sb
    .from('web_page_views')
    .select('id', { head: true, count: 'exact' })
    .limit(1);

  if (probe.error) {
    if (isSchemaMissingError(probe.error, 'web_page_views')) {
      state.analyticsMissing = true;
      state.analyticsStatus = 'missing';
      state.analyticsViews = [];
      renderOverview();
      renderMetricsDashboard();
      return;
    }
    state.analyticsViews = [];
    state.analyticsStatus = 'error';
    state.analyticsError = String(probe.error.message || 'No pudimos consultar la analítica web.');
    renderOverview();
    renderMetricsDashboard();
    return;
  }

  const since = new Date(Date.now() - (1000 * 60 * 60 * 24 * 179)).toISOString();
  const [viewsResponse, eventsResponse, spendResponse] = await Promise.all([
    sb.from('web_page_views')
      .select('created_at, page_key, page_path, session_key, visitor_key, vehicle_id, attribution')
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .limit(20000),
    sb.from('web_events')
      .select('occurred_at, event_name, vehicle_id, service_type, session_key, payload, attribution')
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: true })
      .limit(20000),
    sb.from('ad_spend_monthly')
      .select('*')
      .order('spend_month', { ascending: false })
      .limit(5000),
  ]);
  const { data, error } = viewsResponse;

  if (error) {
    state.analyticsViews = [];
    state.analyticsStatus = 'error';
    state.analyticsError = String(error.message || 'No pudimos cargar las visitas registradas.');
    renderOverview();
    renderMetricsDashboard();
    return;
  }

  state.analyticsViews = Array.isArray(data) ? data : [];
  state.analyticsEvents = eventsResponse.error ? [] : (Array.isArray(eventsResponse.data) ? eventsResponse.data : []);
  state.adSpend = spendResponse.error ? [] : (Array.isArray(spendResponse.data) ? spendResponse.data : []);
  state.analyticsStatus = 'ready';
  renderOverview();
  renderMetricsDashboard();
}

function renderBarsChartHTML(items = [], emptyCopy = 'Todavía no hay datos para mostrar.') {
  if (!items.length) {
    return `<div class="admin-chart-empty">${escape(emptyCopy)}</div>`;
  }
  const max = Math.max(...items.map((item) => Number(item.value) || 0), 1);
  return `
    <div class="admin-chart-bars">
      ${items.map((item) => {
        const value = Number(item.value) || 0;
        const height = Math.max(10, Math.round((value / max) * 100));
        return `
          <div class="admin-chart-bar">
            <span class="admin-chart-bar__value">${value}</span>
            <div class="admin-chart-bar__track"><div class="admin-chart-bar__fill" style="height:${height}%"></div></div>
            <span class="admin-chart-bar__label">${escape(item.label)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderRowsChartHTML(items = [], emptyCopy = 'Todavía no hay datos para mostrar.') {
  if (!items.length) {
    return `<div class="admin-chart-empty">${escape(emptyCopy)}</div>`;
  }
  const max = Math.max(...items.map((item) => Number(item.value) || 0), 1);
  return `<div class="admin-chart-rows">${items.map((item) => {
    const value = Number(item.value) || 0;
    const width = `${Math.max(4, Math.round((value / max) * 100))}%`;
    return `
      <div class="admin-chart-row">
        <span class="admin-chart-row__label">${escape(item.label)}</span>
        <div class="admin-chart-row__bar"><span class="admin-chart-row__fill" style="--bar-width:${width}"></span></div>
        <strong class="admin-chart-row__value">${value}</strong>
      </div>
    `;
  }).join('')}</div>`;
}

function renderTrafficCharts() {
  const trafficMeta = $('trafficMeta');
  const trafficSummary = $('trafficSummary');
  const trafficDailyChart = $('trafficDailyChart');
  const trafficPagesChart = $('trafficPagesChart');
  const leadMixChart = $('leadMixChart');
  if (!trafficSummary || !trafficDailyChart || !trafficPagesChart || !leadMixChart) return;

  if (state.analyticsStatus === 'missing') {
    if (trafficMeta) trafficMeta.textContent = 'La tabla de analítica web todavía no existe en este proyecto.';
    trafficSummary.innerHTML = '<div class="admin-chart-empty">Ejecutá el SQL incluido en <strong>admin/SQL_CRM_STOCK_ALERTAS.sql</strong>. Cuando la tabla <strong>web_page_views</strong> exista y el sitio esté desplegado, las visitas nuevas empezarán a registrarse acá.</div>';
    trafficDailyChart.innerHTML = '';
    trafficPagesChart.innerHTML = '';
    leadMixChart.innerHTML = renderRowsChartHTML([
      { label: 'Consignación', value: state.leads.consignments.length },
      { label: 'Búsquedas', value: state.leads.scouting.length },
      { label: 'Financiación', value: state.leads.financing.length },
      { label: 'Seguros', value: state.leads.insurance.length },
      { label: 'Peritaje', value: state.leads.peritaje.length },
      { label: 'Sugerencias', value: state.leads.feedback.length },
    ], 'Sin mix comercial todavía.');
    return;
  }

  if (state.analyticsStatus === 'error') {
    if (trafficMeta) trafficMeta.textContent = 'No se pudo leer la analítica web desde el panel.';
    trafficSummary.innerHTML = `<div class="admin-chart-empty">${escape(state.analyticsError || 'No pudimos consultar la tabla de analítica web.')}</div>`;
    trafficDailyChart.innerHTML = '';
    trafficPagesChart.innerHTML = '';
    leadMixChart.innerHTML = renderRowsChartHTML([
      { label: 'Consignación', value: state.leads.consignments.length },
      { label: 'Búsquedas', value: state.leads.scouting.length },
      { label: 'Financiación', value: state.leads.financing.length },
      { label: 'Seguros', value: state.leads.insurance.length },
      { label: 'Peritaje', value: state.leads.peritaje.length },
      { label: 'Sugerencias', value: state.leads.feedback.length },
    ], 'Sin mix comercial todavía.');
    return;
  }

  const rows = Array.isArray(state.analyticsViews) ? state.analyticsViews : [];
  const dayKeys = rangeDayKeys(14);
  const countsByDay = Object.fromEntries(dayKeys.map((key) => [key, 0]));
  const countsByPage = {};
  rows.forEach((row) => {
    const key = String(row.created_at || '').slice(0, 10);
    if (countsByDay[key] != null) countsByDay[key] += 1;
    const page = row.page_key || 'other';
    countsByPage[page] = (countsByPage[page] || 0) + 1;
  });

  const dailyItems = dayKeys.map((key) => ({ label: formatShortDate(key), value: countsByDay[key] || 0 }));
  const total14 = dailyItems.reduce((acc, item) => acc + item.value, 0);
  const today = dailyItems[dailyItems.length - 1]?.value || 0;
  const avg = total14 ? Math.round((total14 / dailyItems.length) * 10) / 10 : 0;
  const vehicleViews = countsByPage.vehicle || 0;
  const pageItems = Object.entries(countsByPage)
    .map(([key, value]) => ({ label: analyticsPageLabel(key), value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  if (trafficMeta) {
    trafficMeta.textContent = total14
      ? `${total14} visitas registradas en los últimos 14 días.`
      : 'La analítica ya está habilitada. Todavía no hay visitas registradas en la ventana de 14 días.';
  }

  trafficSummary.innerHTML = [
    ['Visitas 14 días', total14],
    ['Hoy', today],
    ['Promedio diario', avg],
    ['Fichas de vehículo', vehicleViews],
  ].map(([label, value]) => `<div class="admin-summary-item"><strong>${value}</strong><span>${label}</span></div>`).join('');

  trafficDailyChart.innerHTML = renderBarsChartHTML(dailyItems, 'La analítica ya está activa. Cuando ingresen visitas nuevas, este gráfico se va a poblar automáticamente.');
  trafficPagesChart.innerHTML = renderRowsChartHTML(pageItems, 'Todavía no hay visitas registradas por página.');

  const leadMixItems = [
    { label: 'Consignación', value: state.leads.consignments.length },
    { label: 'Búsquedas', value: state.leads.scouting.length },
    { label: 'Financiación', value: state.leads.financing.length },
    { label: 'Seguros', value: state.leads.insurance.length },
    { label: 'Peritaje', value: state.leads.peritaje.length },
    { label: 'Sugerencias', value: state.leads.feedback.length },
  ];
  leadMixChart.innerHTML = renderRowsChartHTML(leadMixItems, 'Sin mix comercial todavía.');
}

function renderVehicleStats() {
  const total = state.vehicles.length;
  const available = state.vehicles.filter((item) => item.status === 'available').length;
  const incoming = state.vehicles.filter((item) => item.status === 'incoming').length;
  const outlet = state.vehicles.filter((item) => item.outlet).length;
  return [
    ['Stock total', total],
    ['Disponibles', available],
    ['Próximo a ingresar', incoming],
    ['Outlet', outlet],
  ];
}

function renderOverview() {
  const statsWrap = $('overviewStats');
  if (statsWrap) {
    const overviewItems = [
      ...renderVehicleStats(),
      ['Leads nuevos', state.leads.consignments.filter((item) => !item.status || item.status === 'new').length + state.leads.financing.filter((item) => !item.status || item.status === 'new').length + state.leads.insurance.filter((item) => !item.status || item.status === 'new').length + state.leads.peritaje.filter((item) => !item.status || item.status === 'new').length],
      ['Sugerencias', state.leads.feedback.length],
    ];
    statsWrap.innerHTML = overviewItems.map(([label, value]) => `<div class="admin-kpi-card"><strong>${value}</strong><span>${label}</span></div>`).join('');
  }

  if ($('overviewHighlights')) {
    const items = [
      `Hay <strong>${state.vehicles.filter((item) => item.status === 'available').length}</strong> unidades disponibles para publicar y mover comercialmente.`,
      `Tenés <strong>${state.leads.financing.length}</strong> consultas de financiación, <strong>${state.leads.insurance.length}</strong> de seguros y <strong>${state.leads.peritaje.length}</strong> de peritaje para seguir desde el mismo panel.`,
      `El simulador cuenta con <strong>${state.rateProfiles.length}</strong> líneas activas editables desde backoffice.`,
      `Ingresaron <strong>${state.leads.feedback.length}</strong> sugerencias desde la web para mejorar el producto.`
    ];
    $('overviewHighlights').innerHTML = items.map((item) => `<div class="admin-summary-item"><span>${item}</span></div>`).join('');
  }

  if ($('overviewMeta')) {
    $('overviewMeta').textContent = `${state.vehicles.length} vehículos · ${allLeadRows().length} leads · ${state.rateProfiles.length} líneas comerciales.`;
  }

  if ($('overviewActionsToday')) {
    const all = allLeadRows();
    const stale = (state.vehicleAlerts || []).filter((item) => item.is_stale).length;
    const withoutAssignee = all.filter((item) => !normalizeEmail(item.assigned_to_email || '')).length;
    const withFollowUp = all.filter((item) => item.follow_up_at).length;
    const won = all.filter((item) => normalizeLeadStage(item.crm_stage) === 'won').length;
    const lost = all.filter((item) => normalizeLeadStage(item.crm_stage) === 'lost').length;
    const notes = [
      `<strong>${withoutAssignee}</strong> lead${withoutAssignee === 1 ? '' : 's'} sin asignar.`,
      `<strong>${withFollowUp}</strong> seguimiento${withFollowUp === 1 ? '' : 's'} con fecha cargada.`,
      `<strong>${stale}</strong> vehículo${stale === 1 ? '' : 's'} pide revisión por falta de movimiento.`,
      `Pipeline cerrado: <strong>${won}</strong> ganado${won === 1 ? '' : 's'} y <strong>${lost}</strong> perdido${lost === 1 ? '' : 's'}.`,
    ];
    $('overviewActionsToday').innerHTML = notes.map((item) => `<div class="admin-summary-item"><span>${item}</span></div>`).join('');
  }

  renderVehicleAlertsLists();
  renderMetricsDashboard();
}

function metricDate(value) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function metricWindows() {
  const days = Number(state.metricsPeriodDays || 30);
  const end = Date.now();
  const start = end - (days * 86400000);
  const previousStart = start - (days * 86400000);
  return { days, end, start, previousStart };
}

function inMetricWindow(value, start, end) {
  const time = metricDate(value);
  return time >= start && time < end;
}

function metricLeadRows(start, end) {
  return allLeadEntries().filter(({ type, item }) => type !== 'feedback' && inMetricWindow(leadCreatedAt(item), start, end));
}

function uniqueSessions(rows = []) {
  return new Set(rows.map((row) => row.session_key).filter(Boolean)).size;
}

function percentile(values = [], percentileValue = 0.5) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * percentileValue) - 1));
  return sorted[index];
}

function durationHoursLabel(milliseconds) {
  if (milliseconds == null || !Number.isFinite(milliseconds)) return 'Sin datos';
  const hours = milliseconds / 3600000;
  if (hours < 1) return `${Math.round(milliseconds / 60000)} min`;
  return `${hours.toLocaleString('es-AR', { maximumFractionDigits: 1 })} h`;
}

function rateValue(numerator, denominator) {
  return denominator > 0 ? (numerator / denominator) * 100 : null;
}

function kpiValueLabel(value, type = 'number', currency = 'ARS') {
  if (value == null || !Number.isFinite(Number(value))) return 'Sin datos';
  if (type === 'rate') return `${Number(value).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`;
  if (type === 'ratio') return `${Number(value).toLocaleString('es-AR', { maximumFractionDigits: 2 })}×`;
  if (type === 'currency') return new Intl.NumberFormat('es-AR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value));
  return Number(value).toLocaleString('es-AR', { maximumFractionDigits: 1 });
}

function kpiCardHtml({ title, value, previous, type = 'number', numerator, denominator, formula, period, detail = '', currency = 'ARS' }) {
  const currentLabel = type === 'duration' ? durationHoursLabel(value) : kpiValueLabel(value, type, currency);
  const previousLabel = type === 'duration' ? durationHoursLabel(previous) : kpiValueLabel(previous, type, currency);
  const delta = value != null && previous != null ? Number(value) - Number(previous) : null;
  const deltaLabel = delta == null ? 'Comparación no disponible' : `Anterior: ${previousLabel} · Variación absoluta: ${type === 'rate' ? `${delta.toLocaleString('es-AR', { maximumFractionDigits: 1 })} pp` : (type === 'duration' ? durationHoursLabel(Math.abs(delta)) : kpiValueLabel(Math.abs(delta), type, currency))}`;
  return `<article class="admin-kpi-card"><span>${escape(title)}</span><strong>${escape(currentLabel)}</strong><small>${escape(formula)} · ${escape(period)}</small><small>Numerador: ${escape(numerator ?? '-')} · Denominador: ${escape(denominator ?? '-')}</small><small>${escape(deltaLabel)}</small>${detail ? `<small>${escape(detail)}</small>` : ''}</article>`;
}

function spendForWindow(start, end) {
  const rows = (state.adSpend || []).map((item) => {
    const monthStart = new Date(`${item.spend_month}T00:00:00Z`).getTime();
    const monthEndDate = new Date(monthStart);
    monthEndDate.setUTCMonth(monthEndDate.getUTCMonth() + 1);
    const monthEnd = monthEndDate.getTime();
    const overlap = Math.max(0, Math.min(end, monthEnd) - Math.max(start, monthStart));
    const ratio = monthEnd > monthStart ? overlap / (monthEnd - monthStart) : 0;
    return { ...item, prorated_amount: (Number(item.amount) || 0) * ratio, has_overlap: overlap > 0 };
  }).filter((item) => item.has_overlap);
  const currencies = [...new Set(rows.map((item) => item.currency || 'ARS'))];
  if (!rows.length) return { amount: null, currency: 'ARS', mixed: false };
  if (currencies.length > 1) return { amount: null, currency: '', mixed: true };
  return { amount: rows.reduce((sum, item) => sum + item.prorated_amount, 0), currency: currencies[0], mixed: false };
}

function calculatePeriodKpis(start, end) {
  const leads = metricLeadRows(start, end);
  const leadItems = leads.map((entry) => entry.item);
  const views = (state.analyticsViews || []).filter((item) => inMetricWindow(item.created_at, start, end));
  const events = (state.analyticsEvents || []).filter((item) => inMetricWindow(item.occurred_at, start, end));
  const sessions = uniqueSessions(views);
  const valid = leadItems.filter((item) => ['valid', 'qualified'].includes(item.lead_validity)).length;
  const qualified = leadItems.filter((item) => item.lead_validity === 'qualified').length;
  const won = leadItems.filter((item) => item.crm_stage === 'won').length;
  const scheduled = leadItems.filter((item) => item.visit_scheduled_at).length;
  const attended = leadItems.filter((item) => item.visit_completed_at).length;
  const vehicleViews = events.filter((item) => item.event_name === 'view_item').length;
  const vehicleContacts = events.filter((item) => ['click_whatsapp', 'generate_lead'].includes(item.event_name) && (item.vehicle_id || item.payload?.vehicle_id)).length;
  const responseTimes = leadItems
    .filter((item) => item.first_response_at && leadCreatedAt(item))
    .map((item) => metricDate(item.first_response_at) - metricDate(leadCreatedAt(item)))
    .filter((value) => value >= 0);
  const spend = spendForWindow(start, end);
  const marginRows = leadItems.filter((item) => item.crm_stage === 'won' && item.gross_margin != null && item.gross_margin !== '' && Number.isFinite(Number(item.gross_margin)));
  const grossMargin = marginRows.reduce((sum, item) => sum + Number(item.gross_margin || 0), 0);
  return {
    leads: leadItems.length, sessions, valid, qualified, won, scheduled, attended, vehicleViews, vehicleContacts,
    webConversion: rateValue(valid, sessions),
    vehicleContactRate: rateValue(vehicleContacts, vehicleViews),
    qualificationRate: rateValue(qualified, valid),
    agendaRate: rateValue(scheduled, qualified),
    attendanceRate: rateValue(attended, scheduled),
    closeRate: rateValue(won, qualified),
    responseMedian: percentile(responseTimes, 0.5),
    responseP90: responseTimes.length >= 10 ? percentile(responseTimes, 0.9) : null,
    responseCount: responseTimes.length,
    spend,
    costPerValid: spend.amount != null && valid > 0 ? spend.amount / valid : null,
    costPerQualified: spend.amount != null && qualified > 0 ? spend.amount / qualified : null,
    costPerSale: spend.amount != null && won > 0 ? spend.amount / won : null,
    grossMargin,
    marginCount: marginRows.length,
    marginEfficiency: spend.amount != null && spend.amount > 0 && marginRows.length ? grossMargin / spend.amount : null,
  };
}

function renderBusinessKpis() {
  const wrap = $('businessKpiGrid');
  if (!wrap) return;
  const windowRange = metricWindows();
  const current = calculatePeriodKpis(windowRange.start, windowRange.end);
  const previous = calculatePeriodKpis(windowRange.previousStart, windowRange.start);
  const period = `últimos ${windowRange.days} días`;
  const currency = current.spend.currency || 'ARS';
  const cards = [
    { title: 'Tasa de conversión web', value: current.webConversion, previous: previous.webConversion, type: 'rate', numerator: current.valid, denominator: current.sessions, formula: 'Leads válidos ÷ sesiones × 100' },
    { title: 'Ficha a contacto', value: current.vehicleContactRate, previous: previous.vehicleContactRate, type: 'rate', numerator: current.vehicleContacts, denominator: current.vehicleViews, formula: 'Leads o WhatsApp de ficha ÷ vistas de ficha × 100' },
    { title: 'Tasa de calificación', value: current.qualificationRate, previous: previous.qualificationRate, type: 'rate', numerator: current.qualified, denominator: current.valid, formula: 'Leads calificados ÷ leads válidos × 100' },
    { title: 'Primera respuesta (mediana)', value: current.responseMedian, previous: previous.responseMedian, type: 'duration', numerator: current.responseCount, denominator: current.leads, formula: 'Mediana de primera respuesta − creación', detail: current.responseP90 == null ? 'P90 se muestra desde 10 respuestas.' : `P90: ${durationHoursLabel(current.responseP90)}` },
    { title: 'Tasa de agenda', value: current.agendaRate, previous: previous.agendaRate, type: 'rate', numerator: current.scheduled, denominator: current.qualified, formula: 'Visitas/pruebas agendadas ÷ calificados × 100' },
    { title: 'Tasa de asistencia', value: current.attendanceRate, previous: previous.attendanceRate, type: 'rate', numerator: current.attended, denominator: current.scheduled, formula: 'Visitas realizadas ÷ agendadas × 100' },
    { title: 'Tasa de cierre', value: current.closeRate, previous: previous.closeRate, type: 'rate', numerator: current.won, denominator: current.qualified, formula: 'Ventas ÷ leads calificados × 100' },
    { title: 'Costo por lead válido', value: current.costPerValid, previous: previous.costPerValid, type: 'currency', numerator: current.spend.amount ?? '-', denominator: current.valid, formula: 'Inversión cargada ÷ leads válidos', currency },
    { title: 'Costo por lead calificado', value: current.costPerQualified, previous: previous.costPerQualified, type: 'currency', numerator: current.spend.amount ?? '-', denominator: current.qualified, formula: 'Inversión cargada ÷ leads calificados', currency },
    { title: 'Costo por venta', value: current.costPerSale, previous: previous.costPerSale, type: 'currency', numerator: current.spend.amount ?? '-', denominator: current.won, formula: 'Inversión cargada ÷ ventas atribuidas', currency },
  ].map((item) => kpiCardHtml({ ...item, period }));
  if (window.RG?.SHOW_MARGIN_KPI === true) {
    cards.push(kpiCardHtml({
      title: 'Eficiencia sobre margen', value: current.marginEfficiency, previous: previous.marginEfficiency,
      type: 'ratio', numerator: current.grossMargin, denominator: current.spend.amount ?? '-', formula: 'Margen bruto atribuido ÷ inversión',
      period, detail: `${current.marginCount} venta(s) con margen registrado`,
    }));
  }
  if (current.spend.mixed) cards.unshift(kpiCardHtml({ title: 'Costos publicitarios', value: null, previous: null, numerator: '-', denominator: '-', formula: 'No se suman monedas distintas', period, detail: 'Separá ARS y USD para calcular costos.' }));
  wrap.innerHTML = cards.join('');
}

function renderCampaignPerformance() {
  const wrap = $('campaignPerformance');
  if (!wrap) return;
  const range = metricWindows();
  const groups = new Map();
  const groupFor = (touch = {}) => {
    const source = touch.utm_source || 'direct';
    const campaign = touch.utm_campaign || '(sin campaña)';
    const ad = touch.ad_code || touch.utm_content || '(sin anuncio)';
    const key = `${source} · ${campaign} · ${ad}`;
    if (!groups.has(key)) groups.set(key, { sessions: new Set(), leads: 0, valid: 0, qualified: 0, visits: 0, sales: 0 });
    return groups.get(key);
  };
  (state.analyticsViews || []).filter((item) => inMetricWindow(item.created_at, range.start, range.end)).forEach((row) => {
    const attribution = row.attribution || {};
    const touch = attribution.first_touch || attribution.last_touch || attribution;
    const bucket = groupFor(touch);
    if (row.session_key) bucket.sessions.add(row.session_key);
  });
  metricLeadRows(range.start, range.end).forEach(({ item }) => {
    const touch = item.first_touch || {};
    const bucket = groupFor({ ...touch, utm_source: touch.utm_source || leadOriginText('', item) || 'direct' });
    if (item.session_key) bucket.sessions.add(item.session_key);
    bucket.leads += 1;
    if (['valid', 'qualified'].includes(item.lead_validity)) bucket.valid += 1;
    if (item.lead_validity === 'qualified') bucket.qualified += 1;
    if (item.visit_scheduled_at) bucket.visits += 1;
    if (item.crm_stage === 'won') bucket.sales += 1;
  });
  wrap.innerHTML = [...groups.entries()].sort((a, b) => b[1].leads - a[1].leads || b[1].sessions.size - a[1].sessions.size).slice(0, 12).map(([label, item]) => `<div class="admin-summary-item"><strong>${escape(label)}</strong><span>Sesiones: ${item.sessions.size} · Leads: ${item.leads} · Válidos: ${item.valid} · Calificados: ${item.qualified} · Citas: ${item.visits} · Ventas: ${item.sales}</span></div>`).join('') || '<div class="admin-summary-item"><span>Sin atribución de campañas en el período.</span></div>';
}

function renderVehiclePerformance() {
  const wrap = $('vehiclePerformance');
  if (!wrap) return;
  const range = metricWindows();
  const groups = new Map();
  metricLeadRows(range.start, range.end).forEach(({ item }) => {
    const vehicleId = String(item.vehicle_id || item.last_touch?.vehicle_id || '').trim();
    if (!vehicleId) return;
    if (!groups.has(vehicleId)) groups.set(vehicleId, { leads: 0, qualified: 0, sales: 0 });
    const bucket = groups.get(vehicleId);
    if (['valid', 'qualified'].includes(item.lead_validity)) bucket.leads += 1;
    if (item.lead_validity === 'qualified') bucket.qualified += 1;
    if (item.crm_stage === 'won') bucket.sales += 1;
  });
  const performanceHtml = [...groups.entries()].sort((a, b) => b[1].leads - a[1].leads).slice(0, 12).map(([vehicleId, item]) => {
    const vehicle = state.vehicles.find((row) => String(row.id) === vehicleId) || {};
    const rotationDays = vehicle.sold_at && vehicle.published_at ? Math.max(0, Math.round((metricDate(vehicle.sold_at) - metricDate(vehicle.published_at)) / 86400000)) : null;
    const conversion = rateValue(item.sales, item.qualified);
    return `<div class="admin-summary-item"><strong>${escape(vehicle.title || vehicleId)}</strong><span>Leads válidos: ${item.leads} · Calificados: ${item.qualified} · Ventas: ${item.sales} · Conversión: ${escape(kpiValueLabel(conversion, 'rate'))} · Rotación: ${rotationDays == null ? 'sin fecha de venta/publicación' : `${rotationDays} días`}</span></div>`;
  }).join('') || '<div class="admin-summary-item"><span>Sin leads relacionados con vehículos en el período.</span></div>';
  const rotationHtml = state.vehicles
    .filter((vehicle) => vehicle.sold_at && vehicle.published_at)
    .map((vehicle) => ({ vehicle, days: Math.max(0, Math.round((metricDate(vehicle.sold_at) - metricDate(vehicle.published_at)) / 86400000)) }))
    .sort((a, b) => a.days - b.days)
    .slice(0, 12)
    .map(({ vehicle, days }) => `<div class="admin-summary-item"><strong>Rotación · ${escape(vehicle.title || vehicle.id)}</strong><span>${days} días desde publicación hasta venta</span></div>`)
    .join('');
  wrap.innerHTML = `${performanceHtml}${rotationHtml}`;
}

function renderSpendList() {
  const wrap = $('spendList');
  if (!wrap) return;
  wrap.innerHTML = (state.adSpend || []).slice(0, 18).map((item) => `<div class="admin-summary-item"><strong>${escape(item.spend_month)} · ${escape(item.source)}</strong><span>${escape(item.campaign || 'Sin campaña')} · ${escape(kpiValueLabel(item.amount, 'currency', item.currency || 'ARS'))}</span></div>`).join('') || '<div class="admin-summary-item"><span>No hay inversión publicitaria cargada.</span></div>';
}

function renderMetricsDashboard() {
  const all = allLeadRows();
  const assigned = all.filter((item) => normalizeEmail(item.assigned_to_email || '')).length;
  const followUps = all.filter((item) => item.follow_up_at).length;
  const stale = (state.vehicleAlerts || []).filter((item) => item.is_stale).length;
  const total14 = (Array.isArray(state.analyticsViews) ? state.analyticsViews : []).filter((row) => String(row.created_at || '').slice(0, 10) >= rangeDayKeys(14)[0]).length;

  const metricsMeta = $('metricsMeta');
  if (metricsMeta) {
    metricsMeta.textContent = `${all.length} leads · ${state.vehicles.length} vehículos · ${total14} visitas en 14 días.`;
  }

  const metricsAreas = $('metricsAreas');
  if (metricsAreas) {
    const cards = [
      ['Stock publicado', state.vehicles.length],
      ['Leads totales', all.length],
      ['Leads asignados', assigned],
      ['Seguimientos cargados', followUps],
      ['Financiaciones', state.leads.financing.length],
      ['Seguros', state.leads.insurance.length],
      ['Peritajes', state.leads.peritaje.length],
      ['Alertas de stock', stale],
    ];
    metricsAreas.innerHTML = cards.map(([label, value]) => `<div class="admin-summary-item"><strong>${value}</strong><span>${label}</span></div>`).join('');
  }

  const metricsFunnel = $('metricsFunnel');
  if (metricsFunnel) {
    const stages = leadStageCounts();
    const funnel = [
      ['Lead', stages.lead || 0],
      ['Oportunidad', stages.opportunity || 0],
      ['Propuesta', stages.proposal || 0],
      ['Negociación', stages.negotiation || 0],
      ['Ganado', stages.won || 0],
      ['Perdido', stages.lost || 0],
    ];
    metricsFunnel.innerHTML = funnel.map(([label, value]) => `<div class="admin-summary-item"><strong>${value}</strong><span>${label}</span></div>`).join('');
  }

  renderTrafficCharts();
  renderBusinessKpis();
  renderCampaignPerformance();
  renderVehiclePerformance();
  renderSpendList();
}

function renderVehicleAlertsLists() {
  const wrappers = [
    ['vehicleAlertsMeta', 'vehicleAlertsList'],
    ['vehicleAlertsMetaMetrics', 'vehicleAlertsListMetrics'],
  ];
  wrappers.forEach(([metaId, listId]) => {
    const list = $(listId);
    const meta = $(metaId);
    if (!list) return;
    if (state.vehicleAlertsMissing) {
      if (meta) meta.textContent = 'Falta ejecutar el SQL de monitoreo.';
      list.innerHTML = '<div class="admin-summary-item"><span>Ejecutá <strong>admin/SQL_CRM_STOCK_ALERTAS.sql</strong> para habilitar el monitoreo automático de stock.</span></div>';
      return;
    }
    const rows = (state.vehicleAlerts || []).slice(0, 8);
    if (meta) meta.textContent = `${rows.filter((item) => item.is_stale).length} unidad${rows.filter((item) => item.is_stale).length === 1 ? '' : 'es'} en alerta.`;
    list.innerHTML = rows.length
      ? rows.map((item) => {
          const status = item.is_stale ? 'En revisión' : 'Dentro del plazo';
          const updatedLabel = item.updated_at ? formatDateTime(item.updated_at) : 'Sin actualización';
          return `<div class="admin-summary-item admin-summary-item--alert"><strong>${escape(item.title || item.brand || 'Vehículo')}</strong><span>${escape(status)} · Último movimiento: ${escape(updatedLabel)} · Umbral: ${escape(String(item.stock_alert_days || 30))} días.</span></div>`;
        }).join('')
      : '<div class="admin-summary-item"><span>No hay alertas activas por falta de movimiento.</span></div>';
  });
}


function formatDateTime(value) {
  return formatAdminDateTime(value);
}

function formatShortDate(value) {
  if (!value) return '-';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit' }).format(date);
}

function formatNumberWithDots(value) {
  const digits = String(value ?? '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function parseFormattedNumber(value) {
  const digits = String(value ?? '').replace(/\D+/g, '');
  return digits ? Number(digits) : null;
}

function parseMoneyInputValue(value, { allowConsult = false } = {}) {
  const raw = String(value ?? '').trim();
  const normalizedWord = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!raw || normalizedWord === 'opcional') return null;
  if (normalizedWord === 'consultar') return allowConsult ? null : NaN;
  if (raw.includes('-')) return NaN;
  if (/[a-záéíóúñ]/i.test(raw)) return NaN;

  const normalized = raw
    .replace(/\./g, '')
    .replace(/,/g, '.')
    .replace(/[^\d.]/g, '');

  if (!normalized) return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
}

function parseMoneyField(id) {
  return parseMoneyInputValue($(id)?.value || '', { allowConsult: id === 'price' });
}

function formatVehiclePriceInput(value, { emptyAsConsult = false } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return emptyAsConsult ? 'Consultar' : '';
  const normalizedWord = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (normalizedWord === 'consultar') return 'Consultar';
  if (/[a-záéíóúñ]/i.test(raw)) return raw;
  return formatNumberWithDots(raw);
}

function vehicleMinimumDownPayment(vehicle = {}) {
  const value = vehicle.minimum_down_payment ?? vehicle.entrega_minima ?? vehicle.min_down_payment ?? null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function setupPriceInputFormatting() {
  ['price', 'minimum_down_payment'].forEach((id) => {
    const input = $(id);
    if (!input || input.dataset.priceFormattingReady === 'true') return;
    input.dataset.priceFormattingReady = 'true';

    const allowConsult = id === 'price';
    const applyFormat = () => {
      input.value = allowConsult ? formatVehiclePriceInput(input.value) : formatNumberWithDots(input.value);
    };
    const applyBlurFormat = () => {
      input.value = allowConsult
        ? formatVehiclePriceInput(input.value, { emptyAsConsult: true })
        : formatNumberWithDots(input.value);
    };

    input.addEventListener('input', applyFormat);
    input.addEventListener('blur', applyBlurFormat);
    input.addEventListener('paste', () => requestAnimationFrame(applyFormat));
    applyFormat();
  });
}

function isPlateSchemaError(error) {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('column') && message.includes('plate');
}

function isMinimumDownPaymentSchemaError(error) {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('column') && message.includes('minimum_down_payment');
}

function isVehicleLifecycleSchemaError(error) {
  const message = String(error?.message || '').toLowerCase();
  return (message.includes('published_at') || message.includes('sold_at'))
    && (message.includes('column') || message.includes('schema cache'));
}

function isOptionalPriceSchemaError(error) {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('price')
    && (message.includes('not-null') || message.includes('not null') || message.includes('null value'));
}

async function writeVehicleWithSchemaFallback(initialPayload, write) {
  let payload = { ...initialPayload };
  const compatibility = {
    lifecycle: false,
    minimumDownPayment: false,
    plate: false,
    price: false,
  };
  let response = null;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    response = await write(payload);
    if (!response.error) return { ...response, compatibility, payload };

    if (isVehicleLifecycleSchemaError(response.error) && ('published_at' in payload || 'sold_at' in payload)) {
      const { published_at, sold_at, ...payloadWithoutLifecycle } = payload;
      payload = payloadWithoutLifecycle;
      supportsVehicleLifecycle = false;
      compatibility.lifecycle = true;
      continue;
    }

    if (isPlateSchemaError(response.error) && 'plate' in payload) {
      const { plate, ...payloadWithoutPlate } = payload;
      payload = payloadWithoutPlate;
      supportsPlate = false;
      compatibility.plate = true;
      continue;
    }

    if (isMinimumDownPaymentSchemaError(response.error) && 'minimum_down_payment' in payload) {
      const { minimum_down_payment, ...payloadWithoutMinimumDownPayment } = payload;
      payload = payloadWithoutMinimumDownPayment;
      compatibility.minimumDownPayment = true;
      continue;
    }

    if (initialPayload.price == null && payload.price == null && isOptionalPriceSchemaError(response.error)) {
      payload = { ...payload, price: 0 };
      compatibility.price = true;
      continue;
    }

    return { ...response, compatibility, payload };
  }

  return { ...response, compatibility, payload };
}

function vehicleCompatibilityMessage(compatibility = {}, baseMessage = 'Vehículo guardado correctamente.') {
  const notices = [];
  if (compatibility.lifecycle) notices.push('Falta aplicar la migración de fechas de publicación y venta.');
  if (compatibility.minimumDownPayment) notices.push('Falta aplicar la migración de entrega mínima.');
  if (compatibility.plate) notices.push('Falta aplicar la migración de patente.');
  return notices.length ? `${baseMessage} ${notices.join(' ')}` : baseMessage;
}

function fillForm(vehicle) {
  if (!vehicle) return;
  setVehiclePanel('form');
  setVehicleFormMode('advanced');
  resetVehicleFoldState({ advanced: false });
  if ($('id')) $('id').value = vehicle.id || '';
  if ($('title')) $('title').value = vehicle.title || '';
  if ($('brand')) $('brand').value = vehicle.brand || '';
  if ($('model')) $('model').value = vehicle.model || '';
  if ($('year')) $('year').value = vehicle.year ?? '';
  if ($('plate')) $('plate').value = vehicle.plate || '';
  if ($('km')) $('km').value = vehicle.km ?? '';
  if ($('price')) $('price').value = formatVehiclePriceInput(vehicle.price, { emptyAsConsult: true });
  if ($('minimum_down_payment')) $('minimum_down_payment').value = formatNumberWithDots(vehicleMinimumDownPayment(vehicle) ?? '');
  if ($('currency')) $('currency').value = vehicle.currency || 'ARS';
  if ($('category')) $('category').value = vehicle.category || 'auto';
  if ($('status')) $('status').value = vehicle.status || 'available';
  if ($('featured')) $('featured').value = String(!!vehicle.featured);
  if ($('description')) $('description').value = vehicle.description || '';
  if ($('engine')) $('engine').value = vehicle.engine || '';
  if ($('transmission')) $('transmission').value = vehicle.transmission || '';
  if ($('drivetrain')) $('drivetrain').value = vehicle.drivetrain || '';
  if ($('color')) $('color').value = vehicle.color || '';
  if ($('doors')) $('doors').value = vehicle.doors ?? '';
  if ($('fuel_type')) $('fuel_type').value = vehicle.fuel_type || '';
  if ($('vehicle_condition')) $('vehicle_condition').value = vehicle.vehicle_condition || '';
  if ($('featured_equipment')) $('featured_equipment').value = window.RGShared.arrayFromUnknown(vehicle.featured_equipment).join('\n');
  if ($('is_recent')) $('is_recent').value = String(!!vehicle.is_recent);
  if ($('outlet')) $('outlet').value = String(!!vehicle.outlet);
  if ($('insurance_available')) $('insurance_available').value = String(vehicle.insurance_available !== false);
  if ($('financing_enabled')) $('financing_enabled').value = String(vehicle.financing_enabled !== false);
  if ($('private_financing_enabled')) $('private_financing_enabled').value = String(vehicle.private_financing_enabled !== false);
  if ($('finance_max_months')) $('finance_max_months').value = vehicle.finance_max_months ?? '';
  if ($('finance_entities')) $('finance_entities').value = window.RGShared.arrayFromUnknown(vehicle.finance_entities).join(', ');
  if ($('finance_note')) $('finance_note').value = vehicle.finance_note || '';
  if ($('stock_alert_days')) $('stock_alert_days').value = vehicle.stock_alert_days ?? '';
  resetPendingVehiclePhotos();
  state.selectedVehiclePhoto = '';
  renderPhotoList(vehicle);
  refreshCommercialEntry(vehicle);
  renderPostSaveActions(vehicle, false);
  if ($('vehicleFormTitle')) $('vehicleFormTitle').textContent = 'Editar vehículo';
  if ($('maintenanceDate')) $('maintenanceDate').value = new Date().toISOString().slice(0, 10);
  loadVehicleMaintenance(vehicle.id).catch((error) => console.warn('No se pudo cargar mantenimiento:', error.message || error));
}

function clearForm() {
  [
    'id','title','brand','model','year','plate','km','price','minimum_down_payment','description','engine','transmission','drivetrain','color','doors','fuel_type','vehicle_condition','featured_equipment','finance_max_months','finance_entities','finance_note','stock_alert_days','maintenanceTitle','maintenanceKm','maintenanceCost','maintenanceNextDue','maintenanceNotes'
  ].forEach((id) => { if ($(id)) $(id).value = ''; });
  if ($('currency')) $('currency').value = 'ARS';
  if ($('category')) $('category').value = 'auto';
  if ($('status')) $('status').value = 'available';
  if ($('featured')) $('featured').value = 'false';
  if ($('is_recent')) $('is_recent').value = 'false';
  if ($('outlet')) $('outlet').value = 'false';
  if ($('insurance_available')) $('insurance_available').value = 'true';
  if ($('financing_enabled')) $('financing_enabled').value = 'true';
  if ($('private_financing_enabled')) $('private_financing_enabled').value = 'true';
  resetPendingVehiclePhotos();
  state.selectedVehiclePhoto = '';
  renderPhotoList(null);
  refreshCommercialEntry(null);
  if ($('postSaveActions')) $('postSaveActions').hidden = true;
  if ($('vehicleMaintenanceList')) $('vehicleMaintenanceList').innerHTML = '<div class="empty-state compact-empty"><strong>Sin vehículo seleccionado.</strong><span>Primero guardá o editá una unidad existente.</span></div>';
  if ($('vehicleMaintenanceMeta')) $('vehicleMaintenanceMeta').textContent = 'Guardá el vehículo primero para habilitar historial, ficha imprimible y monitoreo.';
  const plateField = $('plate');
  if (plateField) plateField.disabled = !supportsPlate;
  if ($('vehicleFormTitle')) $('vehicleFormTitle').textContent = 'Publicar vehículo';
  state.aiSuggestion = null;
  if ($('aiAssistantMessage')) $('aiAssistantMessage').textContent = '';
  if ($('aiAssistantPreview')) {
    $('aiAssistantPreview').hidden = true;
    $('aiAssistantPreview').innerHTML = '';
  }
  setVehicleFormMode('quick');
  resetVehicleFoldState({ advanced: false });
}

function resetPendingVehiclePhotos() {
  for (const photo of state.pendingVehiclePhotos) {
    if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl);
  }
  state.pendingVehiclePhotos = [];
  state.selectedPendingPhoto = '';
  if ($('photos')) $('photos').value = '';
}

function prepareVehiclePhoto(photo, file) {
  if (!file.size || file.size > MAX_VEHICLE_PHOTO_BYTES) {
    photo.error = 'La imagen debe pesar entre 1 byte y 15 MB.';
    return;
  }
  photo.uploadFile = file;
  photo.previewUrl = URL.createObjectURL(file);
}

async function detectVehiclePhotoType(file) {
  const bytes = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'image/gif';
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp';

  if (header.slice(4, 8) !== 'ftyp' || bytes.length < 16) return '';
  const boxSize = new DataView(bytes.buffer).getUint32(0);
  const firstBrand = boxSize === 1 ? 16 : 8;
  const end = boxSize > 1 ? Math.min(boxSize, header.length) : header.length;
  const brands = [header.slice(firstBrand, firstBrand + 4)];
  for (let offset = firstBrand + 8; offset + 4 <= end; offset += 4) {
    brands.push(header.slice(offset, offset + 4));
  }
  if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  if (brands.some((brand) => /^(hei[xcms]|hev[cxms]|mif1|msf1)$/.test(brand))) return 'image/heic';
  return '';
}

function convertVehiclePhotoToJpeg(photo, file) {
  const conversion = heicPhotoPreparation.then(async () => {
    if (!state.pendingVehiclePhotos.includes(photo)) return null;
    const { heicTo } = await import('./vendor/heic-to-1.6.7.js');
    const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 });
    if (jpeg.type !== 'image/jpeg') throw new Error('No se obtuvo un JPEG.');
    return new File([jpeg], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: jpeg.type });
  });
  heicPhotoPreparation = conversion.catch(() => null);
  return conversion;
}

async function preparePendingVehiclePhoto(photo, file) {
  const heicHint = /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf](?:-sequence)?$/i.test(file.type);
  let type;
  try {
    type = await detectVehiclePhotoType(file);
    if (!state.pendingVehiclePhotos.includes(photo)) return;
    let uploadFile = file;
    if (type === 'image/heic' || (!type && heicHint)) {
      uploadFile = await convertVehiclePhotoToJpeg(photo, file);
    } else if (!type) {
      throw new Error('Formato de imagen desconocido.');
    } else if (file.type !== type) {
      const name = type === 'image/jpeg' ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name;
      uploadFile = new File([file], name, { type, lastModified: file.lastModified });
    }
    if (uploadFile && state.pendingVehiclePhotos.includes(photo)) prepareVehiclePhoto(photo, uploadFile);
  } catch (error) {
    photo.error = type === 'image/heic' || (!type && heicHint)
      ? 'No se pudo abrir la imagen HEIC/HEIF.'
      : 'No se pudo abrir la imagen. Elegí un archivo JPEG, HEIC, PNG, WebP, GIF o AVIF.';
  }
  const card = $('photoList')?.querySelector('[data-pending-photo="' + photo.key + '"]');
  if (card) card.firstElementChild.outerHTML = pendingPhotoPreview(photo);
}

function queueVehiclePhotos(files) {
  resetPendingVehiclePhotos();
  state.pendingVehiclePhotos = files.map((file) => {
    const photo = { key: String(++nextPendingPhotoId), name: file.name };
    photo.ready = preparePendingVehiclePhoto(photo, file);
    return photo;
  });
  if (state.pendingVehiclePhotos.length) state.selectedVehiclePhoto = '';
  state.selectedPendingPhoto = state.pendingVehiclePhotos[0]?.key || '';
  renderPhotoList();
}

function pendingPhotoPreview(photo) {
  if (photo.previewUrl) return `<img src="${photo.previewUrl}" alt="" draggable="false" />`;
  return `<div class="photo-item__placeholder" role="status">${photo.error || 'Preparando miniatura…'}</div>`;
}

function updateSelectedPhotoActions() {
  const images = state.photoVehicle?.images || [];
  const pending = state.selectedPendingPhoto;
  const index = pending
    ? state.pendingVehiclePhotos.findIndex((photo) => photo.key === pending)
    : images.indexOf(state.selectedVehiclePhoto);
  const length = pending ? state.pendingVehiclePhotos.length : images.length;
  const busy = state.vehicleSaving || state.photoReorderSaving;
  const moveLeft = $('photoMoveLeft');
  const moveRight = $('photoMoveRight');
  const del = $('photoDeleteSelected');
  if (moveLeft) moveLeft.disabled = busy || index <= 0;
  if (moveRight) moveRight.disabled = busy || index === -1 || index >= length - 1;
  if (del) del.disabled = busy || index === -1;
  $('photoList')?.querySelectorAll('[data-delphoto]').forEach((button) => { button.disabled = busy; });
}

function renderPhotoList(vehicle = state.photoVehicle) {
  const wrap = $('photoList');
  if (!wrap) return;
  const images = Array.isArray(vehicle?.images) ? vehicle.images : [];
  state.photoVehicle = vehicle ? { id: vehicle.id, images } : null;
  if (!state.selectedPendingPhoto && !images.includes(state.selectedVehiclePhoto)) {
    state.selectedVehiclePhoto = images[0] || '';
  }

  const savedCards = images.map((url, index) => {
    const selected = !state.selectedPendingPhoto && url === state.selectedVehiclePhoto;
    const positionLabel = index === 0 ? 'Principal' : `Foto ${index + 1}`;
    return `
      <div class="photo-item ${selected ? 'is-selected' : ''}" data-photo-select="${escape(url)}" draggable="true" tabindex="0" role="button" aria-pressed="${selected}" aria-describedby="photoReorderHelp">
        <img src="${escape(url)}" alt="Foto ${index + 1} del vehículo" loading="lazy" draggable="false" />
        <div class="photo-item__footer">
          <span>${positionLabel}</span>
          <span class="photo-item__drag-handle" aria-hidden="true" title="Arrastrar para reordenar">⠿</span>
          <button class="btn btn-danger" type="button" data-delphoto="${escape(vehicle.id)}" data-url="${escape(url)}">Eliminar</button>
        </div>
      </div>
    `;
  }).join('');

  const pendingCards = state.pendingVehiclePhotos.map((photo, index) => {
    const selected = photo.key === state.selectedPendingPhoto;
    const position = images.length + index;
    return `
      <div class="photo-item ${selected ? 'is-selected' : ''}" data-pending-photo="${photo.key}" draggable="true" tabindex="0" role="button" aria-pressed="${selected}" aria-describedby="photoReorderHelp">
        ${pendingPhotoPreview(photo)}
        <div class="photo-item__footer photo-item__footer--pending">
          <div class="photo-item__caption">
            <span>${position === 0 ? 'Principal' : `Foto ${position + 1}`}</span>
            <span class="photo-item__name" title="${escape(photo.name)}">${escape(photo.name)}</span>
          </div>
          <span class="photo-item__drag-handle" aria-hidden="true" title="Arrastrar para reordenar">⠿</span>
        </div>
      </div>
    `;
  }).join('');

  wrap.innerHTML = savedCards + pendingCards || `<div class="empty-inline">${vehicle ? 'Sin fotos cargadas.' : 'Las fotos cargadas aparecerán acá.'}</div>`;
  updateSelectedPhotoActions();
}

function clearPhotoDropIndicators() {
  const wrap = $('photoList');
  if (!wrap) return;
  wrap.classList.remove('is-dragging');
  wrap.querySelectorAll('.photo-item').forEach((item) => {
    item.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
  });
}

function photoDropPosition(item, event) {
  const bounds = item.getBoundingClientRect();
  return event.clientX >= bounds.left + (bounds.width / 2) ? 'after' : 'before';
}

function movePhotoInList(items, from, to, position) {
  const [item] = items.splice(from, 1);
  const target = to - Number(from < to) + Number(position === 'after');
  items.splice(target, 0, item);
}

async function reorderPhoto(vehicleId, draggedUrl, targetUrl, position = 'before') {
  if (!vehicleId || !draggedUrl || !targetUrl || draggedUrl === targetUrl || state.photoReorderSaving || state.vehicleSaving) return;
  state.photoReorderSaving = true;
  updateSelectedPhotoActions();
  try {
    const { data, error } = await sb.from('vehicles').select('images').eq('id', vehicleId).single();
    if (error) throw error;
    const images = Array.isArray(data?.images) ? [...data.images] : [];
    const draggedIndex = images.indexOf(draggedUrl);
    const targetIndex = images.indexOf(targetUrl);
    if (draggedIndex === -1 || targetIndex === -1) return;
    movePhotoInList(images, draggedIndex, targetIndex, position);

    const { error: updateError } = await sb.from('vehicles').update({ images }).eq('id', vehicleId);
    if (updateError) throw updateError;
    if (currentVehicleId() === vehicleId) renderPhotoList({ id: vehicleId, images });
    showMsg('Orden de fotos actualizado.', true);
    await loadRows();
  } catch (error) {
    console.error(error);
    showMsg(error.message || 'No se pudo actualizar el orden de las fotos.', false);
    const currentVehicle = vehicleId ? await getVehicleById(vehicleId).catch(() => null) : null;
    if (currentVehicle && currentVehicleId() === vehicleId) renderPhotoList(currentVehicle);
  } finally {
    state.photoReorderSaving = false;
    state.draggedVehiclePhoto = null;
    clearPhotoDropIndicators();
    updateSelectedPhotoActions();
  }
}

function selectVehiclePhoto(card) {
  state.selectedPendingPhoto = card.dataset.pendingPhoto || '';
  state.selectedVehiclePhoto = card.dataset.photoSelect || '';
  $('photoList').querySelectorAll('.photo-item').forEach((item) => {
    item.classList.toggle('is-selected', item === card);
    item.setAttribute('aria-pressed', String(item === card));
  });
  updateSelectedPhotoActions();
}

function bindPhotoDragAndDrop() {
  const wrap = $('photoList');
  if (!wrap) return;

  wrap.addEventListener('click', (event) => {
    const card = event.target.closest('.photo-item');
    if (card && !event.target.closest('button') && !state.vehicleSaving) selectVehiclePhoto(card);
  });

  wrap.addEventListener('keydown', (event) => {
    if (state.vehicleSaving || !event.target.matches('.photo-item') || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    selectVehiclePhoto(event.target);
  });

  wrap.addEventListener('dragstart', (event) => {
    const item = event.target.closest('.photo-item');
    if (!item || event.target.closest('button') || state.vehicleSaving || state.photoReorderSaving) {
      event.preventDefault();
      return;
    }
    const pending = Boolean(item.dataset.pendingPhoto);
    const key = item.dataset.pendingPhoto || item.dataset.photoSelect;
    state.draggedVehiclePhoto = { key, pending };
    selectVehiclePhoto(item);
    wrap.classList.add('is-dragging');
    item.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', key);
  });

  const targetPhoto = (event) => {
    const drag = state.draggedVehiclePhoto;
    const item = event.target.closest('.photo-item');
    if (!drag || !item || state.vehicleSaving) return null;
    const key = drag.pending ? item.dataset.pendingPhoto : item.dataset.photoSelect;
    return key && key !== drag.key ? { item, key } : null;
  };

  wrap.addEventListener('dragover', (event) => {
    wrap.querySelectorAll('.is-drop-before, .is-drop-after').forEach((photo) => photo.classList.remove('is-drop-before', 'is-drop-after'));
    const target = targetPhoto(event);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    target.item.classList.add(`is-drop-${photoDropPosition(target.item, event)}`);
  });

  wrap.addEventListener('drop', async (event) => {
    const target = targetPhoto(event);
    if (!target) return clearPhotoDropIndicators();
    event.preventDefault();
    const { key, pending } = state.draggedVehiclePhoto;
    state.draggedVehiclePhoto = null;
    const position = photoDropPosition(target.item, event);
    if (pending) {
      const photos = state.pendingVehiclePhotos;
      const from = photos.findIndex((photo) => photo.key === key);
      const to = photos.findIndex((photo) => photo.key === target.key);
      if (from !== -1 && to !== -1) {
        movePhotoInList(photos, from, to, position);
        renderPhotoList();
      }
      clearPhotoDropIndicators();
      return;
    }
    await reorderPhoto(currentVehicleId(), key, target.key, position);
  });

  wrap.addEventListener('dragend', () => {
    state.draggedVehiclePhoto = null;
    clearPhotoDropIndicators();
  });
}

function movePendingPhoto(direction) {
  const photos = state.pendingVehiclePhotos;
  const from = photos.findIndex((photo) => photo.key === state.selectedPendingPhoto);
  const to = from + direction;
  if (from === -1 || to < 0 || to >= photos.length) return;
  movePhotoInList(photos, from, to, direction < 0 ? 'before' : 'after');
  renderPhotoList();
  if ((direction < 0 ? $('photoMoveLeft') : $('photoMoveRight')).disabled) {
    $('photoList').querySelector('[data-pending-photo].is-selected')?.focus();
  }
}

function removePendingPhoto() {
  const photos = state.pendingVehiclePhotos;
  const index = photos.findIndex((photo) => photo.key === state.selectedPendingPhoto);
  if (index === -1) return;
  const [removed] = photos.splice(index, 1);
  if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl);
  state.selectedPendingPhoto = (photos[index] || photos[index - 1])?.key || '';
  renderPhotoList();
}

function moveSelectedPhoto(direction) {
  if (state.selectedPendingPhoto) return movePendingPhoto(direction);
  const images = state.photoVehicle?.images || [];
  const selected = state.selectedVehiclePhoto;
  const target = images[images.indexOf(selected) + direction];
  return reorderPhoto(currentVehicleId(), selected, target, direction < 0 ? 'before' : 'after');
}

function supabaseStoragePathFromPublicUrl(url) {
  const marker = '/storage/v1/object/public/vehicles/';
  const index = url.indexOf(marker);
  return index === -1 ? null : url.slice(index + marker.length);
}

function cpanelStoragePathFromPublicUrl(url) {
  try {
    const pathname = new URL(String(url || ''), window.location.href).pathname;
    const marker = '/uploads/vehicles/';
    const index = pathname.indexOf(marker);
    return index === -1 ? null : decodeURIComponent(pathname.slice(index + marker.length));
  } catch (error) {
    return null;
  }
}

function vehicleStorageEndpoint() {
  return String(window.RG?.VEHICLE_STORAGE_ENDPOINT || '/api/vehicle-images.php').trim();
}

async function cpanelStorageRequest({ formData = null, payload = null } = {}) {
  const { data, error } = await sb.auth.getSession();
  if (error) throw error;
  const session = data?.session || state.session;
  if (!session?.access_token) throw new Error('La sesión venció. Volvé a ingresar al panel.');
  state.session = session;

  const headers = {
    Authorization: `Bearer ${session.access_token}`,
  };
  if (payload) headers['Content-Type'] = 'application/json';

  const response = await fetch(vehicleStorageEndpoint(), {
    method: 'POST',
    headers,
    body: formData || JSON.stringify(payload || {}),
  });

  const responseText = await response.text();
  let result = {};
  try {
    result = responseText ? JSON.parse(responseText) : {};
  } catch (error) {
    result = {};
  }

  if (!response.ok) {
    const fallback = response.status === 404
      ? 'El servicio de imágenes todavía no está publicado en cPanel.'
      : `No se pudo completar la operación de archivos (${response.status}).`;
    throw new Error(result.error || fallback);
  }

  return result;
}

async function deletePhoto(vehicleId, url) {
  if (state.vehicleSaving || state.photoReorderSaving) return;
  if (!confirm('¿Eliminar esta foto?')) return;
  state.photoReorderSaving = true;
  updateSelectedPhotoActions();
  try {
    const { data, error } = await sb.from('vehicles').select('images').eq('id', vehicleId).single();
    if (error) throw error;

    const nextImages = (data.images || []).filter((item) => item !== url);
    const cpanelPath = cpanelStoragePathFromPublicUrl(url);
    const supabasePath = supabaseStoragePathFromPublicUrl(url);
    if (cpanelPath) {
      await cpanelStorageRequest({ payload: { action: 'delete', path: cpanelPath } });
    } else if (supabasePath) {
      const { error: storageError } = await sb.storage.from('vehicles').remove([supabasePath]);
      if (storageError) console.warn(storageError.message);
    }
    const { error: updateError } = await sb.from('vehicles').update({ images: nextImages }).eq('id', vehicleId);
    if (updateError) throw updateError;

    if (currentVehicleId() === vehicleId) renderPhotoList({ id: vehicleId, images: nextImages });
    showMsg('Foto eliminada.', true);
    await loadRows();
  } catch (error) {
    console.error(error);
    showMsg(error.message || 'No se pudo eliminar la foto.', false);
  } finally {
    state.photoReorderSaving = false;
    updateSelectedPhotoActions();
  }
}

async function uploadPendingVehiclePhotos(photos, vehicleId) {
  for (const photo of photos) {
    if (photo.uploadedUrl) continue;
    const file = photo.uploadFile;
    const formData = new FormData();
    formData.append('action', 'upload');
    formData.append('vehicle_id', String(vehicleId));
    formData.append('image', file, file.name);
    try {
      const result = await cpanelStorageRequest({ formData });
      if (!result.url) throw new Error('cPanel no devolvió la URL de la imagen.');
      photo.uploadedUrl = new URL(result.url, window.location.href).href;
    } catch (error) {
      throw new Error(`No se pudo subir ${photo.name}. ${error.message}`);
    }
  }
  return photos.map((photo) => photo.uploadedUrl);
}

async function getVehicleById(id) {
  const { data, error } = await sb.from('vehicles').select('*').eq('id', id).single();
  if (error) throw error;
  if (data && !Object.prototype.hasOwnProperty.call(data, 'plate')) supportsPlate = false;
  return { plate: null, ...data };
}

function renderPostSaveActions(vehicle, highlight = true) {
  const box = $('postSaveActions');
  if (!box || !vehicle) return;
  box.hidden = false;
  box.classList.toggle('is-highlight', !!highlight);
  box.innerHTML = `
    <div>
      <strong>${highlight ? 'Vehículo guardado correctamente.' : 'Acciones rápidas disponibles.'}</strong>
      <p>${window.RGShared.escapeHTML(vehicle.title || 'Vehículo')} quedó listo. Podés abrir la publicación, simular financiación o descargar la ficha comercial.</p>
    </div>
    <div class="post-save-buttons">
      <a class="btn btn-ghost" href="${window.RGShared.vehicleUrl(vehicle.id)}" target="_blank" rel="noreferrer">Ver publicación</a>
      <a class="btn btn-soft" href="./inspections.html?vehicle_id=${encodeURIComponent(vehicle.id)}">Peritaje</a>
      <button class="btn btn-soft" type="button" data-edit-photos="${vehicle.id}">Editar fotos</button>
      ${commercialActionHTML(vehicle)}
      <button class="btn btn-soft" type="button" data-complete-advanced="${vehicle.id}">Completar ficha avanzada</button>
      <button class="btn btn-soft" type="button" data-duplicate="${vehicle.id}">Duplicar unidad</button>
      <button class="btn btn-ghost" type="button" data-vehicle-panel-target="prices">Ir al listado de precios</button>
      ${vehicleFinancingAvailable(vehicle) ? `<a class="btn btn-soft" href="${window.RGShared.financingUrl(vehicle)}" target="_blank" rel="noreferrer">Financiación</a>` : ''}
      <button class="btn btn-soft" type="button" data-quick-download="${vehicle.id}">Descargar ficha</button>
    </div>
  `;
}


function adminCardHTML(vehicle) {
  const image = window.RGShared.firstImage(vehicle);
  const plate = window.RGShared.normalizePlate(vehicle.plate || '');
  const tags = [
    vehicle.featured ? '<span class="inline-tag">Destacado</span>' : '',
    vehicle.is_recent ? '<span class="inline-tag">Recién ingresado</span>' : '',
    vehicle.outlet ? '<span class="inline-tag">Outlet</span>' : '',
    vehicleFinancingAvailable(vehicle) ? '<span class="inline-tag">Financiación</span>' : '',
    vehicleInsuranceAvailable(vehicle) ? '<span class="inline-tag">Seguro</span>' : '',
  ].filter(Boolean).join('');

  return `
    <article class="admin-result-card">
      <div class="admin-result-media">
        ${image ? `<img src="${image}" alt="${window.RGShared.escapeHTML(vehicle.title || 'Vehículo')}" loading="lazy">` : '<div class="media-placeholder">Sin foto</div>'}
        <span class="status-pill ${window.RGShared.statusClass(vehicle.status)}">${window.RGShared.statusLabel(vehicle.status)}</span>
      </div>
      <div class="admin-result-body">
        <div class="admin-result-head">
          <div>
            <h3>${window.RGShared.escapeHTML(vehicle.title || 'Vehículo')}</h3>
            <p>${window.RGShared.escapeHTML([vehicle.brand, vehicle.model].filter(Boolean).join(' · ') || window.RGShared.categoryLabel(vehicle.category))}</p>
          </div>
          <div class="inline-tag-wrap">${tags}</div>
        </div>
        <div class="admin-result-meta">
          <span><strong>Patente:</strong> ${plate || '-'}</span>
          <span><strong>Año:</strong> ${window.RGShared.textOrDash(vehicle.year)}</span>
          <span><strong>Km:</strong> ${window.RGShared.formatKm(vehicle.km)}</span>
          <span><strong>Precio:</strong> ${window.RGShared.formatPrice(vehicle.price, vehicle.currency)}</span>
          ${vehicleMinimumDownPayment(vehicle) ? `<span><strong>Entrega mínima:</strong> ${window.RGShared.formatPrice(vehicleMinimumDownPayment(vehicle), vehicle.currency)}</span>` : ''}
        </div>
        <div class="table-actions">
          <button class="btn btn-soft" type="button" data-edit="${vehicle.id}">Editar</button>
          <a class="btn btn-ghost" href="./inspections.html?vehicle_id=${encodeURIComponent(vehicle.id)}">Peritaje</a>
          <button class="btn btn-ghost" type="button" data-download="${vehicle.id}">Ficha</button>
          ${commercialActionHTML(vehicle)}
          <a class="btn btn-ghost" href="${window.RGShared.vehicleUrl(vehicle.id)}" target="_blank" rel="noreferrer">Ver</a>
          <button class="btn btn-danger" type="button" data-del="${vehicle.id}">Eliminar</button>
        </div>
        <div class="table-actions compact-status-actions">
          <button class="btn btn-ghost" type="button" data-st="${vehicle.id}" data-v="available">Disponible</button>
          <button class="btn btn-ghost" type="button" data-st="${vehicle.id}" data-v="incoming">Próximo a ingresar</button>
          <button class="btn btn-ghost" type="button" data-st="${vehicle.id}" data-v="sold">Vendido</button>
          <button class="btn btn-ghost" type="button" data-st="${vehicle.id}" data-v="hidden">Ocultar</button>
        </div>
      </div>
    </article>
  `;
}

function filteredVehicleRows() {
  let rows = [...state.vehicles];
  const status = state.vehicleStatusFilter;
  const search = state.vehicleSearch;

  if (status !== 'all') rows = rows.filter((item) => item.status === status);
  if (search) {
    rows = rows.filter((vehicle) => [vehicle.title, vehicle.brand, vehicle.model, vehicle.category, vehicle.plate].join(' ').toLowerCase().includes(search));
  }
  return rows;
}

function quickStatusHTML(vehicleId) {
  const status = state.quickPriceStatus[String(vehicleId)];
  if (!status) return '<span class="quick-row-status" aria-live="polite"></span>';
  const className = status.saving ? 'is-saving' : status.warning ? 'is-warning' : status.ok === false ? 'is-error' : 'is-ok';
  return `<span class="quick-row-status ${className}" aria-live="polite">${escape(status.message || '')}</span>`;
}

function vehicleStatusOptionsHTML(current) {
  const options = [
    ['available', 'Disponible'],
    ['incoming', 'Próximo a ingresar'],
    ['reserved', 'Reservado'],
    ['sold', 'Vendido'],
    ['hidden', 'Oculto'],
  ];
  return options.map(([value, label]) => `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`).join('');
}

function quickSaveButtonLabel(vehicleId) {
  const status = state.quickPriceStatus[String(vehicleId)];
  if (status?.saving) return 'Guardando…';
  if (status?.warning) return 'Guardado';
  if (status?.ok === false) return 'Error';
  if (status?.message === 'Guardado') return 'Guardado';
  return 'Guardar';
}

function quickPriceRowHTML(vehicle) {
  const image = window.RGShared.firstImage(vehicle);
  const updated = vehicle.updated_at || vehicle.created_at || '';
  const rowStatus = state.quickPriceStatus[String(vehicle.id)];
  const saveDisabled = rowStatus?.saving ? 'disabled' : '';
  return `
    <tr data-quick-price-row="${vehicle.id}">
      <td>
        <div class="quick-vehicle-cell">
          ${image ? `<img src="${image}" alt="${escape(vehicle.title || 'Vehículo')}" loading="lazy">` : '<div class="quick-vehicle-thumb">Sin foto</div>'}
          <div>
            <strong>${escape(vehicle.title || 'Vehículo')}</strong>
            <span>${escape([vehicle.brand, vehicle.model, vehicle.year].filter(Boolean).join(' · ') || window.RGShared.categoryLabel(vehicle.category))}</span>
          </div>
        </div>
      </td>
      <td>${escape(window.RGShared.normalizePlate(vehicle.plate || '') || '-')}</td>
      <td><select class="select quick-status-select" data-price-status="${vehicle.id}">${vehicleStatusOptionsHTML(vehicle.status || 'available')}</select></td>
      <td><input class="input quick-price-input quick-money-input" data-price-value="${vehicle.id}" value="${formatVehiclePriceInput(vehicle.price, { emptyAsConsult: true })}" autocomplete="off" /></td>
      <td><input class="input quick-minimum-input quick-money-input" data-price-minimum="${vehicle.id}" value="${formatNumberWithDots(vehicleMinimumDownPayment(vehicle) ?? '')}" inputmode="numeric" autocomplete="off" placeholder="Opcional" /></td>
      <td><select class="select quick-currency-select" data-price-currency="${vehicle.id}"><option value="ARS" ${vehicle.currency !== 'USD' ? 'selected' : ''}>ARS</option><option value="USD" ${vehicle.currency === 'USD' ? 'selected' : ''}>USD</option></select></td>
      <td><span>${escape(updated ? formatDateTime(updated) : '-')}</span>${quickStatusHTML(vehicle.id)}</td>
      <td>
        <div class="quick-actions">
          <button type="button" class="btn btn-primary" data-price-save="${vehicle.id}" ${saveDisabled}>${escape(quickSaveButtonLabel(vehicle.id))}</button>
          <button type="button" class="btn btn-ghost" data-edit="${vehicle.id}">Editar ficha</button>
          ${commercialActionHTML(vehicle)}
          <a class="btn btn-ghost" href="./inspections.html?vehicle_id=${encodeURIComponent(vehicle.id)}">Peritaje</a>
          <a class="btn btn-ghost" href="${window.RGShared.vehicleUrl(vehicle.id)}" target="_blank" rel="noreferrer">Ver</a>
        </div>
      </td>
    </tr>
  `;
}

function renderQuickPrices(rows = filteredVehicleRows()) {
  const body = $('quickPricesRows');
  const meta = $('quickPricesMeta');
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="8"><div class="empty-state compact-empty"><strong>Sin resultados.</strong><span>Probá con otra búsqueda o ajustá el filtro de estado.</span></div></td></tr>';
    if (meta) meta.textContent = 'No encontramos unidades para editar con ese filtro.';
    return;
  }
  body.innerHTML = rows.map(quickPriceRowHTML).join('');
  if (meta) meta.textContent = `${rows.length} unidad${rows.length === 1 ? '' : 'es'} lista${rows.length === 1 ? '' : 's'} para edición rápida.`;
}

function setQuickPriceStatus(vehicleId, message, options = {}) {
  state.quickPriceStatus[String(vehicleId)] = {
    message,
    saving: !!options.saving,
    warning: !!options.warning,
    ok: options.ok !== false,
  };
  renderQuickPrices();
}

function filterRowsLocally() {
  const results = $('rows');
  const meta = $('adminSearchMeta');
  if (!results) return;

  const rows = filteredVehicleRows();

  if (!rows.length) {
    results.innerHTML = '<div class="empty-state compact-empty"><strong>Sin resultados.</strong><span>Probá con otra búsqueda o ajustá el filtro de estado.</span></div>';
    if (meta) meta.textContent = state.vehicleSearch || state.vehicleStatusFilter !== 'all' ? 'No encontramos coincidencias para ese filtro.' : 'Todavía no hay vehículos cargados.';
    renderQuickPrices(rows);
    return;
  }

  results.innerHTML = rows.map(adminCardHTML).join('');
  if (meta) meta.textContent = `${rows.length} vehículo${rows.length === 1 ? '' : 's'} listados.`;
  renderQuickPrices(rows);
  renderOverview();
}

async function loadRows() {
  const results = $('rows');
  if (!results) return;
  results.innerHTML = '<div class="empty-state compact-empty"><strong>Cargando stock…</strong><span>Esperá un momento.</span></div>';
  const { data, error } = await sb.from('vehicles').select('*').order('featured', { ascending: false }).order('created_at', { ascending: false });
  if (error) {
    showMsg(error.message, false);
    results.innerHTML = '<div class="empty-state compact-empty"><strong>No pudimos cargar el stock.</strong><span>Revisá la configuración de Supabase.</span></div>';
    return;
  }
  state.vehicles = (data || []).map((item) => ({ plate: null, ...item }));
  if (state.vehicles.length && !Object.prototype.hasOwnProperty.call(state.vehicles[0], 'plate')) supportsPlate = false;
  if (state.vehicles.length) {
    supportsVehicleLifecycle = Object.prototype.hasOwnProperty.call(state.vehicles[0], 'published_at')
      && Object.prototype.hasOwnProperty.call(state.vehicles[0], 'sold_at');
  }
  const plateField = $('plate');
  if (plateField) plateField.disabled = !supportsPlate;
  filterRowsLocally();
}

async function saveVehicle(triggerButton = $('save')) {
  if (state.vehicleSaving || state.photoReorderSaving) return;
  hideMsg();
  const id = $('id').value || null;
  const minimumDownPayment = parseMoneyField('minimum_down_payment');
  const payload = {
    title: $('title').value.trim(),
    brand: $('brand').value.trim() || null,
    model: $('model').value.trim() || null,
    year: $('year').value ? Number($('year').value) : null,
    ...(supportsPlate ? { plate: window.RGShared.normalizePlate($('plate').value) || null } : {}),
    km: $('km').value ? Number($('km').value) : null,
    price: parseMoneyField('price'),
    minimum_down_payment: minimumDownPayment,
    currency: $('currency').value || 'ARS',
    category: $('category').value || 'auto',
    status: $('status').value,
    featured: boolValue('featured'),
    description: $('description').value.trim() || null,
    engine: $('engine').value.trim() || null,
    transmission: $('transmission').value.trim() || null,
    drivetrain: $('drivetrain').value.trim() || null,
    color: $('color').value.trim() || null,
    doors: $('doors').value ? Number($('doors').value) : null,
    fuel_type: $('fuel_type').value.trim() || null,
    vehicle_condition: $('vehicle_condition').value.trim() || null,
    featured_equipment: multilineListValue('featured_equipment'),
    is_recent: boolValue('is_recent'),
    outlet: boolValue('outlet'),
    insurance_available: boolValue('insurance_available'),
    financing_enabled: boolValue('financing_enabled'),
    private_financing_enabled: boolValue('private_financing_enabled'),
    finance_max_months: $('finance_max_months').value ? Number($('finance_max_months').value) : null,
    stock_alert_days: $('stock_alert_days')?.value ? Number($('stock_alert_days').value) : null,
    finance_entities: listValue('finance_entities'),
    finance_note: $('finance_note').value.trim() || null,
  };
  const existingVehicle = id ? state.vehicles.find((item) => String(item.id) === String(id)) : null;
  const vehicleTimestamp = new Date().toISOString();
  if (supportsVehicleLifecycle && payload.status !== 'hidden') payload.published_at = existingVehicle?.published_at || vehicleTimestamp;
  if (supportsVehicleLifecycle && payload.status === 'sold') payload.sold_at = existingVehicle?.sold_at || vehicleTimestamp;

  if (!payload.title) return showMsg('El título es obligatorio.', false);
  if (payload.price != null && !Number.isFinite(payload.price)) return showMsg('Ingresá un precio válido o escribí “Consultar”.', false);
  if (minimumDownPayment != null && (!Number.isFinite(minimumDownPayment) || minimumDownPayment < 0)) return showMsg('La entrega mínima no puede ser negativa.', false);

  const saveButton = triggerButton || $('save');
  const originalText = saveButton?.textContent || '';
  const saveControls = ['save', 'savePublish', 'saveHidden', 'choosePhotos', 'clear', 'newVehicleBtn']
    .map($).filter((control) => control && !control.disabled);
  const photos = [...state.pendingVehiclePhotos];
  state.vehicleSaving = true;
  saveControls.forEach((control) => { control.disabled = true; });
  if (saveButton) saveButton.textContent = 'Guardando…';
  updateSelectedPhotoActions();
  let createdPhotoDraft = false;

  try {
    await Promise.all(photos.map((photo) => photo.ready));
    const invalidPhoto = photos.find((photo) => photo.error);
    if (invalidPhoto) throw new Error(`${invalidPhoto.name}. ${invalidPhoto.error}`);

    let savedId = id;
    let compatibility = {};
    if (!id) {
      const { published_at, sold_at, ...draftFields } = payload;
      const initialPayload = photos.length ? { ...draftFields, status: 'hidden' } : payload;
      const response = await writeVehicleWithSchemaFallback(
        initialPayload,
        (insertPayload) => sb.from('vehicles').insert(insertPayload).select('id').single()
      );
      if (response.error) throw response.error;
      compatibility = response.compatibility;
      savedId = response.data.id;
      $('id').value = savedId;
      createdPhotoDraft = photos.length > 0;
    }

    if (photos.length) {
      const newUrls = await uploadPendingVehiclePhotos(photos, savedId);
      const currentVehicle = await getVehicleById(savedId);
      const existingImages = (Array.isArray(currentVehicle.images) ? currentVehicle.images : [])
        .filter((url) => !newUrls.includes(url));
      payload.images = [...existingImages, ...newUrls];
    }

    if (id || photos.length) {
      const response = await writeVehicleWithSchemaFallback(
        payload,
        (updatePayload) => sb.from('vehicles').update(updatePayload).eq('id', savedId)
      );
      if (response.error) throw response.error;
      createdPhotoDraft = false;
      compatibility = {
        lifecycle: compatibility.lifecycle || response.compatibility.lifecycle,
        minimumDownPayment: compatibility.minimumDownPayment || response.compatibility.minimumDownPayment,
        plate: compatibility.plate || response.compatibility.plate,
      };
    }

    if (photos.length) {
      resetPendingVehiclePhotos();
      renderPhotoList({ id: savedId, images: payload.images });
    }

    lastSavedVehicle = await getVehicleById(savedId);
    prepareCommercialSale(lastSavedVehicle, existingVehicle?.status);
    renderPostSaveActions(lastSavedVehicle, true);
    showMsg(vehicleCompatibilityMessage(compatibility), true);
    fillForm(lastSavedVehicle);
    await loadRows();
    await loadVehicleAlerts();
    setView('vehicles');
  } catch (error) {
    console.error(error);
    const message = String(error?.message || '');
    if (message.toLowerCase().includes('column') && (message.includes('engine') || message.includes('featured_equipment') || message.includes('fuel_type'))) {
      showMsg('Faltan las nuevas columnas de ficha técnica en la tabla vehicles. Ejecutá primero la migración SQL y luego volvé a guardar.', false);
    } else {
      const draftMessage = createdPhotoDraft ? ' La unidad quedó oculta. Corregí la carga y volvé a guardar.' : '';
      showMsg((message || 'No se pudo guardar.') + draftMessage, false);
    }
  } finally {
    state.vehicleSaving = false;
    saveControls.forEach((control) => { control.disabled = false; });
    if (saveButton) saveButton.textContent = originalText;
    updateSelectedPhotoActions();
  }
}

async function saveVehicleWithStatus(status, triggerButton = null) {
  if (state.vehicleSaving || state.photoReorderSaving) return;
  if ($('status')) $('status').value = status;
  await saveVehicle(triggerButton);
}

async function saveQuickVehicleRow(id) {
  const priceInput = document.querySelector(`[data-price-value="${id}"]`);
  const price = parseMoneyInputValue(priceInput?.value || '', { allowConsult: true });
  const minimumInput = document.querySelector(`[data-price-minimum="${id}"]`);
  const minimumDownPayment = parseMoneyInputValue(minimumInput?.value || '');
  if (price != null && !Number.isFinite(price)) {
    setQuickPriceStatus(id, 'Usá un importe o “Consultar”', { ok: false });
    priceInput?.focus();
    return;
  }
  if (minimumDownPayment != null && (!Number.isFinite(minimumDownPayment) || minimumDownPayment < 0)) {
    setQuickPriceStatus(id, 'Entrega inválida', { ok: false });
    minimumInput?.focus();
    return;
  }

  const payload = {
    price,
    minimum_down_payment: minimumDownPayment,
    currency: document.querySelector(`[data-price-currency="${id}"]`)?.value || 'ARS',
    status: document.querySelector(`[data-price-status="${id}"]`)?.value || 'available',
    updated_at: new Date().toISOString(),
  };
  const existingVehicle = state.vehicles.find((item) => String(item.id) === String(id));
  if (supportsVehicleLifecycle && payload.status !== 'hidden') payload.published_at = existingVehicle?.published_at || payload.updated_at;
  if (supportsVehicleLifecycle && payload.status === 'sold') payload.sold_at = existingVehicle?.sold_at || payload.updated_at;

  setQuickPriceStatus(id, 'Guardando…', { saving: true });
  const response = await writeVehicleWithSchemaFallback(
    payload,
    (quickPayload) => sb.from('vehicles').update(quickPayload).eq('id', id).select('*').single()
  );
  const { data, error } = response;
  if (error) {
    console.error('Quick price update failed', { vehicleId: id, payload, error });
    setQuickPriceStatus(id, error.message || 'Error', { ok: false });
    return;
  }

  state.vehicles = state.vehicles.map((vehicle) => (String(vehicle.id) === String(id) ? { ...vehicle, ...data } : vehicle));
  prepareCommercialSale(data, existingVehicle?.status);
  const warningMessage = response.compatibility.lifecycle
    ? 'Precio guardado. Falta migración para fechas de publicación y venta.'
    : response.compatibility.minimumDownPayment
      ? 'Precio guardado. Falta migración para entrega mínima.'
      : '';
  setQuickPriceStatus(id, warningMessage || 'Guardado', warningMessage ? { warning: true } : {});
  filterRowsLocally();
  renderOverview();
}

function vehicleDuplicatePayload(vehicle) {
  const keys = [
    'brand', 'model', 'year', 'km', 'price', 'currency', 'category', 'description', 'engine',
    'transmission', 'drivetrain', 'color', 'doors', 'fuel_type', 'vehicle_condition',
    'featured_equipment', 'is_recent', 'outlet', 'insurance_available', 'financing_enabled',
    'private_financing_enabled', 'finance_max_months', 'minimum_down_payment', 'finance_entities',
    'finance_note', 'stock_alert_days', 'images',
  ];
  const payload = {
    title: `Copia de ${vehicle.title || 'vehículo'}`,
    status: 'hidden',
    featured: false,
    ...(supportsPlate ? { plate: null } : {}),
  };
  keys.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(vehicle, key) && vehicle[key] !== undefined) payload[key] = vehicle[key];
  });
  payload.minimum_down_payment = vehicleMinimumDownPayment(vehicle);
  payload.is_recent = false;
  return payload;
}

async function duplicateVehicle(id) {
  const source = state.vehicles.find((vehicle) => String(vehicle.id) === String(id)) || await getVehicleById(id);
  if (!source) throw new Error('No encontramos la unidad para duplicar.');
  const payload = vehicleDuplicatePayload(source);
  const response = await writeVehicleWithSchemaFallback(
    payload,
    (duplicatePayload) => sb.from('vehicles').insert(duplicatePayload).select('id').single()
  );
  if (response.error) throw response.error;
  const duplicate = await getVehicleById(response.data.id);
  lastSavedVehicle = duplicate;
  showMsg('Unidad duplicada como oculta. Revisá la ficha antes de publicarla.', true);
  await loadRows();
  if (state.vehicleSaving) return;
  fillForm(duplicate);
  setVehiclePanel('form');
  setVehicleFormMode('advanced');
  resetVehicleFoldState({ advanced: true });
}

function aiAssistantMessage(text, ok = true) {
  const el = $('aiAssistantMessage');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-ok', !!ok);
  el.classList.toggle('is-error', !ok);
}

function vehicleAiInput() {
  return {
    brand: $('brand')?.value?.trim() || null,
    model: $('model')?.value?.trim() || null,
    year: $('year')?.value ? Number($('year').value) : null,
    title: $('title')?.value?.trim() || null,
    km: $('km')?.value ? Number($('km').value) : null,
    engine: $('engine')?.value?.trim() || null,
    transmission: $('transmission')?.value?.trim() || null,
    drivetrain: $('drivetrain')?.value?.trim() || null,
    fuel_type: $('fuel_type')?.value?.trim() || null,
    color: $('color')?.value?.trim() || null,
    featured_equipment: multilineListValue('featured_equipment'),
    status: $('status')?.value || null,
    price: parseFormattedNumber($('price')?.value || ''),
    minimum_down_payment: parseMoneyField('minimum_down_payment'),
    currency: $('currency')?.value || 'ARS',
    category: $('category')?.value || null,
    existing_description: $('description')?.value?.trim() || null,
    notes: $('finance_note')?.value?.trim() || null,
  };
}

function renderAiPreview(suggestion) {
  const wrap = $('aiAssistantPreview');
  if (!wrap) return;
  if (!suggestion) {
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  const highlights = Array.isArray(suggestion.highlights) ? suggestion.highlights : [];
  const warnings = Array.isArray(suggestion.warnings) ? suggestion.warnings : [];
  const equipment = Array.isArray(suggestion.featured_equipment)
    ? suggestion.featured_equipment
    : String(suggestion.featured_equipment || '').split('\n').filter(Boolean);
  wrap.hidden = false;
  wrap.innerHTML = `
    <div class="ai-preview-grid">
      <div><strong>Título sugerido</strong><p>${escape(suggestion.title || 'Sin sugerencia')}</p></div>
      <div><strong>WhatsApp</strong><p>${escape(suggestion.whatsapp_copy || 'Sin sugerencia')}</p></div>
      <div class="ai-preview-wide"><strong>Descripción</strong><p>${escape(suggestion.description || 'Sin sugerencia')}</p></div>
      <div><strong>Puntos destacados</strong><ul>${highlights.map((item) => `<li>${escape(item)}</li>`).join('') || '<li>Sin sugerencias</li>'}</ul></div>
      <div><strong>Equipamiento ordenado</strong><ul>${equipment.map((item) => `<li>${escape(item)}</li>`).join('') || '<li>Sin sugerencias</li>'}</ul></div>
      ${suggestion.social_copy ? `<div class="ai-preview-wide"><strong>Redes</strong><p>${escape(suggestion.social_copy)}</p></div>` : ''}
      ${warnings.length ? `<div class="ai-preview-wide ai-preview-warning"><strong>Advertencias</strong><ul>${warnings.map((item) => `<li>${escape(item)}</li>`).join('')}</ul></div>` : ''}
    </div>
    <div class="lead-admin-row lead-admin-row--split ai-preview-actions">
      <div class="lead-admin-row__main-actions">
        <button type="button" class="btn btn-soft" data-ai-apply="title">Aplicar título</button>
        <button type="button" class="btn btn-soft" data-ai-apply="description">Aplicar descripción</button>
        <button type="button" class="btn btn-soft" data-ai-apply="equipment">Aplicar equipamiento</button>
        <button type="button" class="btn btn-primary" data-ai-apply="all">Aplicar todo</button>
      </div>
      <button type="button" class="btn btn-ghost" data-ai-apply="discard">Descartar</button>
    </div>
  `;
}

async function generateVehicleFichaWithAi() {
  const button = $('generateAiFicha');
  const original = button?.textContent || '';
  state.aiSuggestion = null;
  renderAiPreview(null);
  aiAssistantMessage('Generando propuesta…', true);
  if (button) {
    button.disabled = true;
    button.textContent = 'Generando…';
  }

  try {
    const token = state.session?.access_token || '';
    const response = await fetch(`${String(RG.SUPABASE_URL || '').replace(/\/+$/g, '')}/functions/v1/vehicle-ai-assistant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: RG.SUPABASE_ANON_KEY,
        Authorization: token ? `Bearer ${token}` : `Bearer ${RG.SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ vehicle: vehicleAiInput() }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result?.error || 'No se pudo generar la ficha.');
    if (result?.configured === false) {
      aiAssistantMessage(result.message || 'La función está preparada, pero falta configurar el proveedor de IA en Supabase.', false);
      return;
    }
    state.aiSuggestion = result.suggestion || result;
    renderAiPreview(state.aiSuggestion);
    aiAssistantMessage('Propuesta generada. Revisala antes de aplicar.', true);
  } catch (error) {
    console.error(error);
    const message = error instanceof TypeError && String(error.message || '').toLowerCase().includes('fetch')
      ? 'No se pudo conectar con el asistente IA. Revisá CORS o la configuración de la función en Supabase.'
      : error.message || 'No se pudo generar la ficha con IA.';
    aiAssistantMessage(message, false);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = original;
    }
  }
}

function applyAiSuggestion(part) {
  const suggestion = state.aiSuggestion;
  if (!suggestion || part === 'discard') {
    state.aiSuggestion = null;
    renderAiPreview(null);
    aiAssistantMessage(part === 'discard' ? 'Sugerencia descartada.' : '', true);
    return;
  }
  if ((part === 'title' || part === 'all') && suggestion.title && $('title')) $('title').value = suggestion.title;
  if ((part === 'description' || part === 'all') && suggestion.description && $('description')) $('description').value = suggestion.description;
  if ((part === 'equipment' || part === 'all') && $('featured_equipment')) {
    const equipment = Array.isArray(suggestion.featured_equipment) ? suggestion.featured_equipment : String(suggestion.featured_equipment || '').split('\n');
    $('featured_equipment').value = equipment.filter(Boolean).join('\n');
  }
  aiAssistantMessage('Sugerencia aplicada. Revisá la ficha antes de guardar/publicar.', true);
}

function setRatesMeta(text) {
  if ($('ratesMeta')) $('ratesMeta').textContent = text;
}

function getRateProvider(item) {
  const raw = `${item.entity || ''} ${item.label || ''} ${item.code || ''}`.toLowerCase();
  if (raw.includes('bna') || raw.includes('nación') || raw.includes('nacion') || raw.includes('banco nación') || raw.includes('banco nacion')) return 'BNA';
  if (raw.includes('santander')) return 'Santander';
  if (raw.includes('prendo')) return 'Prendo';
  if (raw.includes('propia') || raw.includes('propio') || raw.includes('interna')) return 'Propia';
  return 'Otras líneas';
}

function groupedRateProfiles() {
  const preferredOrder = ['BNA', 'Santander', 'Prendo', 'Propia', 'Otras líneas'];
  const buckets = new Map(preferredOrder.map((name) => [name, []]));
  state.rateProfiles.forEach((item) => {
    const provider = getRateProvider(item);
    if (!buckets.has(provider)) buckets.set(provider, []);
    buckets.get(provider).push(item);
  });
  return Array.from(buckets.entries()).filter(([provider, items]) => preferredOrder.includes(provider) || items.length);
}


function rateRowHTML(item) {
  const installments = Array.isArray(item.installments) ? item.installments.join(',') : '';
  return `
    <tr>
      <td>
        <input class="input" data-rate-label="${item.code}" value="${escape(item.label || item.code)}" />
        <span class="finance-rate-code">${escape(item.code)}</span>
      </td>
      <td><input class="input" data-rate-entity="${item.code}" value="${escape(item.entity || '')}" placeholder="Entidad" /></td>
      <td><input class="input" data-rate-annual="${item.code}" value="${item.annual_rate ?? ''}" /></td>
      <td><input class="input" data-rate-year-from="${item.code}" value="${item.year_from ?? ''}" /></td>
      <td><input class="input" data-rate-year-to="${item.code}" value="${item.year_to ?? ''}" /></td>
      <td><input class="input" data-rate-installments="${item.code}" value="${installments}" placeholder="12,18,24,36" /></td>
      <td><select class="select" data-rate-active="${item.code}"><option value="true" ${item.active !== false ? 'selected' : ''}>Sí</option><option value="false" ${item.active === false ? 'selected' : ''}>No</option></select></td>
      <td><input class="input" data-rate-notes="${item.code}" value="${escape(item.notes || '')}" placeholder="Notas internas" /></td>
      <td><button class="btn btn-primary" type="button" data-rate-save="${item.code}">Guardar</button></td>
    </tr>
  `;
}

function financeEntityCardHTML([provider, items], index) {
  const helperMap = {
    BNA: 'Espacio preparado para líneas BNA. Cargá tasas reales antes de usarlo comercialmente.',
    Santander: 'Tasas y plazos editables para las líneas comerciales de Santander.',
    Prendo: 'Tasas y plazos editables para las líneas comerciales de Prendo.',
    Propia: 'Líneas internas para financiación propia, listas para actualizar.',
  };
  const helper = helperMap[provider] || 'Otras líneas comerciales cargadas en el simulador.';

  return `
    <details class="admin-fold finance-provider-fold" ${index === 0 ? 'open' : ''}>
      <summary class="admin-fold__summary">
        <div>
          <span class="admin-fold__eyebrow">${escape(provider)}</span>
          <strong>${items.length} línea${items.length === 1 ? '' : 's'} editable${items.length === 1 ? '' : 's'}</strong>
          <p>${items.length ? helper : 'Todavía no hay líneas cargadas para este convenio.'}</p>
        </div>
      </summary>
      <div class="admin-fold__body">
        ${items.length ? `
          <div class="finance-rate-table-wrap">
            <table class="finance-rate-table">
              <thead>
                <tr>
                  <th>Línea</th>
                  <th>Entidad</th>
                  <th>Tasa anual</th>
                  <th>Año desde</th>
                  <th>Año hasta</th>
                  <th>Cuotas</th>
                  <th>Activa</th>
                  <th>Notas internas</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${items.map(rateRowHTML).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="empty-state compact-empty"><strong>Sin líneas cargadas.</strong><span>Cuando agregues perfiles para este convenio, van a aparecer acá.</span></div>'}
      </div>
    </details>
  `;
}

function completeRateProfiles() {
  return state.rateProfiles.filter((profile) => {
    const installments = Array.isArray(profile.installments) ? profile.installments : [];
    const hasRate = Number(profile.annual_rate) > 0 || (profile.quota_factors && Object.keys(profile.quota_factors).length);
    return profile.active !== false && profile.entity && profile.label && installments.length && hasRate;
  });
}

function updateFinanceReadyStatus() {
  const el = $('financeReadyStatus');
  if (!el) return;
  const activeComplete = completeRateProfiles().length;
  el.textContent = activeComplete ? 'Listo para activar' : 'Perfiles incompletos';
  el.classList.toggle('is-available', !!activeComplete);
  el.classList.toggle('is-sold', !activeComplete);
}

function financeProfilesByProvider(provider) {
  return state.rateProfiles.filter((profile) => getRateProvider(profile) === provider);
}

function renderFinanceSimulatorOptions() {
  const entitySelect = $('financeTestEntity');
  const lineSelect = $('financeTestLine');
  const installmentsSelect = $('financeTestInstallments');
  if (!entitySelect || !lineSelect || !installmentsSelect) return;

  const groups = groupedRateProfiles();
  const currentEntity = entitySelect.value || groups.find(([, items]) => items.length)?.[0] || groups[0]?.[0] || '';
  entitySelect.innerHTML = groups.map(([provider, items]) => `<option value="${escape(provider)}" ${provider === currentEntity ? 'selected' : ''}>${escape(provider)} (${items.length})</option>`).join('');

  const selectedEntity = entitySelect.value || currentEntity;
  const lines = financeProfilesByProvider(selectedEntity);
  const currentLine = lineSelect.value;
  lineSelect.innerHTML = lines.length
    ? lines.map((profile) => `<option value="${escape(profile.code)}" ${profile.code === currentLine ? 'selected' : ''}>${escape(profile.label || profile.code)}</option>`).join('')
    : '<option value="">Sin líneas cargadas</option>';

  const selectedProfile = state.rateProfiles.find((profile) => profile.code === lineSelect.value) || lines[0] || null;
  const installments = Array.isArray(selectedProfile?.installments) ? selectedProfile.installments : [];
  const currentInstallments = installmentsSelect.value;
  installmentsSelect.innerHTML = installments.length
    ? installments.map((num) => `<option value="${num}" ${String(num) === String(currentInstallments) ? 'selected' : ''}>${num} cuotas</option>`).join('')
    : '<option value="">Sin cuotas</option>';
}

function estimateFinancePayment(profile, amount, installments) {
  if (!profile || !amount || !installments) return null;
  if (profile.calc_method === 'factor_per_10000' && profile.quota_factors) {
    const factor = Number(profile.quota_factors[String(installments)] || 0);
    if (factor > 0) return (amount / 10000) * factor;
  }
  const annualRate = Number(profile.annual_rate || 0);
  if (!annualRate) return amount / installments;
  const monthlyRate = annualRate / 100 / 12;
  if (!monthlyRate) return amount / installments;
  const pow = Math.pow(1 + monthlyRate, installments);
  return amount * ((monthlyRate * pow) / (pow - 1));
}

function syncFinanceAmountFromPrice() {
  const price = Number($('financeTestPrice')?.value || 0);
  const downPayment = Number($('financeTestDownPayment')?.value || 0);
  const amountInput = $('financeTestAmount');
  if (!amountInput || amountInput.value) return;
  if (price > 0) amountInput.value = Math.max(price - downPayment, 0);
}

function runFinanceSimulator() {
  const result = $('financeTestResult');
  if (!result) return;
  syncFinanceAmountFromPrice();
  const amount = Number($('financeTestAmount')?.value || 0);
  const installments = Number($('financeTestInstallments')?.value || 0);
  const year = Number($('financeTestYear')?.value || 0);
  const profile = state.rateProfiles.find((item) => item.code === $('financeTestLine')?.value);

  if (!profile || !amount || !installments) {
    result.innerHTML = '<div class="empty-state compact-empty"><strong>Faltan datos.</strong><span>Completá monto a financiar, línea y cuotas para probar el escenario.</span></div>';
    return;
  }

  const payment = estimateFinancePayment(profile, amount, installments);
  const qualifiesByYear = !year || ((!profile.year_from || year >= Number(profile.year_from)) && (!profile.year_to || year <= Number(profile.year_to)));
  const active = profile.active !== false;
  const observations = [
    active ? 'Línea activa.' : 'Línea inactiva.',
    qualifiesByYear ? 'La unidad califica por año/rango.' : 'La unidad no califica por año/rango.',
    profile.notes || '',
  ].filter(Boolean);

  result.innerHTML = `
    <div class="finance-result-grid">
      <div><strong>Monto financiado</strong><span>${window.RGShared.formatPrice(amount, 'ARS')}</span></div>
      <div><strong>Cuota estimada</strong><span>${payment ? window.RGShared.formatPrice(Math.round(payment), 'ARS') : '-'}</span></div>
      <div><strong>Tasa aplicada</strong><span>${profile.calc_method === 'factor_per_10000' ? 'Factor por $10.000' : `${profile.annual_rate || 0}% anual`}</span></div>
      <div><strong>Calificación</strong><span>${active && qualifiesByYear ? 'Califica para prueba interna' : 'Revisar antes de ofrecer'}</span></div>
    </div>
    <p class="field-help">${escape(observations.join(' '))}</p>
  `;
}

function renderRates() {
  const wrap = $('financeEntityCards');
  if (!wrap) return;
  if (!state.rateProfiles.length) {
    wrap.innerHTML = '<div class="empty-state compact-empty"><strong>Sin perfiles de tasas.</strong><span>Corré el SQL de esta versión para crear la tabla finance_rate_profiles.</span></div>';
    renderFinanceSimulatorOptions();
    updateFinanceReadyStatus();
    return;
  }
  wrap.innerHTML = groupedRateProfiles().map(financeEntityCardHTML).join('');
  renderFinanceSimulatorOptions();
  updateFinanceReadyStatus();
  renderOverview();
}

async function loadRates() {
  try {
    const { data, error } = await sb.from('finance_rate_profiles').select('*').order('sort_order', { ascending: true });
    if (error) throw error;
    state.rateProfiles = Array.isArray(data) && data.length ? data : (window.RGFinanceDefaults || []);
    setRatesMeta(`${state.rateProfiles.length} perfiles de tasa cargados.`);
  } catch (error) {
    state.rateProfiles = window.RGFinanceDefaults || [];
    setRatesMeta('Usando perfiles fallback. Corré el SQL para administrarlos desde Supabase.');
  }
  renderRates();
}

async function saveRateProfile(code) {
  const current = state.rateProfiles.find((item) => item.code === code);
  if (!current) return;
  const payload = {
    ...current,
    label: document.querySelector(`[data-rate-label="${code}"]`)?.value?.trim() || current.label || code,
    entity: document.querySelector(`[data-rate-entity="${code}"]`)?.value?.trim() || current.entity || 'Otras líneas',
    annual_rate: Number(document.querySelector(`[data-rate-annual="${code}"]`)?.value || 0) || null,
    fee_pct: 0,
    year_from: Number(document.querySelector(`[data-rate-year-from="${code}"]`)?.value || 0) || null,
    year_to: Number(document.querySelector(`[data-rate-year-to="${code}"]`)?.value || 0) || null,
    installments: (document.querySelector(`[data-rate-installments="${code}"]`)?.value || '').split(',').map((n) => Number(n.trim())).filter(Boolean),
    quota_factors: current.quota_factors || {},
    notes: document.querySelector(`[data-rate-notes="${code}"]`)?.value?.trim() || null,
    active: document.querySelector(`[data-rate-active="${code}"]`)?.value !== 'false',
  };
  const { error } = await sb.from('finance_rate_profiles').upsert(payload, { onConflict: 'code' });
  if (error) throw error;
  await loadRates();
}

async function changePassword() {
  if (state.access?.canChangePassword === false) return alert('Tu perfil no tiene permiso para cambiar la contraseña desde este panel.');
  const password = $('newpass')?.value || '';
  if (password.length < 6) return alert('La contraseña debe tener al menos 6 caracteres.');
  const { error } = await sb.auth.updateUser({ password });
  if (error) return alert(error.message);
  $('newpass').value = '';
  alert('Contraseña actualizada.');
}

function spendPayloadFromValues(values = {}) {
  const month = String(values.spend_month || '').trim().slice(0, 7);
  const source = String(values.source || '').trim().toLowerCase();
  const amount = Number(values.amount);
  const currency = String(values.currency || 'ARS').trim().toUpperCase();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Indicá un mes válido.');
  if (!source) throw new Error('Indicá la fuente publicitaria.');
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Indicá un importe válido.');
  if (!['ARS', 'USD'].includes(currency)) throw new Error('La moneda debe ser ARS o USD.');
  return {
    spend_month: `${month}-01`,
    source,
    campaign: String(values.campaign || '').trim(),
    ad_code: String(values.ad_code || '').trim(),
    amount,
    currency,
    notes: String(values.notes || '').trim() || null,
    updated_at: new Date().toISOString(),
  };
}

async function saveAdSpend() {
  const payload = spendPayloadFromValues({
    spend_month: $('spendMonth')?.value,
    source: $('spendSource')?.value,
    campaign: $('spendCampaign')?.value,
    amount: $('spendAmount')?.value,
    currency: $('spendCurrency')?.value,
  });
  const { error } = await sb.from('ad_spend_monthly').upsert(payload, { onConflict: 'spend_month,source,campaign,ad_code,currency' });
  if (error) throw error;
  await loadAnalyticsViews();
}

function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < csvText.length; index += 1) {
    const char = csvText[index];
    if (char === '"' && quoted && csvText[index + 1] === '"') { field += '"'; index += 1; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (char === ',' && !quoted) { row.push(field); field = ''; continue; }
    if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && csvText[index + 1] === '\n') index += 1;
      row.push(field); field = '';
      if (row.some((item) => item.trim())) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((item) => item.trim())) rows.push(row);
  return rows;
}

async function importAdSpendCsv() {
  const file = $('spendCsv')?.files?.[0];
  if (!file) throw new Error('Seleccioná un archivo CSV.');
  const rows = parseCsvRows(await file.text());
  if (rows.length < 2) throw new Error('El CSV no contiene filas para importar.');
  const headers = rows[0].map((item) => item.replace(/^\ufeff/, '').trim().toLowerCase());
  const payloads = rows.slice(1).map((values) => {
    const item = Object.fromEntries(headers.map((header, index) => [header, values[index] || '']));
    return spendPayloadFromValues(item);
  });
  const { error } = await sb.from('ad_spend_monthly').upsert(payloads, { onConflict: 'spend_month,source,campaign,ad_code,currency' });
  if (error) throw error;
  await loadAnalyticsViews();
}

function bindEvents() {
  bindPhotoDragAndDrop();

  document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  document.querySelectorAll('[data-quick-view]').forEach((button) => {
    button.addEventListener('click', () => {
      const target = button.dataset.quickView;
      setView(target);
      if (target === 'vehicles') $('title')?.focus();
      if (target === 'leads') $('leadSearch')?.focus();
    });
  });
  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => setLeadTab(button.dataset.tab));
  });
  document.querySelectorAll('[data-vehicle-panel]').forEach((button) => {
    button.addEventListener('click', () => setVehiclePanel(button.dataset.vehiclePanel));
  });
  document.querySelectorAll('[data-form-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      const advanced = button.dataset.formMode === 'advanced';
      setVehicleFormMode(button.dataset.formMode);
      if (advanced) resetVehicleFoldState({ advanced: true });
    });
  });

  $('adminSearch')?.addEventListener('input', (event) => {
    state.vehicleSearch = event.target.value.trim().toLowerCase();
    filterRowsLocally();
  });
  setupPriceInputFormatting();
  $('adminVehicleStatusFilter')?.addEventListener('change', (event) => {
    state.vehicleStatusFilter = event.target.value;
    filterRowsLocally();
  });
  $('leadSearch')?.addEventListener('input', (event) => {
    state.leadSearch = event.target.value.trim().toLowerCase();
    renderLeads();
  });
  [
    ['leadDateFrom', 'dateFrom', 'change'],
    ['leadDateTo', 'dateTo', 'change'],
    ['leadAssigneeFilter', 'assignee', 'change'],
    ['leadStageFilter', 'stage', 'change'],
    ['leadCampaignFilter', 'campaign', 'input'],
    ['leadVehicleFilter', 'vehicle', 'input'],
  ].forEach(([id, key, eventName]) => {
    $(id)?.addEventListener(eventName, (event) => {
      const value = String(event.target.value || '').trim();
      state.leadFilters[key] = ['campaign', 'vehicle'].includes(key) ? value.toLowerCase() : value;
      renderLeads();
    });
  });
  [
    ['applicantFitFilter', 'fit'],
    ['applicantStatusFilter', 'status'],
    ['applicantAutomotiveFilter', 'automotive'],
  ].forEach(([id, key]) => {
    $(id)?.addEventListener('change', (event) => {
      state.applicantFilters[key] = String(event.target.value || '');
      renderLeads();
    });
  });
  $('clearLeadFilters')?.addEventListener('click', () => {
    state.leadSearch = '';
    state.leadFilters = { dateFrom: '', dateTo: '', assignee: '', stage: '', campaign: '', vehicle: '' };
    state.applicantFilters = { fit: '', status: '', automotive: '' };
    ['leadSearch', 'leadDateFrom', 'leadDateTo', 'leadAssigneeFilter', 'leadStageFilter', 'leadCampaignFilter', 'leadVehicleFilter', 'applicantFitFilter', 'applicantStatusFilter', 'applicantAutomotiveFilter'].forEach((id) => { if ($(id)) $(id).value = ''; });
    renderLeads();
  });
  $('exportLeadsCsv')?.addEventListener('click', exportLeadsCsv);
  $('metricsPeriodDays')?.addEventListener('change', (event) => {
    state.metricsPeriodDays = Number(event.target.value || 30);
    renderMetricsDashboard();
  });
  $('saveSpend')?.addEventListener('click', async () => {
    try { await saveAdSpend(); alert('Gasto publicitario guardado.'); }
    catch (error) { alert(error.message || 'No se pudo guardar el gasto.'); }
  });
  $('importSpendCsv')?.addEventListener('click', async () => {
    try { await importAdSpendCsv(); alert('Gastos importados correctamente.'); }
    catch (error) { alert(error.message || 'No se pudo importar el CSV.'); }
  });
  $('choosePhotos')?.addEventListener('click', () => $('photos').click());
  $('photos')?.addEventListener('change', (event) => {
    if (!state.vehicleSaving && event.target.files.length) queueVehiclePhotos(Array.from(event.target.files));
  });
  $('newVehicleBtn')?.addEventListener('click', () => {
    clearForm();
    hideMsg();
    setView('vehicles');
    setVehiclePanel('form');
    setVehicleFormMode('quick');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('save')?.addEventListener('click', (event) => saveVehicle(event.currentTarget));
  $('savePublish')?.addEventListener('click', (event) => saveVehicleWithStatus('available', event.currentTarget));
  $('saveHidden')?.addEventListener('click', (event) => saveVehicleWithStatus('hidden', event.currentTarget));
  $('completeAdvanced')?.addEventListener('click', () => {
    setVehiclePanel('form');
    setVehicleFormMode('advanced');
    resetVehicleFoldState({ advanced: true });
  });
  $('generateAiFicha')?.addEventListener('click', generateVehicleFichaWithAi);
  $('clear')?.addEventListener('click', () => {
    clearForm();
    hideMsg();
  });
  $('financeTestRun')?.addEventListener('click', runFinanceSimulator);
  $('financeTestEntity')?.addEventListener('change', () => {
    renderFinanceSimulatorOptions();
    runFinanceSimulator();
  });
  $('financeTestLine')?.addEventListener('change', () => {
    renderFinanceSimulatorOptions();
    runFinanceSimulator();
  });
  ['financeTestPrice', 'financeTestDownPayment'].forEach((id) => {
    $(id)?.addEventListener('input', () => {
      const amountInput = $('financeTestAmount');
      if (amountInput) amountInput.value = '';
      syncFinanceAmountFromPrice();
    });
  });
  $('changePass')?.addEventListener('click', changePassword);
  $('saveMaintenance')?.addEventListener('click', saveVehicleMaintenanceEntry);
  $('downloadMaintenanceSheet')?.addEventListener('click', async () => {
    try {
      const vehicle = currentVehicleId() ? await getVehicleById(currentVehicleId()) : null;
      if (!vehicle) return alert('Seleccioná un vehículo primero.');
      const bucket = vehicleMaintenanceBucket(vehicle.id);
      const items = bucket.loaded ? bucket.items : await loadVehicleMaintenance(vehicle.id, { force: false });
      await downloadVehicleMaintenanceSheet(vehicle, items || []);
    } catch (error) {
      alert(error.message || 'No se pudo generar la ficha de mantenimiento.');
    }
  });
  $('photoMoveLeft')?.addEventListener('click', () => moveSelectedPhoto(-1));
  $('photoMoveRight')?.addEventListener('click', () => moveSelectedPhoto(1));
  $('photoDeleteSelected')?.addEventListener('click', async () => {
    if (state.selectedPendingPhoto) return removePendingPhoto();
    const vehicleId = currentVehicleId();
    if (!vehicleId || !state.selectedVehiclePhoto) return;
    await deletePhoto(vehicleId, state.selectedVehiclePhoto);
  });
  document.addEventListener('input', (event) => {
    const input = event.target.closest?.('[data-price-value], [data-price-minimum]');
    if (!input) return;
    input.value = input.matches('[data-price-value]')
      ? formatVehiclePriceInput(input.value)
      : formatNumberWithDots(input.value);
  });

  document.addEventListener('click', async (event) => {
    const editButton = event.target.closest('[data-edit]');
    const commercialButton = event.target.closest('[data-vehicle-content]');
    const statusButton = event.target.closest('[data-st]');
    const deleteButton = event.target.closest('[data-del]');
    const deletePhotoButton = event.target.closest('[data-delphoto]');
    const downloadButton = event.target.closest('[data-download]');
    const quickDownloadButton = event.target.closest('[data-quick-download]');
    const rateSaveButton = event.target.closest('[data-rate-save]');
    const leadSaveButton = event.target.closest('[data-lead-save]');
    const leadDeleteButton = event.target.closest('[data-lead-delete]');
    const leadDownloadButton = event.target.closest('[data-lead-download]');
    const leadToggleButton = event.target.closest('[data-lead-toggle]');
    const leadArchiveButton = event.target.closest('[data-lead-archive]');
    const leadCopyButton = event.target.closest('[data-lead-copy]');
    const leadContactLink = event.target.closest('[data-lead-contact]');
    const priceSaveButton = event.target.closest('[data-price-save]');
    const duplicateButton = event.target.closest('[data-duplicate]');
    const editPhotosButton = event.target.closest('[data-edit-photos]');
    const completeAdvancedButton = event.target.closest('[data-complete-advanced]');
    const vehiclePanelTarget = event.target.closest('[data-vehicle-panel-target]');
    const aiApplyButton = event.target.closest('[data-ai-apply]');
    const applicantToggleButton = event.target.closest('[data-applicant-toggle]');
    const applicantSaveButton = event.target.closest('[data-applicant-save]');
    const applicantDownloadButton = event.target.closest('[data-applicant-download]');

    if (applicantToggleButton) {
      toggleApplicant(applicantToggleButton.dataset.applicantToggle);
      return;
    }

    if (applicantSaveButton) {
      const original = applicantSaveButton.textContent;
      applicantSaveButton.disabled = true;
      applicantSaveButton.textContent = 'Guardando…';
      try {
        await updateApplicant(applicantSaveButton.dataset.applicantSave);
        alert('Seguimiento del postulante actualizado.');
      } catch (error) {
        alert(error.message || 'No se pudo actualizar el postulante.');
      } finally {
        applicantSaveButton.disabled = false;
        applicantSaveButton.textContent = original;
      }
      return;
    }

    if (applicantDownloadButton) {
      const original = applicantDownloadButton.textContent;
      applicantDownloadButton.disabled = true;
      applicantDownloadButton.textContent = 'Descargando…';
      try {
        await downloadApplicantCv(applicantDownloadButton.dataset.applicantDownload, applicantDownloadButton.dataset.applicantName);
      } catch (error) {
        alert(error.message || 'No se pudo descargar el CV.');
      } finally {
        applicantDownloadButton.disabled = false;
        applicantDownloadButton.textContent = original;
      }
      return;
    }

    if (leadContactLink) {
      markLeadFirstResponse(leadContactLink.dataset.leadContact, leadContactLink.dataset.id)
        .catch((error) => console.warn('No se pudo registrar la primera respuesta:', error.message || error));
      return;
    }

    if (commercialButton && canManageCommercialContent()) {
      try {
        const content = await getCommercialContent();
        await content.open(commercialButton.dataset.vehicleContent, 'post');
      } catch (error) {
        showMsg(error.message || 'No se pudo abrir el contenido comercial.', false);
      }
      return;
    }

    if (editButton) {
      if (state.vehicleSaving) return;
      const vehicle = await getVehicleById(editButton.getAttribute('data-edit'));
      if (state.vehicleSaving) return;
      fillForm(vehicle);
      showMsg('Editando vehículo.', true);
      setView('vehicles');
      setVehiclePanel('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (vehiclePanelTarget) {
      setView('vehicles');
      setVehiclePanel(vehiclePanelTarget.dataset.vehiclePanelTarget);
      return;
    }

    if (aiApplyButton) {
      applyAiSuggestion(aiApplyButton.dataset.aiApply);
      return;
    }

    if (priceSaveButton) {
      await saveQuickVehicleRow(priceSaveButton.dataset.priceSave);
      return;
    }

    if (duplicateButton) {
      if (state.vehicleSaving) return;
      try {
        await duplicateVehicle(duplicateButton.dataset.duplicate);
      } catch (error) {
        showMsg(error.message || 'No se pudo duplicar la unidad.', false);
      }
      return;
    }

    if (editPhotosButton || completeAdvancedButton) {
      if (state.vehicleSaving) return;
      const id = editPhotosButton?.dataset.editPhotos || completeAdvancedButton?.dataset.completeAdvanced;
      const vehicle = await getVehicleById(id);
      if (state.vehicleSaving) return;
      fillForm(vehicle);
      setView('vehicles');
      setVehiclePanel('form');
      setVehicleFormMode('advanced');
      resetVehicleFoldState({ advanced: false });
      const fold = editPhotosButton ? document.querySelector('[data-fold="photos"]') : document.querySelector('[data-fold="technical"]');
      if (fold) fold.open = true;
      return;
    }

    if (statusButton) {
      const id = statusButton.getAttribute('data-st');
      const status = statusButton.getAttribute('data-v');
      const current = state.vehicles.find((item) => String(item.id) === String(id));
      const nowIso = new Date().toISOString();
      const statusPayload = { status, updated_at: nowIso };
      if (supportsVehicleLifecycle && status !== 'hidden') statusPayload.published_at = current?.published_at || nowIso;
      if (supportsVehicleLifecycle && status === 'sold') statusPayload.sold_at = current?.sold_at || nowIso;
      const response = await writeVehicleWithSchemaFallback(
        statusPayload,
        (nextStatusPayload) => sb.from('vehicles').update(nextStatusPayload).eq('id', id)
      );
      const { error } = response;
      if (error) return showMsg(error.message, false);
      showMsg(vehicleCompatibilityMessage(response.compatibility, `Estado actualizado a ${window.RGShared.statusLabel(status)}.`), true);
      await loadRows();
      prepareCommercialSale(state.vehicles.find(vehicle => String(vehicle.id) === String(id)), current?.status);
      return;
    }

    if (deleteButton) {
      const id = deleteButton.getAttribute('data-del');
      if (state.vehicleSaving && currentVehicleId() === id) return;
      if (!confirm('¿Eliminar este vehículo? Esta acción no se puede deshacer.')) return;
      const { error } = await sb.from('vehicles').delete().eq('id', id);
      if (error) return showMsg(error.message, false);
      showMsg('Vehículo eliminado.', true);
      if ($('id').value === id) clearForm();
      await loadRows();
      return;
    }

    if (deletePhotoButton) return void await deletePhoto(deletePhotoButton.getAttribute('data-delphoto'), deletePhotoButton.getAttribute('data-url'));

    if (rateSaveButton) {
      try {
        await saveRateProfile(rateSaveButton.getAttribute('data-rate-save'));
        alert('Tasa actualizada correctamente.');
      } catch (error) {
        alert(error.message || 'No se pudo guardar la tasa.');
      }
      return;
    }

    if (leadToggleButton) {
      try {
        await toggleLead(leadToggleButton.dataset.leadToggle, leadToggleButton.dataset.id);
      } catch (error) {
        alert(error.message || 'No se pudo abrir el lead.');
      }
      return;
    }

    if (leadCopyButton) {
      try {
        await copyLeadData(leadCopyButton.dataset.leadCopy, leadCopyButton.dataset.id);
        alert('Datos del lead copiados.');
      } catch (error) {
        alert(error.message || 'No se pudieron copiar los datos.');
      }
      return;
    }

    if (leadArchiveButton) {
      try {
        await archiveLead(leadArchiveButton.dataset.leadArchive, leadArchiveButton.dataset.id);
        alert('Lead archivado sin eliminarlo.');
      } catch (error) {
        alert(error.message || 'No se pudo archivar el lead.');
      }
      return;
    }

    if (leadSaveButton) {
      try {
        await updateLead(leadSaveButton.dataset.leadSave, leadSaveButton.dataset.id);
        alert('Lead actualizado correctamente.');
      } catch (error) {
        alert(error.message || 'No se pudo actualizar el lead.');
      }
      return;
    }

    if (leadDeleteButton) {
      try {
        await deleteLead(leadDeleteButton.dataset.leadDelete, leadDeleteButton.dataset.id);
        alert('Lead eliminado correctamente.');
      } catch (error) {
        alert(error.message || 'No se pudo eliminar el lead.');
      }
      return;
    }

    if (leadDownloadButton) {
      const button = leadDownloadButton;
      const original = button.textContent;
      button.disabled = true;
      button.textContent = 'Generando…';
      try {
        await downloadLeadSheet(leadDownloadButton.dataset.leadDownload, leadDownloadButton.dataset.id);
      } catch (error) {
        alert(error.message || 'No se pudo generar la ficha del lead.');
      } finally {
        button.disabled = false;
        button.textContent = original;
      }
      return;
    }

    const downloadTarget = downloadButton?.getAttribute('data-download') || quickDownloadButton?.getAttribute('data-quick-download');
    if (downloadTarget) {
      const button = downloadButton || quickDownloadButton;
      const original = button.textContent;
      button.disabled = true;
      button.textContent = 'Generando…';
      try {
        const vehicle = await getVehicleById(downloadTarget);
        await window.RGFicha.download(vehicle);
      } catch (error) {
        showMsg(error.message || 'No se pudo generar la ficha.', false);
      } finally {
        button.disabled = false;
        button.textContent = original;
      }
    }
  });
}

function initLogin() {
  const btn = $('btn');
  const email = $('email');
  const pass = $('pass');
  if (!btn || !email || !pass) return;

  btn.addEventListener('click', async () => {
    const userEmail = email.value.trim();
    const password = pass.value;
    if (!userEmail || !password) return;
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = 'Ingresando…';
    const { data, error } = await sb.auth.signInWithPassword({ email: userEmail, password });
    btn.disabled = false;
    btn.textContent = original;
    if (error) return alert(error.message);
    if (data?.session) {
      const access = resolveAccessProfile(data.user || data.session);
      window.location.href = access.landingPath || `./admin.html#${encodeURIComponent(access.landingView || 'overview')}`;
    }
  });
}

async function initInspectionCatalog(session) {
  const stock = document.querySelector('[data-vehicle-pane="stock"]');
  document.querySelector('[data-view-panel="vehicles"]').replaceChildren(stock);
  document.querySelectorAll('[data-quick-view], [data-view][hidden], [data-view-panel][hidden], .admin-nav-group[hidden], #newVehicleBtn')
    .forEach((element) => element.remove());
  $('adminVehicleStatusFilter').closest('.field').remove();
  setView('vehicles');
  $('adminViewCopy').textContent = state.access.note;

  const search = $('adminSearch');
  const results = $('rows');
  const meta = $('adminSearchMeta');
  document.querySelector('[data-view="vehicles"]').addEventListener('click', () => search.focus());
  const render = () => {
    state.vehicleSearch = search.value.trim().toLowerCase();
    const vehicles = filteredVehicleRows();
    results.innerHTML = vehicles.map((vehicle) => {
      const title = vehicle.title || [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || 'Vehículo';
      const subtitle = [vehicle.plate, vehicle.year].filter(Boolean).join(' · ');
      return `<article class="admin-summary-item"><strong>${escape(title)}</strong><span>${escape(subtitle)}</span>
        <a class="btn btn-ghost" href="./inspections.html?vehicle_id=${encodeURIComponent(vehicle.id)}">Peritaje</a></article>`;
    }).join('');
    meta.textContent = vehicles.length ? `${vehicles.length} vehículo${vehicles.length === 1 ? '' : 's'}`
      : state.vehicleSearch ? 'No encontramos coincidencias.' : 'No hay vehículos disponibles.';
  };

  try {
    const { inspectionEndpoint, inspectionHeaders } = await import('../inspections/transport.mjs');
    const request = async (action) => {
      const response = await fetch(inspectionEndpoint(window.RG), {
        method: 'POST', headers: inspectionHeaders(window.RG, session.access_token),
        body: JSON.stringify({ action }), cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || 'No se pudo consultar el catálogo.');
      return result.data;
    };
    const permissions = await request('capabilities');
    if (!permissions?.can_edit) throw new Error('Tu usuario no está habilitado para cargar peritajes.');
    state.vehicles = await request('vehicles');
    state.vehicles.sort((a, b) => String(a.title || a.model || '').localeCompare(String(b.title || b.model || ''), 'es'));
    render();
    search.addEventListener('input', render);
  } catch (error) {
    meta.textContent = error.message || 'No se pudo cargar el catálogo de vehículos.';
  }
}

async function initAdmin() {
  if (!$('adminViewTitle')) return;
  const session = await requireSession();
  if (!session) return;
  state.session = session;
  state.access = resolveAccessProfile(session);
  if (state.access.landingPath) { window.location.replace(state.access.landingPath); return; }
  applyAccessControl();
  initSidebarState();
  $('logout')?.addEventListener('click', async (event) => {
    event.preventDefault();
    await sb.auth.signOut();
    window.location.href = './login.html';
  });
  if (state.access.key === 'inspections_only') return initInspectionCatalog(session);
  bindEvents();
  clearForm();
  setVehiclePanel('stock');
  setLeadTab('all');
  if ($('leadSearch')) {
    $('leadSearch').value = '';
    $('leadSearch').setAttribute('autocomplete', 'off');
  }
  state.leadSearch = '';
  const hash = (window.location.hash || '').replace('#', '').trim();
  if (hash) setView(hash);
  else setView(firstAllowedView());

  if ($('maintenanceDate')) $('maintenanceDate').value = new Date().toISOString().slice(0, 10);
  const tasks = [loadRows(), loadLeads(), loadAssignees()];
  if (hasViewAccess('overview') || hasViewAccess('financing') || hasViewAccess('metrics') || hasViewAccess('settings')) {
    tasks.push(loadRates(), loadVehicleAlerts(), loadAnalyticsViews());
  }
  const results = await Promise.allSettled(tasks);
  const firstError = results.find((item) => item.status === 'rejected');
  if (firstError) {
    console.error(firstError.reason);
    showMsg(firstError.reason?.message || 'Algunas secciones del panel no se pudieron cargar por completo.', false);
  }
  renderVehicleMaintenance();
}

document.addEventListener('DOMContentLoaded', () => {
  initLogin();
  initAdmin().catch((error) => {
    console.error(error);
    alert(error.message || 'No se pudo iniciar el panel.');
  });
});
