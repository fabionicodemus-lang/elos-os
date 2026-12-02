/** Render captured commercial tables without recomputing or combining money. */
export function readEobraSaleDetails(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tables)) return null;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const sections = [
    ['Compradores', 'Compradores'],
    ['Unidades', 'Unidades e valores'],
    ['Comissionados', 'Corretores e comissões'],
    ['Título', 'Títulos e pagamentos na origem'],
  ];
  const tables = sections.flatMap(([identity, title]) => {
    const table = raw.tables.find(item => Array.isArray(item?.headers) && item.headers.includes(identity));
    if (!table || !Array.isArray(table.rows)) return [];
    const identityIndex = table.headers.indexOf(identity);
    const columns = table.headers.map((header, index) => ({ header: text(header), index })).filter(column => column.header);
    // The eObra tables also contain empty entry forms and total footers. Neither
    // represents a buyer, unit, broker or title; the identity cell distinguishes them.
    const rows = table.rows.filter(row => Array.isArray(row) && text(row[identityIndex]))
      .map(row => columns.map(column => text(row[column.index])));
    return [{ title, headers: columns.map(column => column.header), rows }];
  });
  const fields = [
    ['construction.sale.date', 'Data do negócio'],
    ['construction.sale.accounted_date', 'Data contábil'],
    ['construction.sale.alias', 'Descrição'],
    ['construction.sale.observation', 'Observação'],
  ].flatMap(([name, label]) => {
    const value = text(Array.isArray(raw.inputs) ? raw.inputs.find(input => input?.name === name)?.value : null);
    return value ? [{ label, value }] : [];
  });
  if (!tables.length) return null;
  return { number: text(raw.number), capturedAt: text(raw.capturedAt), fields, tables };
}
