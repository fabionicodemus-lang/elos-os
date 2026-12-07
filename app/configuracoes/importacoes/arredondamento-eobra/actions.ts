'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireCompanyPermission } from '@/lib/workspace';
import { readCorrectionReview } from '@/lib/eobra-import/correction-review.mjs';
import { safeImportDatabaseMessage } from '@/lib/eobra-import/server';
const PATH = '/configuracoes/importacoes/arredondamento-eobra';
export async function adoptRoundingReview(form: FormData) {
  const { supabase, companyId } = await requireCompanyPermission('admin.company.manage');
  const destination = (message: string, success = false) => `${PATH}?${new URLSearchParams({ [success ? 'success' : 'error']: message })}`;
  const reason = String(form.get('reason') ?? '').trim();
  if (form.get('company_id') !== companyId || form.get('confirm_review') !== 'on' || reason.length < 20 || reason.length > 1000) redirect(destination('Confira a empresa, os valores e o motivo da decisão.'));
  const permissions = await Promise.all(['indices.manage', 'receivables.manage'].map(permission => supabase.rpc('has_company_permission', { target_company_id: companyId, target_permission: permission })));
  if (permissions.some(p => p.error || p.data !== true)) redirect(destination('Sem permissão para revisar a correção financeira.'));
  let items;
  try { items = readCorrectionReview(String(form.get('review') ?? '')); }
  catch { redirect(destination('A revisão contém parcelas inválidas.'));
  }
  const result = await supabase.rpc('adopt_eobra_rounding_review', { p_company_id: companyId, p_items: items, p_reason: reason });
  for (const path of [PATH, '/configuracoes/importacoes/correcao-eobra', '/financeiro/contas-a-receber']) revalidatePath(path);
  if (result.error) redirect(destination(`${safeImportDatabaseMessage(result.error)} Confira o histórico antes de repetir.`));
  if (result.data?.confirmed !== items.length) redirect(destination('Resposta incompleta; confira o histórico antes de repetir.'));
  redirect(destination(`${result.data.confirmed} parcela(s) com cálculo do Elos aplicado e decisão auditada.`, true));
}
