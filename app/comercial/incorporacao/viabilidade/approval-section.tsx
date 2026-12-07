import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FeasibilityApprovalForm } from "./approval-form";

export type ApprovalSearch = { obra?: string; pagina_obras?: string };
const PAGE_SIZE = 25;

export async function FeasibilityApprovalSection({ supabase, companyId, studyId, updatedAt, legalEntityId, search }: {
  supabase: SupabaseClient; companyId: string; studyId: string; updatedAt: string; legalEntityId: string | null; search: ApprovalSearch;
}) {
  const term = (search.obra ?? "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(10000, Math.trunc(Number(search.pagina_obras)) || 1));
  let query = supabase.from("projects").select("id,name,code,legal_entity_id", { count: "exact" })
    .eq("company_id", companyId).neq("status", "archived").order("name").order("id")
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (term) query = query.ilike("name", `%${term.replace(/[\\%_]/g, "\\$&")}%`);
  const result = await query;
  const projects = result.data ?? [];
  const profiles = projects.length ? await supabase.from("commercial_development_profiles").select("project_id")
    .eq("company_id", companyId).in("project_id", projects.map((p) => p.id)) : { data: [], error: null };
  const occupied = new Set((profiles.data ?? []).map((p) => p.project_id));
  const href = (target: number) => `?${new URLSearchParams({ obra: term, pagina_obras: String(target) })}#decisao`;
  return <section className="feasibility-card feasibility-section" id="decisao">
    <div className="feasibility-section-title"><div><span>Decisão de investimento</span><h2>Aprovar estudo</h2></div>
      <p>Vincule a uma obra existente ou crie um novo empreendimento.</p></div>
    <div className="feasibility-note feasibility-warning">Salve as alterações antes de aprovar. A aprovação congela as premissas como base econômica da obra escolhida.</div>
    <form method="get" action={`/comercial/incorporacao/viabilidade/${studyId}#decisao`} className="feasibility-actions">
      <label className="feasibility-approval-field"><span>Buscar obra existente</span><input name="obra" defaultValue={term} placeholder="Nome da obra" /></label>
      <button className="elos-button" type="submit">Buscar obra</button>
    </form>
    {result.error || profiles.error ? <div className="auth-message error">Não foi possível conferir as obras e suas bases. Recarregue antes de aprovar.</div> : <>
      <FeasibilityApprovalForm key={`${page}:${term}:${updatedAt}`} studyId={studyId} updatedAt={updatedAt} projects={projects.map((p) => ({
        id: p.id, name: p.name, code: p.code,
        unavailable: occupied.has(p.id) ? "já possui base aprovada" : legalEntityId && p.legal_entity_id !== legalEntityId ? "SPE diferente do estudo" : null,
      }))} />
      {!projects.length ? <p>Nenhuma obra encontrada para esta busca.</p> : null}
      {(result.count ?? 0) > PAGE_SIZE || page > 1 ? <nav className="feasibility-actions" aria-label="Páginas de obras">
        {page > 1 ? <Link className="elos-button" href={href(page - 1)}>Obras anteriores</Link> : null}
        <span>Página {page} · {result.count ?? 0} obra(s)</span>
        {page * PAGE_SIZE < (result.count ?? 0) ? <Link className="elos-button" href={href(page + 1)}>Próximas obras</Link> : null}
      </nav> : null}
    </>}
  </section>;
}
