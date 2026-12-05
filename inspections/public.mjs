import { preparePublicInspectionSummary, formatPublicInspectionDate } from './public-summary.mjs';
import { inspectionEndpoint, inspectionHeaders } from './transport.mjs';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function appendText(parent, tag, className, text) {
  const child = element(tag, className, text); parent.append(child); return child;
}

// Keep the vehicle's primary action tied to the same verified public report.
function syncInspectionLink(host, available) {
  for (const link of document.querySelectorAll('[data-inspection-link]')) {
    if (link.getAttribute('aria-controls') !== host.id) continue;
    link.hidden = !available;
    link.onclick = available ? (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      host.tabIndex = -1;
      host.focus({ preventScroll: true });
      host.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } : null;
  }
}

/** The API returns one approved projection, never raw inspections/documents. */
export async function fetchPublicInspection(vehicleId, { fetcher = globalThis.fetch, config = globalThis.RG } = {}) {
  if (!vehicleId) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetcher(inspectionEndpoint(config), {
      method: 'POST', signal: controller.signal,
      headers: inspectionHeaders(config), cache: 'no-store',
      body: JSON.stringify({ action: 'public', vehicle_id: vehicleId }),
    });
    if (!response.ok) throw new Error('El informe público no está disponible.');
    const payload = await response.json();
    if (!payload.data) return null;
    if (String(payload.data.vehicle_id) !== String(vehicleId)) throw new Error('El informe no corresponde al vehículo.');
    return preparePublicInspectionSummary(payload.data);
  } finally { clearTimeout(timer); }
}

export function renderPublicInspection(source, host) {
  const report = preparePublicInspectionSummary(source);
  host.replaceChildren(); host.className = 'inspection-public';
  host.setAttribute('aria-labelledby', 'inspection-public-heading');
  const intro = element('div', 'inspection-public__intro');
  const heading = element('div');
  appendText(heading, 'span', 'eyebrow', 'Estado de la unidad');
  const title = appendText(heading, 'h2', '', 'Peritaje verificado'); title.id = 'inspection-public-heading';
  appendText(heading, 'p', 'inspection-public__date', `Peritaje realizado el ${formatPublicInspectionDate(report.inspection_date)}${report.locality ? ` · ${report.locality}` : ''}`);
  if (report.inspector_name) appendText(heading, 'p', 'inspection-public__date', `Perito: ${report.inspector_name}`);
  intro.append(heading);
  const score = element('div', 'inspection-public__score');
  score.style.setProperty('--inspection-score-hue', String(Math.max(0, Math.min(100, report.score.total_100)) * 1.2));
  score.setAttribute('aria-label', `Calificación ${report.score.nota_10.toFixed(1)} sobre 10`);
  appendText(score, 'strong', '', report.score.nota_10.toFixed(1)); appendText(score, 'span', '', '/ 10');
  intro.append(score); host.append(intro);
  const badges = element('div', 'inspection-public__badges');
  appendText(badges, 'span', 'inspection-public__badge', `Estado general: ${report.fitness}`);
  appendText(badges, 'span', 'inspection-public__badge', `Riesgo: ${report.risk}`);
  if (report.verdict_reason) appendText(host, 'p', 'inspection-public__reason', report.verdict_reason);
  appendText(host, 'p', 'inspection-public__notice', 'La aptitud y el riesgo reflejan el dictamen del perito en esa fecha y son independientes de la calificación. La inspección no constituye una garantía absoluta ni reemplaza revisiones posteriores.');
  const bars = element('div', 'inspection-public__bars');
  for (const category of report.score.categories) {
    const result = category;
    const row = element('div', 'inspection-public__bar');
    const caption = element('div', 'inspection-public__bar-caption');
    appendText(caption, 'span', '', category.label);
    appendText(caption, 'strong', '', `${result.points.toFixed(2)} / ${category.max.toFixed(2)}`);
    row.append(caption);
    const meter = element('progress'); meter.max = category.max; meter.value = result.points;
    meter.style.setProperty('--inspection-score-hue', String(Math.max(0, Math.min(100, result.points / category.max * 100)) * 1.2));
    meter.setAttribute('aria-label', `${category.label}: ${result.points.toFixed(2)} de ${category.max.toFixed(2)} puntos`);
    row.append(meter); bars.append(row);
  }
  host.append(bars);
  host.append(badges);
  host.hidden = false;
  syncInspectionLink(host, true);
  return report;
}

export async function mountPublicInspection(vehicleId, host = document.getElementById('vehicleInspection')) {
  if (!host) return;
  host.hidden = true; host.replaceChildren(); host.setAttribute('aria-busy', 'true');
  syncInspectionLink(host, false);
  try {
    const report = await fetchPublicInspection(vehicleId);
    if (report) renderPublicInspection(report, host);
  } catch {
    // An unavailable or unpublished report must never invent a score or block the vehicle page.
    host.hidden = true; host.replaceChildren();
  } finally { host.removeAttribute('aria-busy'); }
}
