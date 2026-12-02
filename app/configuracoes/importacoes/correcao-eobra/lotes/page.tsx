import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { requireCompanyPermission } from '@/lib/workspace';
import { isUuid } from '@/lib/eobra-import/resolution.mjs';
import { dateBR, moneyBR } from '../../import-presentation';
import { activateCorrectionReview } from './actions';
import '../../eobra-import.css';

export const maxDuration = 60;
const PATH = '/configuracoes/importacoes/correcao-eobra/lotes';
type Preview = { ok: boolean; errors: string[]; preview_hash: string; receivable_id: string; source_record_id: string; description: string; due_date: string; original_amount: string; current_amount: string; calculation?: { base_month: string; base_value: string; current_amount: string }; observed?: { current_amount: string; reference_month: string } | null; observed_calculation?: { current_amount: string } | null };
type Row = { sourceId: string; preview?: Preview; existing?: string; error?: string };

export default async function CorrectionBatches({ searchParams }: { searchParams: Promise<{ run?: string; after?: string; error?: string; success?: string }> }) {
  const params = await searchParams;
  const { supabase, companyId, company } = await requireCompanyPermission('admin.company.manage');
  const permissions = await Promise.all(['indices.manage', 'receivables.manage'].map(permission => supabase.rpc('has_company_permission', { target_company_id: companyId, target_permission: permission })));
  const allowed = permissions.every(p => !p.error && p.data === true);
  const runs = allowed ? await supabase.from('eobra_migration_runs').select('id,source_host,reference_date,status,created_at').eq('company_id', companyId).in('status', ['promoting', 'imported']).order('created_at', { ascending: false }).limit(100) : { data: [], error: null };
  const run = runs.data?.find(item => item.id === params.run);
  const after = isUuid(params.after) ? params.after! : '';
  const rows: Row[] = [];
  let unavailable = Boolean(runs.error), next = '';
  if (allowed && run?.status === 'imported') {
    let query = supabase.from('eobra_migration_records').select('id,source_id,record_hash').eq('company_id', companyId).eq('run_id', run.id).eq('entity', 'receivable').eq('normalized_data->>status', 'open').eq('normalized_data->>paid_amount', '0.00').not('normalized_data->>source_correction_rule_id', 'is', null).order('id').limit(26);
    if (after) query = query.gt('id', after);
    const records = await query;
    if (records.error) unavailable = true;
    const page = (records.data ?? []).slice(0, 25);
    if ((records.data?.length ?? 0) > 25) next = page.at(-1)!.id;
    if (page.length) {
      const ledger = await supabase.from('eobra_migration_ledger').select('source_id,record_id,record_hash,targets').eq('company_id', companyId).eq('source_host', run.source_host).eq('entity', 'receivable').eq('disposition', 'canonical').in('source_id', page.map(item => item.source_id));
      if (ledger.error) unavailable = true;
      const targets = (ledger.data ?? []).map(item => item.targets?.receivables).filter(isUuid) as string[];
      const policies = targets.length ? await supabase.from('receivable_correction_policies').select('receivable_id,state').eq('company_id', companyId).in('receivable_id', targets) : { data: [], error: null };
      if (policies.error) unavailable = true;
      if (!unavailable) {
        const pending: { row: Row; receivable_id: string; source_record_id: string }[] = [];
        for (const item of page) {
          const canonical = ledger.data?.find(entry => entry.source_id === item.source_id && entry.record_hash === item.record_hash);
          const id = canonical?.targets?.receivables;
          const row: Row = { sourceId: item.source_id };
          rows.push(row);
          if (!canonical || !isUuid(id)) { row.error = 'Vínculo canônico não conferido.'; continue; }
          const existing = policies.data?.find(policy => policy.receivable_id === id);
          if (existing) { row.existing = existing.state; continue; }
          pending.push({ row, receivable_id: id, source_record_id: canonical.record_id });
        }
        if (pending.length) {
          const result = await supabase.rpc('preview_eobra_correction_review', { p_company_id: companyId, p_items: pending.map(({ receivable_id, source_record_id }) => ({ receivable_id, source_record_id })) });
          const previews = !result.error && Array.isArray(result.data) ? result.data as Preview[] : [];
          for (const item of pending) {
            const matches = previews.filter(preview => preview?.receivable_id === item.receivable_id && preview?.source_record_id === item.source_record_id);
            if (previews.length !== pending.length || matches.length !== 1) item.row.error = 'Prévia indisponível. Reabra a página para conferir.';
            else item.row.preview = matches[0];
          }
        }
      }
    }
  }
  const eligible = rows.flatMap(row => row.preview?.ok ? [{ receivable_id: row.preview.receivable_id, source_record_id: row.preview.source_record_id, preview_hash: row.preview.preview_hash }] : []);
  return <AppShell activeGroup="system" activeItem="imports" eyebrow="Sistema · Importações" title="Conferir regras em lotes" description={`${company.name} · cada parcela passa pela conferência individual antes da ativação.`}>
    <div className="eobra-import-page">
      <p><Link prefetch={false} href="/configuracoes/importacoes/correcao-eobra">← Continuidade da correção</Link></p>
      {params.error ? <p role="alert" className="eobra-error">{params.error}</p> : null}
      {params.success ? <p role="status" className="eobra-note">{params.success}</p> : null}
      <section className="registry-table-panel eobra-card">
        <h2>Selecionar coleta financeira</h2>
        <form action={PATH} className="eobra-form-grid">
          <label>Coleta<select name="run" required defaultValue={params.run ?? ''} disabled={!allowed || unavailable}><option value="">Selecione</option>{runs.data?.map(item => <option value={item.id} key={item.id}>{item.source_host} · corte {dateBR(item.reference_date)} · preparada {dateBR(item.created_at, true)}{item.status !== 'imported' ? ' · importação em andamento' : ''}</option>)}</select></label>
          <button className="elos-button" disabled={!allowed || unavailable}>Conferir próximas 25 parcelas</button>
        </form>
        {!allowed ? <p>É necessário administrar a empresa, os índices e as contas a receber.</p> : null}
        {run?.status === 'promoting' ? <p>A importação desta coleta ainda está em andamento. Aguarde sua conclusão para ativar os reajustes.</p> : null}
      </section>
      {unavailable ? <p role="alert" className="eobra-error">Não foi possível conferir os registros. Nenhuma regra foi ativada nesta página.</p> : null}
      {run?.status === 'imported' && !unavailable ? <section className="registry-table-panel eobra-card">
        <h2>Conferência das parcelas</h2>
        <p>{eligible.length} parcela(s) com paridade exata neste lote. Parcelas com pendência permanecem preservadas e não serão ativadas.</p>
        <div className="registry-table-wrap"><table className="registry-table"><thead><tr><th>Parcela</th><th>Base</th><th>Valor no corte</th><th>Observação posterior</th><th>Conferência</th></tr></thead><tbody>{rows.map(row => <tr key={row.sourceId}>
          <td>{row.preview?.description ?? `Origem ${row.sourceId}`}<small>{dateBR(row.preview?.due_date)}</small></td>
          <td>{row.preview?.calculation?.base_month ?? '—'}<small>{row.preview?.calculation?.base_value ?? '—'}</small></td>
          <td>{moneyBR(row.preview?.current_amount)}<small>Cálculo: {moneyBR(row.preview?.calculation?.current_amount)}</small></td>
          <td>{row.preview?.observed?.reference_month ?? '—'}<small>Origem: {moneyBR(row.preview?.observed?.current_amount)}</small><small>Cálculo: {moneyBR(row.preview?.observed_calculation?.current_amount)}</small></td>
          <td>{row.existing ? `Regra já revisada · ${row.existing}` : row.error ?? (row.preview?.ok ? 'Paridade exata' : row.preview?.errors.join(' '))}</td>
        </tr>)}</tbody></table></div>
        {!rows.length ? <p>Nenhuma parcela aberta com regra de origem neste trecho da coleta.</p> : null}
        {eligible.length ? <form action={activateCorrectionReview} className="eobra-review-actions">
          <input type="hidden" name="company_id" value={companyId} /><input type="hidden" name="run_id" value={run.id} /><input type="hidden" name="after" value={after} /><input type="hidden" name="review" value={JSON.stringify(eligible)} />
          <label className="eobra-checkbox"><input type="checkbox" name="confirm_review" required />Conferi as bases, regras e valores deste lote. Autorizo a continuidade mensal somente das parcelas com paridade exata.</label>
          <button className="elos-button primary">Ativar regras conferidas deste lote</button>
        </form> : null}
        <p>Os valores importados permanecem preservados na ativação. O motor usa a maior cotação entre a base e o mês corrente, com a série completa; pagamentos parciais, quitação e cancelamento suspendem o recálculo.</p>
        {next ? <p><Link prefetch={false} className="elos-button" href={`${PATH}?${new URLSearchParams({ run: run.id, after: next })}`}>Próximas 25 parcelas →</Link></p> : <p>Fim das parcelas desta coleta.</p>}
      </section> : null}
    </div>
  </AppShell>;
}
