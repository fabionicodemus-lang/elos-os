import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { resolveActiveWorkspace } from "@/lib/workspace";
import { clockAccess } from "@/lib/attendance/access";
import { validId } from "@/lib/attendance/pilot.mjs";
import { changeLink } from "./actions";
import { Refresh } from "./refresh";
import "../hr.css";

type Mark = { source: string; external: string; at_time: string; received: string; name: string | null; code: string | null };
type Report = {
  device: { active: boolean | null; label: string; project: string; last: string | null; cursor: string; fault: string | null };
  employee: { id: string; code: string; name: string; external: string | null } | null;
  daily: number; people: number; links: number; pending: number; rows: Mark[];
};

const zone = "America/Sao_Paulo";
const display = new Intl.DateTimeFormat("pt-BR", { timeZone: zone, dateStyle: "short", timeStyle: "medium" });
const faults: Record<string,string> = {
  conflict: "O último ID voltou com dados diferentes.",
  missing_anchor: "O último registro confirmado sumiu do aparelho.",
  clock: "O relógio do leitor diverge mais de dois minutos.",
  profile: "Confira o aparelho, a versão e o Modo Ponto.",
};

export default async function ClockPage({ searchParams }: {
  searchParams: Promise<{ date?: string; page?: string; filter?: string; employee?: string; result?: string }>;
}) {
  const workspace = await resolveActiveWorkspace();
  const access = await clockAccess(workspace);
  if (!access) notFound();
  const params = await searchParams;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date());
  const date = typeof params.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
    && Number.isFinite(Date.parse(params.date)) && new Date(params.date).toISOString().startsWith(params.date)
    ? params.date : today;
  const page = Math.min(10000, Math.max(1, Math.floor(Number(params.page)) || 1));
  const pending = params.filter === "pending";
  const { data, error } = await workspace.supabase.rpc("hr_clock_report", {
    ...access.scope, day_local: date, page_no: page, pending,
    employee: access.manage && validId(params.employee) ? params.employee : null,
  });
  if (error || !data) throw new Error("Não foi possível consultar o ponto da obra.");
  const { device, employee, rows, ...counts } = data as Report;
  const path = (n: number) => `/rh/ponto?date=${date}&filter=${pending ? "pending" : "day"}&page=${n}`;
  const status = access.pending ? "Desativado" : device.fault ? "Bloqueado" : device.active ? "Conectado" : device.last ? "Sem sinal" : "Aguardando";
  const closing = Boolean(employee?.external);
  const dayLabel = date.split("-").reverse().join("/");
  return (
    <AppShell activeGroup="hr" activeItem="hr-clock" eyebrow="Recursos Humanos" title="Ponto"
      description={`${workspace.company.name} · ${device.project} · Horário de Brasília`}
      actions={access.manage ? <Link prefetch={false} className="elos-button primary" href="/rh/colaboradores">Gerenciar vínculos</Link> : undefined}>
      {!access.pending && !params.employee && <Refresh />}
      {access.pending && <div className="auth-message workspace-message">
        <strong>Coleta desligada.</strong> Aguardando a instalação e a validação do iDFace nesta obra.
        Continue usando o controle de ponto atual.
      </div>}
      <section className="hr-kpis">
        <article className="total"><span>Marcações do dia</span><strong>{counts.daily}</strong><small>{dayLabel}</small></article>
        <article><span>Colaboradores identificados</span><strong>{counts.people}</strong><small>{dayLabel}</small></article>
        <article><span>Sem vínculo na batida</span><strong>{counts.pending}</strong><small><Link href="/rh/ponto?filter=pending">Conferir todos os dias</Link></small></article>
        <article><span>{device.label}</span><strong>{status}</strong><small>{device.last ? display.format(new Date(device.last)) : "Sem sincronização"}</small></article>
      </section>
      {device.fault && <div className="auth-message error workspace-message">
        Coleta interrompida. {faults[device.fault]} Confira o último registro com a equipe técnica antes de retomar.
      </div>}
      {access.manage && params.employee && <section className="hr-table-panel">
        {params.result === "failed" || params.result === "invalid"
          ? <div className="auth-message error">Confira o ID e o colaborador. Um ID já utilizado neste leitor não pode ser reutilizado.</div>
          : params.result === "link" || params.result === "close"
            ? <div className="auth-message success">{params.result === "link" ? "Vínculo criado." : "Vínculo encerrado."}</div> : null}
        {employee ? <>
          <div className="hr-panel-head"><div><span>{device.project} · {device.label}</span><h2>{employee.name} · {employee.code}</h2></div></div>
          <form className="hr-form-grid" action={changeLink}>
            <input type="hidden" name="device" value={access.scope.d} />
            <input type="hidden" name="employee" value={employee.id} />
            <input type="hidden" name="mode" value={closing ? "close" : "link"} />
            <label><span>ID do usuário no iDFace</span>
              <input name="external" inputMode="numeric" pattern="[1-9][0-9]{0,18}" required
                readOnly={closing} defaultValue={employee.external ?? ""} placeholder="ID numérico do leitor" />
            </label>
            <div className="hr-span-2">
              <input type="checkbox" name="confirm" id="confirm" value="yes" required />
              <label htmlFor="confirm" style={{ display: "inline" }}> Confirmo o ID e a obra para {closing ? "encerrar" : "criar"} o vínculo a partir de agora.</label>
              <p>O histórico e o cadastro no aparelho permanecem intactos.</p>
            </div>
            <div className="hr-form-actions hr-span-3">
              <button type="submit" className="elos-button primary">{closing ? "Encerrar vínculo" : "Vincular ao leitor"}</button>
            </div>
          </form>
        </> : <p>Colaborador indisponível para vínculo. Confira o cadastro ativo no RH.</p>}
        <Link href="/rh/ponto">Voltar às marcações</Link>
      </section>}
      <section className="hr-toolbar">
        <form className="hr-form-grid" action="/rh/ponto">
          <label><span>Data da marcação</span><input type="date" name="date" defaultValue={date} required /></label>
          <label><span>Exibir</span><select name="filter" defaultValue={pending ? "pending" : "day"}>
            <option value="day">Todas do dia</option><option value="pending">Sem vínculo em qualquer data</option>
          </select></label>
          <div className="hr-row-actions"><button className="elos-button primary">Consultar</button><Link href="/rh/ponto">Hoje</Link></div>
        </form>
      </section>
      <section className="hr-table-panel">
        <div className="hr-panel-head"><div><span>Piloto · Somente conferência</span>
          <h2>{pending ? "Sem vínculo em qualquer data" : "Marcações de " + dayLabel}</h2></div>
          <span className="hr-status inactive">Sem efeito na folha</span>
        </div>
        <div className="registry-table-wrap"><table className="registry-table">
          <thead><tr><th>Colaborador</th><th>Marcação</th><th>Recebida no Elos</th><th>ID no leitor</th><th>Registro</th><th>Situação</th></tr></thead>
          <tbody>{rows.slice(0,50).map(row => <tr key={row.source}>
            <td><strong>{row.name ?? "Sem identificação"}</strong><small>{row.code}</small></td>
            <td>{display.format(new Date(row.at_time))}</td><td>{display.format(new Date(row.received))}</td>
            <td>{row.external}</td><td>{row.source}</td>
            <td><span className={`hr-status ${row.name ? "active" : "inactive"}`}>{row.name ? "Vinculada" : "Pendente"}</span></td>
          </tr>)}
          {!rows.length && <tr><td className="empty-table" colSpan={6}>{pending ? "Nenhuma pendência nesta página." : "Nenhuma marcação encontrada."}</td></tr>}
          </tbody>
        </table></div>
        <div className="hr-row-actions">
          {page>1 && <Link href={path(page-1)}>Anterior</Link>} Página {page}
          {rows.length>50 && page<10000 && <Link href={path(page+1)}>Próxima</Link>}
        </div>
        <p><small>Control iD iDFace · {counts.links} vínculos abertos · Último registro confirmado {device.cursor === "0" ? "—" : device.cursor}</small></p>
      </section>
    </AppShell>
  );
}
