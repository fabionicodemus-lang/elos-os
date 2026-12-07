import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requireCompanyPermission } from "@/lib/workspace";
import { isUuid } from "@/lib/eobra-import/resolution.mjs";
import { dateBR,moneyBR } from "../import-presentation";
import { reconcileHistoricalSettlement } from "./actions";
import "../eobra-import.css";
type Financial={adjusted_amount:number;paid_amount:number;correction_amount:number;paid_at?:string;paid_account_name?:string};
type Preview={ok:boolean;already_applied:boolean;preview_hash:string;description:string;before:Financial;after:Financial;banks?:{id:string;amount:number;transaction_date:string;description?:string}[]};
export default async function HistoricalSettlementPage({searchParams}:{searchParams:Promise<{receivable?:string;evidence?:string;error?:string;success?:string}>}) {
 const params=await searchParams;
 const {supabase,companyId,company}=await requireCompanyPermission("admin.company.manage");
 const valid=isUuid(params.receivable)&&isUuid(params.evidence);
 const result=valid?await supabase.rpc("preview_eobra_historical_settlement",{p_company_id:companyId,p_receivable_id:params.receivable,p_evidence_record_id:params.evidence}):null;
 const preview=result?.data as Preview|null;
 return <AppShell activeGroup="system" activeItem="imports" eyebrow="Sistema · Importações" title="Reconciliação de baixas históricas" description={`${company.name} · confira a quitação na origem e os movimentos já importados.`}>
 <div className="eobra-import-page">
 <p><Link prefetch={false} href="/configuracoes/importacoes/migracoes" className="eobra-text-link">← Migração do eObra</Link></p>
 {params.error?<div role="alert" className="auth-message error workspace-message">{params.error}</div>:null}
 {params.success?<div role="status" className="auth-message success workspace-message">{params.success}</div>:null}
 {result?.error?<div role="alert" className="auth-message error workspace-message">A evidência não permite reconciliar esta parcela. Confira a promoção da coleta, a identidade, os componentes e os movimentos bancários.</div>:null}
 <section className="registry-table-panel eobra-card"><h2>Selecionar evidência revisada</h2><p>Use a evidência de quitação preservada pelo importador. A confirmação atualiza a parcela, mantém os movimentos existentes e suspende seus próximos reajustes.</p>
 <form method="get"><label>Identificador da parcela<input name="receivable" defaultValue={params.receivable??""} required /></label><label>Identificador da evidência importada<input name="evidence" defaultValue={params.evidence??""} required /></label><button className="button primary" type="submit">Conferir quitação</button></form></section>
 {preview?.ok?<section className="registry-table-panel eobra-card"><h2>{preview.description}</h2>
 <table><thead><tr><th>Valor</th><th>Elos antes da reconciliação</th><th>Histórico confirmado</th></tr></thead><tbody>
 <tr><td>Atualizado</td><td>{moneyBR(preview.before.adjusted_amount)}</td><td>{moneyBR(preview.after.adjusted_amount)}</td></tr>
 <tr><td>Recebido</td><td>{moneyBR(preview.before.paid_amount)}</td><td>{moneyBR(preview.after.paid_amount)}</td></tr>
 <tr><td>Correção</td><td>{moneyBR(preview.before.correction_amount)}</td><td>{moneyBR(preview.after.correction_amount)}</td></tr>
 </tbody></table><p>Quitação: {dateBR(preview.after.paid_at)} · {preview.after.paid_account_name}</p>
 {preview.banks?.length?<table><thead><tr><th>Movimento existente</th><th>Data</th><th>Valor</th></tr></thead><tbody>{preview.banks.map(b=><tr key={b.id}><td>{b.description??b.id}</td><td>{dateBR(b.transaction_date)}</td><td>{moneyBR(b.amount)}</td></tr>)}</tbody></table>:null}
 {preview.already_applied?<p role="status">Reconciliação já aplicada. Histórico preservado.</p>:<form action={reconcileHistoricalSettlement}>
 <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="receivable" value={params.receivable}/><input type="hidden" name="evidence" value={params.evidence}/><input type="hidden" name="preview_hash" value={preview.preview_hash}/>
 <label><input type="checkbox" name="confirm_review" required/> Conferi a quitação da origem, os componentes históricos e os movimentos existentes.</label><button type="submit" className="button primary">Confirmar reconciliação histórica</button></form>}
 </section>:null}</div></AppShell>;
}
