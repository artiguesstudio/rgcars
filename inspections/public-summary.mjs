// The public website consumes only aggregate results, never the detailed report.
const text = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const number = (value) => value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;

/** Also strips detailed fields if a stale response or internal report is passed. */
export function preparePublicInspectionSummary(source) {
  if (source?.status !== 'published' || !source.published_at || source.score?.complete !== true) {
    throw new Error('Solo se puede consultar un peritaje publicado y completo.');
  }
  const total = number(source.score.total_100);
  const grade = number(source.score.nota_10);
  if (total === null || total < 0 || total > 100 || grade === null || grade < 0 || grade > 10
    || !['Apto', 'No apto'].includes(source.fitness) || !['Bajo', 'Medio', 'Alto'].includes(source.risk)
    || !Array.isArray(source.score.categories) || source.score.categories.length !== 8) {
    throw new Error('El resumen del peritaje está incompleto.');
  }
  const categories = source.score.categories.map((category) => ({
    id: text(category.id), label: text(category.label), max: number(category.max),
    points: number(category.points), complete: category.complete === true,
  }));
  if (new Set(categories.map((category) => category.id)).size !== 8 || categories.some((category) =>
    !category.id || !category.label || !category.complete || category.max === null || category.max <= 0
    || category.points === null || category.points < 0 || category.points > category.max)) {
    throw new Error('Hay áreas pendientes en el peritaje.');
  }
  return {
    id: text(source.id), vehicle_id: text(source.vehicle_id), status: 'published',
    published_at: text(source.published_at), inspection_date: text(source.inspection_date),
    locality: text(source.locality), fitness: source.fitness, risk: source.risk,
    verdict_reason: text(source.verdict_reason), show_inspector: source.show_inspector === true,
    inspector_name: source.show_inspector === true ? text(source.inspector_name) : '',
    score: { complete: true, total_100: total, nota_10: grade, categories },
  };
}

export function formatPublicInspectionDate(value) {
  const match = text(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin fecha registrada';
}
