'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireCompanyPermission } from '@/lib/workspace';
import { isUuid } from '@/lib/eobra-import/resolution.mjs';
import { readCorrectionReview, activateReviewedCorrections } from '@/lib/eobra-import/correction-review.mjs';
import { safeImportDatabaseMessage } from '@/lib/eobra-import/server';

const PATH = '/configuracoes/importacoes/correcao-eobra/lotes';
type Item = { receivable_id: string; source_record_id: string; preview_hash: string };

export async function activateCorrectionReview(form: FormData) {
  const { supabase, companyId } = await requireCompanyPermission('admin.company.manage');
  const runId = String(form.get('run_id') ?? '');
  const after = String(form.get('after') ?? '');
  const destination = (message: string, success = false) => `${PATH}?${new URLSearchParams({ ...(isUuid(runId) ? { run: runId } : {}), ...(isUuid(after) ? { after } : {}), [success ? 'success' : 'error']: message })}`;
  if (form.get('company_id') !== companyId || !isUuid(runId) || form.get('confirm_review') !== 'on') redirect(destination('Confira a empresa, a coleta e as parcelas antes de confirmar.'));
  const permissions = await Promise.all(['indices.manage', 'receivables.manage'].map(permission => supabase.rpc('has_company_permission', { target_company_id: companyId, target_permission: permission })));
  if (permissions.some(p => p.error || p.data !== true)) redirect(destination('Sem permissão para revisar a correção financeira.'));
  let items: Item[];
  try { items = readCorrectionReview(String(form.get('review') ?? '')); }
  catch (error) { redirect(destination(error instanceof Error ? error.message : 'Revisão inválida.')); }
  const run = await supabase.from('eobra_migration_runs').select('id,status,source_host').eq('company_id', companyId).eq('id', runId).maybeSingle();
  if (run.error || run.data?.status !== 'imported') redirect(destination('Conclua a importação da coleta antes de ativar seus reajustes.'));
  const source = await supabase.from('eobra_migration_records').select('id,run_id,source_id,record_hash,project_id').eq('company_id', companyId).eq('entity', 'receivable').in('id', items.map(item => item.source_record_id));
  if (source.error || source.data?.length !== items.length) redirect(destination('Não foi possível conferir as parcelas da revisão.'));
  const sourceRuns = await supabase.from('eobra_migration_runs').select('id').eq('company_id', companyId).eq('source_host', run.data.source_host).eq('status', 'imported').in('id', [...new Set(source.data.map(row => row.run_id))]);
  if (sourceRuns.error || source.data.some(row => !sourceRuns.data?.some(item => item.id === row.run_id))) redirect(destination('A origem de uma parcela não corresponde à coleta revisada.'));
  const selected = await supabase.from('eobra_migration_records').select('source_id,record_hash,project_id').eq('company_id', companyId).eq('run_id', runId).eq('entity', 'receivable').in('source_id', source.data.map(row => row.source_id));
  if (selected.error || source.data.some(row => !selected.data?.some(item => item.source_id === row.source_id && item.record_hash === row.record_hash && item.project_id === row.project_id))) redirect(destination('Uma parcela não pertence à coleta revisada.'));
  const result = await activateReviewedCorrections(items, (item: Item) => supabase.rpc('activate_eobra_receivable_correction', {
    p_company_id: companyId, p_receivable_id: item.receivable_id, p_source_record_id: item.source_record_id, p_preview_hash: item.preview_hash,
  }));
  for (const path of [PATH, '/configuracoes/importacoes/correcao-eobra', '/financeiro/contas-a-receber']) revalidatePath(path);
  if (result.error) redirect(destination(`${result.confirmed} parcela(s) confirmada(s) antes da interrupção. ${safeImportDatabaseMessage(result.error)} Reabra a conferência para ver o que foi gravado.`));
  redirect(destination(`${result.confirmed} regra(s) confirmada(s). Os valores importados foram preservados; a atualização mensal continua na fila de correção.`, true));
}
