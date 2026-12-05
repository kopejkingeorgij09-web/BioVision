// The distribution has its own source namespace. Exports made by a student's
// library (including a backup containing course notes) have a different source.
export const courseSource = 'ff4fcf11befcc26436e20f957ca9afcfdb6d23c2fa1a4473c4d4fcc4ccac9604';
const oldDistributionDate = Date.UTC(2026, 11, 1, 10);
const own = (o,k) => Object.hasOwn(o || {},k);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

// A baseline in the local library uses its own remapped internal links.
// Text is retained verbatim for editable cells; original Stepik prose is
// already stored in polyaStepik.html and rendered independently of source.
export function courseBaseline(data) {
  if (!data.cells) return data;
  return { ...data, cells: data.cells.map(cell => ({ ...cell,
    metadata: { ...cell.metadata, polyaCourseBaseline: cell.source } })) };
}

function mergeCell(prev, next, legacyEdited, starters) {
  if (!prev) return next;
  if (prev.cell_type !== next.cell_type) return prev;
  const old = prev.metadata, incoming = next.metadata;
  let baseline = old.polyaCourseBaseline;
  if (baseline === undefined && old.polyaExamples) baseline = starters.get(old.polyaExamples.stepId) || '';
  const edited = baseline === undefined ? legacyEdited && prev.source !== next.source : prev.source !== baseline;
  const metadata = { ...old, ...incoming };
  if (own(old,'polyaAnswer') && !same(old.polyaStepik?.widget, incoming.polyaStepik?.widget)) {
    metadata.polyaEarlierDrafts = [...(old.polyaEarlierDrafts || []), { widget:old.polyaStepik?.widget, answer:old.polyaAnswer }];
    delete metadata.polyaAnswer;
    delete metadata.polyaWidgetPractice;
  }
  if (!same(old.polyaStepik?.acceptedWidgetAnswer, incoming.polyaStepik?.acceptedWidgetAnswer)) delete metadata.polyaWidgetPractice;
  if (old.polyaStepikPractice && (!same(old.polyaExamples,incoming.polyaExamples) || !edited)) delete metadata.polyaStepikPractice;
  const cell = { ...prev, ...next, source: edited ? prev.source : next.source, metadata };
  if (prev.cell_type === 'code' && prev.source === cell.source) {
    cell.outputs = prev.outputs;
    cell.execution_count = prev.execution_count;
  }
  return cell;
}

export function updateCourseRecord(current, next) {
  if (current.deleted || current.data.purged || current.data.trashedAt ||
      (current.data.polyaCourseRevision ?? 0) >= next.polyaCourseRevision) return null;
  const old = current.data;
  if (old.kind !== next.kind || old.format !== next.format) return null;
  const data = { ...next, ...old, polyaCourseRevision:next.polyaCourseRevision };
  let files = next.attachments || [];
  const assetIds = new Set(files.map(f=>f.polyaCourseAsset));
  const names = new Set(files.map(f=>f.name));
  const mergedFiles = files.map(f => ({ ...(old.attachments || []).find(o => o.id === f.id || o.id === f.polyaCourseAsset), ...f }));
  for (const f of old.attachments || []) {
    if (f.polyaCourseAsset || assetIds.has(f.id) || files.some(other=>other.id===f.id)) continue;
    let name=f.name, n=0;
    while (names.has(name)) name='Личный файл '+(++n)+' '+f.name;
    names.add(name); mergedFiles.push(name===f.name ? f : {...f,name});
  }
  data.attachments = mergedFiles;
  if (!next.cells || !old.cells) return data;
  data.notebookMetadata = { ...old.notebookMetadata, ...next.notebookMetadata };
  const existing = new Map(old.cells.map(c=>[c.id,c]));
  const incoming = new Set(next.cells.map(c=>c.id));
  const starters = new Map(old.cells.filter(c=>c.metadata.polyaStepik).map(c=>[c.metadata.polyaStepik.stepId,c.metadata.polyaStepik.template]));
  const legacyEdited = !old.polyaCourseRevision && current.modified!==oldDistributionDate;
  const before = new Map(); let extra = [];
  for (const c of old.cells) {
    if (incoming.has(c.id)) { before.set(c.id,extra); extra=[]; }
    else if (!own(c.metadata,'polyaCourseBaseline') || c.metadata.polyaCourseBaseline!==c.source ||
             own(c.metadata,'polyaAnswer') || c.outputs?.length || c.metadata.polyaEarlierDrafts?.length) extra.push(c);
  }
  data.cells = next.cells.flatMap(c=>[...(before.get(c.id) || []),mergeCell(existing.get(c.id),c,legacyEdited,starters)]).concat(extra);
  return data;
}
