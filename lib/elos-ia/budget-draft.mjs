const text = value => typeof value === 'string' ? value.trim() : '';
const number = value => value == null || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
export function normalizeBudgetDraft(raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    code: text(data.code), name: text(data.name), version: text(data.version),
    reference_date: text(data.reference_date), area_m2: number(data.area_m2), bdi_percentage: number(data.bdi_percentage), notes: text(data.notes),
    groups: (Array.isArray(data.groups) ? data.groups : []).map(g => ({code:text(g.code),name:text(g.name),parent_code:text(g.parent_code),notes:text(g.notes)})),
    items: (Array.isArray(data.items) ? data.items : []).map(r => ({
      code:text(r.code),description:text(r.description),unit:text(r.unit),group_code:text(r.group_code),quantity:number(r.quantity),
      material_unit_cost:number(r.material_unit_cost),labor_unit_cost:number(r.labor_unit_cost),equipment_unit_cost:number(r.equipment_unit_cost),other_unit_cost:number(r.other_unit_cost),
      unit_price:number(r.unit_price),document_total:number(r.document_total),notes:text(r.notes),source:text(r.source),
    })),
  };
}
export function budgetItemUnitCost(row) {
  const parts = ['material_unit_cost','labor_unit_cost','equipment_unit_cost','other_unit_cost'].map(k => row[k]);
  return parts.some(v => v != null && v !== '') ? parts.reduce((sum,v) => sum + Number(v || 0),0) : row.unit_price;
}
export function budgetDraftIssues(data) {
  const errors = [], warnings = [];
  const codes = new Set();
  for (const group of data.groups) {
    if (!group.code || !group.name || codes.has(group.code)) errors.push('Preencha os grupos com código único e nome.');
    codes.add(group.code);
  }
  for (const group of data.groups) {
    let current = group; const seen = new Set();
    while (current?.parent_code) {
      if (seen.has(current.code) || !codes.has(current.parent_code)) { errors.push(`Grupo ${group.code}: revise a hierarquia.`); break; }
      seen.add(current.code); current = data.groups.find(g => g.code === current.parent_code);
    }
  }
  data.items.forEach((row,i) => {
    const prefix = `Item ${i+1} (${row.description || 'sem descrição'})`;
    const cost = budgetItemUnitCost(row);
    if (!row.description || !row.unit || row.quantity == null || row.quantity < 0 || cost == null || cost < 0) errors.push(`${prefix}: complete descrição, unidade, quantidade e custo.`);
    if (['material_unit_cost','labor_unit_cost','equipment_unit_cost','other_unit_cost','unit_price','document_total'].some(k => row[k] != null && row[k] < 0)) errors.push(`${prefix}: valores negativos não são aceitos.`);
    if (row.group_code && !codes.has(row.group_code)) errors.push(`${prefix}: selecione um grupo existente.`);
    if (row.unit_price != null && cost != null && Math.abs(row.unit_price-cost)>0.01) warnings.push(`${prefix}: o custo unitário informado difere da soma de materiais, mão de obra, equipamentos e outros.`);
    if (row.document_total != null && row.quantity != null && cost != null && Math.abs(row.document_total-row.quantity*cost)>0.02) warnings.push(`${prefix}: o total do documento difere de quantidade × custo unitário.`);
  });
  return {errors:[...new Set(errors)],warnings};
}
