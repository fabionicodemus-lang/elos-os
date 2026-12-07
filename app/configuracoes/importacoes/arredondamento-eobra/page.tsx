import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { requireCompanyPermission } from '@/lib/workspace';
import { isUuid } from '@/lib/eobra-import/resolution.mjs';
import { moneyBR } from '../import-presentation';
import { adoptRoundingReview } from './actions';
import '../eobra-import.css';
export const maxDuration = 60;
const PATH = '/configuracoes/importacoes/arredondamento-eobra';
type Preview = { receivable_id: string; source_record_id: string; preview_hash: string; description: string; current_amount: string; calculation: { current_amount: string }; observed: { current_amount: string; reference_month: string }; observed_calculation: { current_amount: string } };
export default async function RoundingReview({ searchParams }: { searchParams: Promise<{ after?: string; error?: string; success?: string }> }) {
  const params = await searchParams;
  const { supabase, companyId, company } = await requireCompanyPermission('admin.company.manage');
  const result = await supabase.rpc('preview_eobra_rounding_adoptions', { p_company_id: companyId, p_after: isUuid(params.after) ? params.after : null });
  const items: Preview[] = !result.error && Array.isArray(result.data?.items) ? result.data.items : [];
  const review = items.map(p => ({ receivable_id: p.receivable_id, source_record_id: p.source_record_id, preview_hash: p.preview_hash }));
  return <AppShell activeGroup="system" activeItem="imports" eyebrow="Sistema · Importações" title="Revisar diferenças de arredondamento" description={`${company.name} · decisão explícita sobre o cálculo futuro.`}>
    <div className="eobra-import-page">
      <p><Link prefetch={false} href="/configuracoes/importacoes/correcao-eobra">← Continuidade da correção</Link></p>
      {params.error ? <p role="alert" className="eobra-error">{params.error}</p> : null}
      {params.success ? <p role="status" className="eobra-note">{params.success}</p> : null}
      {result.error ? <p role="alert">Não foi possível conferir as parcelas. Nenhuma alteração foi feita.</p> : <section className="registry-table-panel eobra-card">
        <h2>{items.length} parcela(s) elegível(is) neste lote</h2>
        <p>Somente diferenças de até R$ 0,01 em cada referência, com base e série comprovadas. A confirmação adota o cálculo do Elos e atualiza a parcela até o mês corrente. Os valores da origem, a diferença e o motivo ficam preservados no histórico.</p>
        <div className="registry-table-wrap"><table className="registry-table"><thead><tr><th>Parcela</th><th>Origem no corte</th><th>Cálculo no corte</th><th>Referência posterior</th><th>Origem posterior</th><th>Cálculo posterior</th></tr></thead><tbody>{items.map(p => <tr key={p.receivable_id}><td>{p.description}</td><td>{moneyBR(p.current_amount)}</td><td>{moneyBR(p.calculation.current_amount)}</td><td>{p.observed.reference_month}</td><td>{moneyBR(p.observed.current_amount)}</td><td>{moneyBR(p.observed_calculation.current_amount)}</td></tr>)}</tbody></table></div>
        {items.length ? <form action={adoptRoundingReview} className="eobra-review-actions">
          <input type="hidden" name="company_id" value={companyId} /><input type="hidden" name="review" value={JSON.stringify(review)} />
          <label>Motivo da decisão<textarea name="reason" minLength={20} maxLength={1000} required /></label>
          <label className="eobra-checkbox"><input type="checkbox" name="confirm_review" required />Conferi as diferenças e autorizo adotar o cálculo do Elos nestas parcelas, com atualização e auditoria.</label>
          <button className="elos-button primary">Aplicar cálculo do Elos neste lote</button>
        </form> : <p>Nenhuma diferença elegível neste trecho. Outras pendências permanecem na conferência de correção.</p>}
        {result.data?.after && result.data?.scanned === 250 ? <p><Link prefetch={false} href={`${PATH}?${new URLSearchParams({ after: result.data.after })}`}>Conferir próximo trecho</Link></p> : null}
      </section>}
    </div>
  </AppShell>;
}
