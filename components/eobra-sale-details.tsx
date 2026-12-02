import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEobraSaleDetails } from '@/lib/eobra-import/sale-details.mjs';

/** Uses the caller's authenticated client. Import RLS remains authoritative. */
export async function EobraSaleDetails({ supabase, companyId, projectId, saleId }: {
  supabase: SupabaseClient; companyId: string; projectId: string; saleId: string;
}) {
  const identity = await supabase.from('eobra_migration_ledger').select('source_host,source_id')
    .eq('company_id', companyId).eq('project_id', projectId).eq('entity', 'sale')
    .contains('targets', { sales: saleId }).maybeSingle();
  if (identity.error) return <p className="auth-message error">Não foi possível consultar os detalhes comerciais preservados do eObra.</p>;
  if (!identity.data) return null;
  const archive = await supabase.from('eobra_migration_records')
    .select('raw_data,eobra_migration_runs!inner(source_host,status)')
    .eq('company_id', companyId).eq('project_id', projectId)
    .eq('entity', 'raw_archive').eq('source_id', identity.data.source_id)
    .like('archive_type', 'live_sale_details_%').eq('promoted', true)
    .eq('eobra_migration_runs.source_host', identity.data.source_host)
    .eq('eobra_migration_runs.status', 'imported')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (archive.error) return <p className="auth-message error">Não foi possível carregar os detalhes comerciais preservados do eObra.</p>;
  const details = readEobraSaleDetails(archive.data?.raw_data);
  if (!details) return null;
  const captured = new Date(details.capturedAt);
  const capturedLabel = Number.isNaN(captured.getTime()) ? 'data não informada' : captured.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return <section className="registry-table-panel">
    <div className="section-heading"><div><span>Histórico da migração</span><h2>Detalhes da venda no eObra</h2></div><p>Negócio {details.number} · coletado em {capturedLabel}</p></div>
    <p>Compradores, imóveis, comissões e pagamentos registrados na origem na data da coleta. Os valores abaixo são históricos; os saldos atuais do Elos aparecem no resumo financeiro da venda.</p>
    {details.fields.map(field => <p key={field.label}><strong>{field.label}: </strong>{field.value}</p>)}
    {details.tables.map(table => <details key={table.title} className="registry-create" open>
      <summary>{table.title}</summary>
      {table.rows.length ? <div className="registry-table-wrap"><table className="registry-table">
        <thead><tr>{table.headers.map((header, index) => <th key={index}>{header}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} style={{ whiteSpace: 'pre-line' }}>{cell || '—'}</td>)}</tr>)}</tbody>
      </table></div> : <p>Não há registros nesta seção na origem.</p>}
    </details>)}
  </section>;
}
