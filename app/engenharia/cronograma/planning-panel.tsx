"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { copyPlanning, loadPlanning, savePlanning } from "./planning-actions";
import { PackageForm, RowForm, NumberBox, br, money } from "./planning-editors";
import {
  allocate,
  blank,
  cascade,
  changePackage,
  clean,
  emptyPackage,
  fitLots,
  fromGrid,
  launch,
  lotOptions,
  packageCounts,
  refreshDates,
  remove,
  replicate,
  validate,
  type Plan,
  type Package,
  type Row,
  type Calendar,
} from "./planning";
import { readPlan, exportPlan } from "./planning-files";
import type {
  ScheduleWorkbenchActivity,
  ScheduleWorkbenchBaseline,
  ScheduleWorkbenchDependency,
} from "./schedule-workbench";
import type { ScheduleLocationOption, ScheduleServiceOption, ScheduleBudgetOption } from "./schedule-dialogs";
import type { CalendarException } from "./schedule-cascade.mjs";
import "./planning.css";

const tabs = [
  "Pacotes de trabalho",
  "Lotes",
  "Lançar atividades",
  "Atividades",
  "Copiar e replicar",
  "Importar",
  "Controle",
  "Versões",
];
export type OpenPlan = { tab: number; keys?: string[] };
type Props = {
  project: string;
  projectName: string;
  base: ScheduleWorkbenchBaseline | null;
  version: string;
  today: string;
  settings: OpenPlan;
  activities: ScheduleWorkbenchActivity[];
  dependencies: ScheduleWorkbenchDependency[];
  services: ScheduleServiceOption[];
  locations: ScheduleLocationOption[];
  budget: ScheduleBudgetOption;
  exceptions: CalendarException[];
  close: () => void;
};
type Context = Awaited<ReturnType<typeof loadPlanning>>;
const message = (e: unknown) => (e instanceof Error ? e.message : "Falha ao processar. Tente novamente.");
export function PlanningPanel(props: Props) {
  const [data, loaded] = useState<Context | null>(null),
    [error, fail] = useState("");
  const ref = useRef<HTMLDialogElement>(null),
    dismissRef = useRef<() => void>(props.close);
  const { project, budget, base } = props;
  useEffect(() => {
    const dlg = ref.current!;
    dlg.showModal();
    return () => dlg.close();
  }, []);
  useEffect(() => {
    let live = true;
    loadPlanning(project, budget.id, base?.id ?? "")
      .then((v) => {
        if (live) loaded(v);
      })
      .catch(() => {
        if (live) fail("Não foi possível carregar o orçamento e as versões. Confira a obra e as permissões.");
      });
    return () => {
      live = false;
    };
  }, [project, budget.id, base?.id]);
  return (
    <dialog
      className="pt-panel"
      aria-label="Planejamento por pacotes"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        dismissRef.current();
      }}
    >
      {data ? (
        <Workspace {...props} data={data} dismissRef={dismissRef} />
      ) : (
        <div className="pt-loading">
          {error || "Carregando pacotes, lotes e orçamento…"}
          <button onClick={props.close}>Fechar</button>
        </div>
      )}
    </dialog>
  );
}
function Workspace({
  project,
  projectName,
  base,
  version,
  today,
  settings,
  activities,
  dependencies,
  services,
  locations,
  budget,
  exceptions,
  close,
  data,
  dismissRef,
}: Props & { data: Context; dismissRef: React.RefObject<() => void> }) {
  const router = useRouter();
  const [original] = useState(() => fromGrid(activities, dependencies, locations, services, data.layout));
  const [plan, set] = useState(original),
    [past, undo] = useState<Plan[]>([]),
    [future, redo] = useState<Plan[]>([]);
  const [tab, go] = useState(settings.tab),
    [q, search] = useState(""),
    [filter, focus] = useState("all"),
    [page, jump] = useState(0);
  const [draft, edit] = useState<{ pack: Package; original: string; pos: number } | null>(null);
  const [row, open] = useState<Row | null>(null),
    [pick, choose] = useState(original.packs[0]?.name ?? "");
  const [lotNames, setLots] = useState<string[]>([]),
    [bulk, enter] = useState(""),
    [group, groupBy] = useState("");
  const [selected, select] = useState(new Set(settings.keys ?? [])),
    [source, from] = useState(""),
    [copy, setCopy] = useState<Plan | null>(null);
  const [date, at] = useState(
      () =>
        original.rows
          .filter((r) => selected.has(r.key))
          .map((r) => r.start)
          .sort()[0] ||
        base?.start_date ||
        today,
    ),
    [pace, days] = useState(0),
    [chain, link] = useState(false);
  const [incoming, imported] = useState<{ plan: Plan; inferred: number } | null>(null);
  const [busy, run] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState("");
  const [revision, revise] = useState(""),
    [code, identify] = useState(base?.code ?? "CRONO"),
    [name, rename] = useState(base?.name ?? projectName);
  const [sat, saturday] = useState(base?.work_on_saturday ?? false),
    [pending, queue] = useState<ScheduleServiceOption[]>([]);
  const [index, setIndex] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const cal: Calendar = { sat, exceptions };
  const catalog = useMemo(() => services.concat(pending), [services, pending]);
  const allLocations = useMemo(() => lotOptions(locations), [locations]);
  const [batch, linkBudget] = useState("");
  const references = new Set([
    ...plan.rows.map((r) => r.service),
    ...plan.packs.flatMap((p) => p.steps.map((s) => s.service)),
  ]);
  const additions = pending.filter((s) => references.has(s.id));
  const adding = plan.lots.filter((l) => !l.id);
  const { rows, lots, packs } = plan;
  const current = packs.find((p) => p.name === pick) ?? packs[0];
  const previous = useMemo(() => new Map(original.rows.map((r) => [r.key, r])), [original]);
  const counts = useMemo(() => packageCounts(rows), [rows]);
  const dirty = original !== plan || !!draft || !!row;
  function quit() {
    if (!busy && (!dirty || confirm("Sair e descartar as alterações desta simulação?"))) close();
  }
  useEffect(() => {
    dismissRef.current = quit;
  });
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function show(t: number) {
    go(t);
    edit(null);
    open(null);
    search("");
    jump(0);
    focus("all");
    fail("");
    tell("");
    body.current?.scrollTo(0, 0);
  }
  function commit(p: Plan, text: string, t = tab) {
    validate(p);
    undo([...past.slice(-11), plan]);
    redo([]);
    set(p);
    show(t);
    tell(text);
  }
  function restore(p: Plan) {
    set(p);
    show(tab);
    select(new Set());
    setLots([]);
  }
  function tryDo(fn: () => void) {
    try {
      fail("");
      tell("");
      fn();
    } catch (e) {
      fail(message(e));
    }
  }
  async function work(fn: () => Promise<void>) {
    if (busy) return;
    run(true);
    fail("");
    tell("");
    try {
      await fn();
    } catch (e) {
      fail(message(e));
    } finally {
      run(false);
    }
  }
  const changed = (r: Row) => {
    const o = previous.get(r.key);
    return (
      !o ||
      r.start !== o.start ||
      r.end !== o.end ||
      r.cost !== o.cost ||
      r.service !== o.service ||
      r.lot !== o.lot ||
      r.name !== o.name
    );
  };
  const late = (r: Row) => r.end < today && (r.progress ?? 0) < 100;
  const match = (s: string) => clean(s).includes(clean(q));
  const shown = rows.filter(
    (r) =>
      match([r.key, r.name, r.lot, r.pack, r.owner, r.resource, r.risk, r.external].join(" ")) &&
      (filter === "all" ||
        (filter === "changed" && changed(r)) ||
        (filter === "late" && late(r)) ||
        (filter === "early" && !!r.baseEnd && r.end < r.baseEnd) ||
        (filter === "risk" && r.risk) ||
        (filter === "mark" && r.milestone) ||
        (filter === "critical" && r.critical) ||
        (filter === "missing" && !r.service) ||
        (filter === "picked" && selected.has(r.key))),
  );
  const summary = (p: Plan) =>
    p.packs.length +
    " pacotes · " +
    p.lots.length +
    " lotes · " +
    p.rows.length +
    " linhas · " +
    p.edges.length +
    " vínculos";
  const sum = (p: Plan) => p.rows.reduce((v, r) => v + Math.round(r.cost * 100), 0) / 100;
  const total = Math.round(data.items.reduce((v, b) => v + Number(b.total_direct_cost), 0) * 100) / 100;
  const destinations = lots.filter((l) => lotNames.includes(l.name)).map((l) => l.name);
  const affected = rows.filter((r) => selected.has(r.key));
  const min = rows.reduce((s, r) => (!s || r.start < s ? r.start : s), "") || date;
  const max = rows.reduce((s, r) => (r.end > s ? r.end : s), "") || date;
  const names = useMemo(() => new Map(catalog.map((s) => [s.id, s.code])), [catalog]);
  const addPackage = (p: Package, original = "", pos = packs.length + 1) => {
    edit({ pack: p, original, pos });
    tell("");
    fail("");
    body.current?.scrollTo(0, 0);
  };
  function loadSource(p: Plan, mode: "refresh" | "replace" | "templates") {
    tryDo(() => {
      if (mode === "refresh") {
        commit(refreshDates(plan, p), "Datas e vínculos conferidos pelos IDs. Rateio preservado.", 6);
        return;
      }
      if (mode === "templates") {
        const seen = new Set(packs.map((x) => clean(x.name)));
        const extra = p.packs.filter((x) => !seen.has(clean(x.name)));
        if (!extra.length) throw Error("Todos os pacotes já existem.");
        commit(
          { ...plan, packs: packs.concat(extra) },
          extra.length + " pacotes adicionados. Os existentes foram preservados.",
          0,
        );
        return;
      }
      if (
        rows.length &&
        !confirm("Substituir a simulação pela estrutura de origem? O cronograma salvo permanecerá intacto.")
      )
        return;
      commit(
        fitLots({ ...plan, lots: allLocations }, p),
        "Estrutura carregada. Confira locais e faça os vínculos com os serviços do orçamento.",
        3,
      );
      setLots([]);
      select(new Set());
    });
  }
  const [originLabel, origin] = useState("");
  const copyOptions = (p: Plan, file = false) => (
    <div className="pt-box">
      <strong>{summary(p)}</strong>
      <p>As datas são mantidas. Custos, pagamentos e medições da origem não são gravados como execução.</p>
      <div className="pt-line">
        <button onClick={() => loadSource(p, "templates")}>Copiar só a lista de pacotes</button>
        <button onClick={() => loadSource(p, "replace")}>Usar estrutura sem custos</button>
        {file && original.rows.some((r) => r.external) && (
          <button className="primary" onClick={() => loadSource(p, "refresh")}>
            Atualizar por ID e manter rateio
          </button>
        )}
      </div>
    </div>
  );
  function write() {
    if (busy) return;
    if (
      !confirm(
        "Criar " +
          code +
          " · " +
          revision +
          " em rascunho, com " +
          adding.length +
          " novos lotes e " +
          additions.length +
          " novos serviços no catálogo?",
      )
    )
      return;
    void work(async () => {
      const result = await savePlanning({
        project,
        origin: base?.id ?? "",
        version,
        budget: budget.id,
        name,
        code,
        revision,
        start: min,
        sat,
        plan,
        catalog: additions,
      });
      if (!result.id) throw Error(result.error);
      close();
      router.push("/engenharia/cronograma?baseline=" + result.id + "&success=Nova+vers%C3%A3o+em+rascunho");
      router.refresh();
    });
  }
  const find = (
    <input
      type="search"
      placeholder="Buscar por nome, código ou lote"
      aria-label="Buscar no planejamento"
      value={q}
      onChange={(e) => {
        search(e.target.value);
        jump(0);
      }}
    />
  );
  const targets = (
    <>
      <div className="pt-line">
        <h3>Lotes de destino · {destinations.length}</h3>
        <button onClick={() => setLots(lots.map((l) => l.name))}>Todos</button>
        <button onClick={() => setLots([])}>Limpar</button>
        {[...new Set(lots.map((l) => l.group).filter(Boolean))].map((g) => (
          <button key={g} onClick={() => setLots(lots.filter((l) => l.group === g).map((l) => l.name))}>
            {g}
          </button>
        ))}
      </div>
      <div className="pt-lots">
        {lots.map((l) => (
          <label key={l.name} className="pt-check">
            <input
              type="checkbox"
              checked={lotNames.includes(l.name)}
              onChange={(e) =>
                setLots(e.target.checked ? lotNames.concat(l.name) : lotNames.filter((k) => k !== l.name))
              }
            />
            {l.name}
          </label>
        ))}
        {!lots.length && <button onClick={() => show(1)}>Cadastrar lotes</button>}
      </div>
      {tab !== 1 && (
        <div className="pt-fields">
          <label>
            Primeiro início
            <input type="date" value={date} onChange={(e) => at(e.target.value)} />
          </label>
          <NumberBox label="Ritmo em dias úteis por lote" value={pace} on={days} />
          <label className="pt-check">
            <input type="checkbox" checked={!pace} onChange={(e) => days(e.target.checked ? 0 : 1)} />
            Lotes simultâneos
          </label>
        </div>
      )}
    </>
  );
  const controls = (
    <div className="pt-line">
      {find}
      <select
        aria-label="Filtrar atividades"
        value={filter}
        onChange={(e) => {
          focus(e.target.value);
          jump(0);
        }}
      >
        {Object.entries({
          all: "Todas as atividades",
          changed: "Alterações da simulação",
          late: "Atrasadas",
          early: "Adiantadas em relação à base",
          risk: "Restrições",
          mark: "Datas marco",
          critical: "Críticas na origem",
          missing: "Sem serviço do catálogo",
          picked: "Selecionadas",
        }).map(([k, v]) => (
          <option value={k} key={k}>
            {v}
          </option>
        ))}
      </select>
      <span>{shown.length} linhas</span>
    </div>
  );
  const count = Math.max(1, Math.ceil(shown.length / 60));
  const active = Math.min(page, count - 1);
  const table = (
    <>
      <div className="pt-table">
        <table>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Selecionar resultados"
                  checked={!!shown.length && shown.every((r) => selected.has(r.key))}
                  onChange={(e) => {
                    const ids = new Set(selected);
                    for (const r of shown) {
                      if (e.target.checked) ids.add(r.key);
                      else ids.delete(r.key);
                    }
                    select(ids);
                  }}
                />
              </th>
              <th>Lote e serviço</th>
              <th>Início</th>
              <th>Fim</th>
              <th>Dias</th>
              <th>Origem</th>
              <th>Custo</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(active * 60, (active + 1) * 60).map((r) => (
              <tr key={r.key} className={changed(r) ? "pt-changed" : ""}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={"Selecionar " + r.key}
                    checked={selected.has(r.key)}
                    onChange={(e) => {
                      const ids = new Set(selected);
                      if (e.target.checked) ids.add(r.key);
                      else ids.delete(r.key);
                      select(ids);
                    }}
                  />
                </td>
                <td>
                  <small>
                    {r.lot || "Geral"} · {r.pack} · {names.get(r.service) || "Sem vínculo"}
                  </small>
                  <button className="pt-text" onClick={() => open(r)}>
                    {r.milestone ? "◆ " : ""}
                    {r.name}
                  </button>
                  {r.risk && <small className="pt-warn">{r.risk}</small>}
                  <small>{[r.owner, r.resource].filter(Boolean).join(" · ")}</small>
                </td>
                <td>{br(r.start)}</td>
                <td className={late(r) ? "pt-warn" : ""}>{br(r.end)}</td>
                <td>{r.days}</td>
                <td>{r.progress != null ? r.progress + "%" : "—"}</td>
                <td>{money(r.cost)}</td>
                <td>
                  <button
                    onClick={() => {
                      select(new Set([r.key]));
                      at(r.start);
                      show(4);
                    }}
                  >
                    Copiar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pt-line">
        <button disabled={!active} onClick={() => jump(active - 1)}>
          Anterior
        </button>
        <span>
          {active + 1} de {count}
        </span>
        <button disabled={active >= count - 1} onClick={() => jump(active + 1)}>
          Próxima
        </button>
      </div>
    </>
  );
  const tabsNav = (
    <nav>
      {tabs.map((t, i) => (
        <button
          key={t}
          aria-pressed={tab === i}
          onClick={() => {
            if (!(draft || row) || confirm("Voltar sem aplicar as alterações deste formulário?")) show(i);
          }}
        >
          {t}
        </button>
      ))}
    </nav>
  );
  return (
    <>
      <header>
        <div>
          <small>
            {projectName} · {base?.version ?? "Novo planejamento"}
          </small>
          <h2>
            {draft ? (draft.original ? "Editar pacote" : "Criar pacote") : row ? "Editar atividade" : tabs[tab]}
          </h2>
        </div>
        <button aria-label="Fechar planejamento" onClick={quit}>
          Fechar ×
        </button>
      </header>
      {tabsNav}
      <div className="pt-status">
        <span>{summary(plan)}</span>
        <button
          disabled={!!draft || !!row || !past.length || busy}
          onClick={() => {
            restore(past[past.length - 1]);
            undo(past.slice(0, -1));
            redo([plan, ...future]);
          }}
        >
          ↶ Desfazer
        </button>
        <button
          disabled={!!draft || !!row || !future.length || busy}
          onClick={() => {
            restore(future[0]);
            redo(future.slice(1));
            undo(past.concat(plan));
          }}
        >
          ↷ Refazer
        </button>
      </div>
      {(notice || error || busy) && (
        <div role={error ? "alert" : "status"} className={"pt-feedback " + (error ? "pt-error" : "")}>
          {busy ? "Processando…" : error || notice}
        </div>
      )}
      <div className="pt-body" ref={body} inert={busy}>
        {draft ? (
          <PackageForm
            pack={draft.pack}
            position={draft.pos}
            services={catalog}
            create={data.catalog ? (s) => queue([...pending, s]) : undefined}
            cancel={() => edit(null)}
            apply={(p, pos, launchNow) =>
              tryDo(() => {
                const t = { ...p, name: p.name.trim() };
                commit(
                  changePackage(plan, draft.original, t, pos),
                  "Pacote guardado na simulação.",
                  launchNow ? 2 : 0,
                );
                choose(t.name);
              })
            }
          />
        ) : row ? (
          <RowForm
            key={row.key}
            row={row}
            plan={plan}
            cal={cal}
            services={catalog}
            cancel={() => open(null)}
            apply={(p, auto) =>
              tryDo(() => commit(auto ? cascade(p, cal) : p, "Atividade atualizada na simulação."))
            }
          />
        ) : tab === 0 ? (
          <>
            <div className="pt-line">
              {find}
              <button onClick={() => show(4)}>Copiar de outra obra</button>
              <button className="primary" onClick={() => addPackage(emptyPackage())}>
                + Criar pacote
              </button>
            </div>
            <p>Cadastre os serviços uma vez e lance o pacote nos pavimentos desejados.</p>
            {packs.map(
              (p, i) =>
                match(p.name + " " + p.steps.map((s) => s.name).join(" ")) && (
                  <div key={p.name} className="pt-entry">
                    <i style={{ background: p.color }} />
                    <div>
                      <strong>
                        {i + 1} · {p.name}
                      </strong>
                      <small>
                        {counts.get(p.name) ?? 0} {counts.get(p.name) === 1 ? "atividade" : "atividades"} ·{" "}
                        {p.steps.length} {p.steps.length === 1 ? "serviço" : "serviços"}
                        {p.steps.length > 1 &&
                          " · " +
                            p.steps
                              .slice(0, 3)
                              .map((s) => s.name)
                              .join(p.auto ? " → " : " / ") +
                            (p.steps.length > 3 ? " …" : "")}
                      </small>
                    </div>
                    <button
                      onClick={() => {
                        choose(p.name);
                        show(2);
                      }}
                    >
                      Lançar
                    </button>
                    <button onClick={() => addPackage(p, p.name, i + 1)}>Editar</button>
                    <button onClick={() => addPackage({ ...p, name: p.name + " (cópia)" })}>Duplicar</button>
                    <button
                      disabled={counts.has(p.name)}
                      onClick={() =>
                        tryDo(() =>
                          commit({ ...plan, packs: packs.filter((x) => x !== p) }, "Modelo removido."),
                        )
                      }
                    >
                      Excluir
                    </button>
                  </div>
                ),
            )}
          </>
        ) : tab === 1 ? (
          <>
            <div className="pt-fields">
              <label>
                Nomes dos lotes · um por linha
                <textarea
                  placeholder={"Térreo\nTipo 01\nTipo 02"}
                  value={bulk}
                  onChange={(e) => enter(e.target.value)}
                />
              </label>
              <label>
                Grupo de replicação
                <input placeholder="Ex. Tipos" value={group} onChange={(e) => groupBy(e.target.value)} />
              </label>
              <button
                className="primary"
                disabled={!bulk.trim()}
                onClick={() =>
                  tryDo(() => {
                    const n = bulk
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    const fresh = fitLots(
                      { ...plan, lots: [...allLocations, ...lots.filter((l) => !l.id)] },
                      { ...blank(), lots: n.map((name) => ({ name, code: "", id: "", group: group.trim() })) },
                    );
                    commit({ ...plan, lots: lots.concat(fresh.lots) }, "Lotes incluídos na simulação.");
                    enter("");
                  })
                }
              >
                + Adicionar lotes
              </button>
            </div>
            {targets}
            <div className="pt-line">
              <button
                disabled={!destinations.length}
                onClick={() =>
                  tryDo(() =>
                    commit(
                      {
                        ...plan,
                        lots: lots.map((l) =>
                          destinations.includes(l.name) ? { ...l, group: group.trim() } : l,
                        ),
                      },
                      "Grupo atualizado.",
                    ),
                  )
                }
              >
                Aplicar grupo à seleção
              </button>
              <button
                disabled={!destinations.length || rows.some((r) => destinations.includes(r.lot))}
                onClick={() =>
                  tryDo(() => {
                    commit(
                      { ...plan, lots: lots.filter((l) => !destinations.includes(l.name)) },
                      "Removidos somente desta simulação.",
                    );
                    setLots([]);
                  })
                }
              >
                Retirar lotes vazios
              </button>
            </div>
            {lots.map((l, i) => (
              <div className="pt-entry" key={l.name}>
                <div>
                  <strong>
                    {i + 1} · {l.name}
                  </strong>
                  <small>
                    {l.code} · {l.group || "Não agrupado"} {l.id ? "" : " · novo"}
                  </small>
                </div>
                {[-1, 1].map((j) => (
                  <button
                    key={j}
                    disabled={!lots[i + j]}
                    onClick={() =>
                      tryDo(() => {
                        const list = lots.slice();
                        list.splice(i, 1);
                        list.splice(i + j, 0, l);
                        commit({ ...plan, lots: list }, "Ordem atualizada.");
                      })
                    }
                  >
                    {j < 0 ? "↑ Subir" : "↓ Descer"}
                  </button>
                ))}
              </div>
            ))}
          </>
        ) : tab === 2 ? (
          <>
            <label>
              Pacote de trabalho
              <select value={current?.name ?? ""} onChange={(e) => choose(e.target.value)}>
                {packs.map((t) => (
                  <option key={t.name}>{t.name}</option>
                ))}
              </select>
            </label>
            {!current ? (
              <button onClick={() => show(0)}>Criar primeiro pacote</button>
            ) : (
              <>
                <p>
                  {current.steps.map((x) => x.name + " · " + x.days + " d").join(" / ") ||
                    "Uma atividade por lote"}
                </p>
                {targets}
                <label className="pt-check">
                  <input type="checkbox" checked={chain} onChange={(e) => link(e.target.checked)} />
                  Vincular a última etapa de um lote à primeira do próximo
                </label>
                <button
                  className="primary"
                  disabled={!destinations.length}
                  onClick={() =>
                    tryDo(() => {
                      if (
                        rows.some((r) => r.pack === current.name && destinations.includes(r.lot)) &&
                        !confirm("Este pacote já existe em alguns lotes. Adicionar outra ocorrência sem custo?")
                      )
                        return;
                      const p = launch(plan, current, destinations, date, pace, cal, chain);
                      commit(
                        p,
                        p.rows.length - rows.length + " linhas lançadas. Confira o rateio em Versões.",
                        3,
                      );
                      focus("changed");
                    })
                  }
                >
                  Lançar em {destinations.length} {destinations.length === 1 ? "lote" : "lotes"}
                </button>
              </>
            )}
          </>
        ) : tab === 3 || tab === 6 ? (
          <>
            {tab === 6 && (
              <>
                <div className="pt-line">
                  <button
                    onClick={() => {
                      focus("late");
                      jump(0);
                    }}
                  >
                    {rows.filter(late).length} atrasadas
                  </button>
                  <button
                    onClick={() => {
                      focus("risk");
                      jump(0);
                    }}
                  >
                    {rows.filter((r) => r.risk).length} restrições
                  </button>
                  <button
                    onClick={() => {
                      focus("mark");
                      jump(0);
                    }}
                  >
                    {rows.filter((r) => r.milestone).length} marcos
                  </button>
                  <button
                    onClick={() =>
                      tryDo(() => {
                        const p = cascade(plan, cal);
                        commit(
                          p,
                          p.rows.filter((r, i) => r.start !== rows[i].start).length +
                            " atividades reposicionadas na simulação.",
                        );
                        focus("changed");
                      })
                    }
                  >
                    Reprogramação automática
                  </button>
                </div>
                <p>
                  O avanço é o da origem. A reprogramação empurra as sucessoras conforme os vínculos. Use
                  Desfazer para voltar.
                </p>
                <div className="pt-line">
                  {base?.status === "approved" && (
                    <a href={"/execucao/cronograma?baseline=" + base.id} target="_blank" rel="noreferrer">
                      Medições e histórico ↗
                    </a>
                  )}
                  <a href="/engenharia/cronograma" target="_blank" rel="noreferrer">
                    Equipes e calendário ↗
                  </a>
                  <button
                    onClick={() =>
                      void work(async () => {
                        const blob = await exportPlan(plan);
                        const href = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = href;
                        a.download = "cronograma-" + code + ".xlsx";
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(href), 3000);
                      })
                    }
                  >
                    Exportar Excel
                  </button>
                </div>
              </>
            )}
            {controls}
            <div className="pt-line">
              <span>{affected.length} selecionadas</span>
              <button disabled={!affected.length} onClick={() => select(new Set())}>
                Limpar
              </button>
              <button
                disabled={!affected.length}
                onClick={() => {
                  at(affected.map((r) => r.start).sort()[0]);
                  show(4);
                }}
              >
                Replicar seleção
              </button>
              <button
                disabled={!affected.length}
                onClick={() =>
                  tryDo(() => {
                    if (
                      confirm("Retirar " + affected.length + " linhas e seus vínculos apenas desta simulação?")
                    ) {
                      commit(remove(plan, selected), "Seleção removida.");
                      select(new Set());
                    }
                  })
                }
              >
                Excluir em massa
              </button>
            </div>
            {!!affected.length && (
              <details className="pt-box">
                <summary>Vincular seleção ao orçamento</summary>
                <p>
                  A troca de serviço zera a quantidade e o custo das linhas alteradas na simulação. Refaça o
                  rateio em Versões.
                </p>
                <label>
                  Serviço do orçamento
                  <select value={batch} onChange={(e) => linkBudget(e.target.value)}>
                    <option value="">Escolha um serviço</option>
                    {data.items.map(
                      (item, i) =>
                        item.service_id &&
                        names.has(item.service_id) && (
                          <option key={i} value={item.service_id}>
                            {item.code} · {item.description}
                          </option>
                        ),
                    )}
                  </select>
                </label>
                <button
                  disabled={!batch}
                  onClick={() =>
                    tryDo(() => {
                      const ref = catalog.find((s) => s.id === batch);
                      if (
                        !ref ||
                        !confirm("Vincular " + affected.length + " linhas a " + ref.code + " nesta simulação?")
                      )
                        return;
                      commit(
                        {
                          ...plan,
                          rows: rows.map((r) =>
                            selected.has(r.key) && r.service !== batch
                              ? { ...r, service: batch, unit: ref.unit, cost: 0, qty: 0 }
                              : r,
                          ),
                        },
                        "Seleção vinculada. Confira o rateio em Versões.",
                      );
                      select(new Set());
                      linkBudget("");
                    })
                  }
                >
                  Vincular seleção
                </button>
              </details>
            )}
            {table}
          </>
        ) : tab === 4 ? (
          <>
            <h3>Copiar lista de outro projeto ou versão</h3>
            <div className="pt-line">
              <select
                aria-label="Origem da cópia"
                value={source}
                onChange={(e) => {
                  from(e.target.value);
                  setCopy(null);
                }}
              >
                <option value="">Escolha a versão de origem</option>
                {data.sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                disabled={!source}
                onClick={() =>
                  void work(async () => {
                    setCopy(await copyPlanning(project, source));
                  })
                }
              >
                Carregar lista
              </button>
            </div>
            {copy && copyOptions(copy)}
            <h3>Replicar atividades selecionadas · {affected.length}</h3>
            {!affected.length ? (
              <button onClick={() => show(3)}>Selecionar atividades</button>
            ) : (
              <>
                <p>
                  {affected
                    .slice(0, 4)
                    .map((a) => a.lot + " · " + a.name)
                    .join(" / ")}
                  {affected.length > 4 ? " e mais " + (affected.length - 4) : ""}
                </p>
                {targets}
                <p>
                  Serão copiados apenas os vínculos internos da seleção. Os novos serviços começam sem valor,
                  quantidade e avanço.
                </p>
                <button
                  className="primary"
                  disabled={!destinations.length}
                  onClick={() =>
                    tryDo(() => {
                      const p = replicate(plan, selected, destinations, date, pace, cal);
                      commit(p, p.rows.length - rows.length + " linhas copiadas.", 3);
                      select(new Set());
                      focus("changed");
                    })
                  }
                >
                  Replicar em {destinations.length} {destinations.length === 1 ? "lote" : "lotes"}
                </button>
              </>
            )}
          </>
        ) : tab === 5 ? (
          <>
            <h3>Importar cronograma</h3>
            <p>
              Use o Excel do Prevision com ID, pacote, lote, início e término. Inclua predecessoras e sucessoras
              para manter a sequência. O XML do MS Project usa a hierarquia pacote e lote.
            </p>
            <label className="pt-box">
              Excel, CSV ou XML · até 8 MB
              <input
                type="file"
                accept=".xlsx,.csv,.xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file)
                    void work(async () => {
                      imported(null);
                      origin(file.name);
                      imported(await readPlan(file, cal));
                    });
                }}
              />
            </label>
            <button
              onClick={() => {
                const a = document.createElement("a");
                a.href =
                  "data:text/csv;charset=utf-8," +
                  encodeURIComponent(
                    "\ufeffID;Pacote de trabalho;Serviço;Lote;Início;Fim;Predecessoras\n1;Estrutura;Fôrmas;Tipo 01;06/01/2027;07/01/2027;\n2;Estrutura;Armação;Tipo 01;08/01/2027;08/01/2027;1",
                  );
                a.download = "modelo-cronograma.csv";
                a.click();
              }}
            >
              Baixar modelo CSV
            </button>
            {incoming && (
              <>
                <h3>{originLabel}</h3>
                <p>
                  {incoming.inferred} vínculos com tipo e intervalo calculados pelas datas. Verifique os
                  vínculos antes de reprogramar. O avanço do arquivo serve para consulta.
                </p>
                {copyOptions(incoming.plan, true)}
              </>
            )}
          </>
        ) : (
          <>
            <h3>Salvar como nova versão</h3>
            <div className="pt-fields">
              <label>
                Código
                <input value={code} onChange={(e) => identify(e.target.value)} />
              </label>
              <label>
                Revisão
                <input placeholder="Ex. R06" value={revision} onChange={(e) => revise(e.target.value)} />
              </label>
              <label>
                Nome
                <input value={name} onChange={(e) => rename(e.target.value)} />
              </label>
            </div>
            <label className="pt-check">
              <input type="checkbox" checked={sat} onChange={(e) => saturday(e.target.checked)} />
              Trabalhar aos sábados nos próximos lançamentos e simulações
            </label>
            <div className="pt-box">
              <strong>
                {br(min)} a {br(max)} · {rows.filter(changed).length} linhas novas ou modificadas
              </strong>
              <p>
                {adding.length} novos lotes · {additions.length} novos serviços no catálogo. As medições
                permanecem na versão de origem.
              </p>
              {(!!adding.length || !!additions.length) && (
                <details>
                  <summary>Conferir novos cadastros</summary>
                  {[
                    ...adding.map((l) => l.code + " · " + l.name),
                    ...additions.map((s) => s.code + " · " + s.description),
                  ].map((v, i) => (
                    <p key={i}>{v}</p>
                  ))}
                </details>
              )}
              <p>
                {budget.code} · {budget.version} · {money(total)} orçados
              </p>
              <strong>
                {money(sum(plan))} distribuídos · {money(total - sum(plan))} de saldo
              </strong>
              <p>
                O rateio refaz a distribuição por serviço do orçamento, incluindo as cópias. Os itens sem
                vínculo ficam pendentes. Preserve os pesos originais quando já estiverem corretos.
              </p>
              <div className="pt-line">
                <select
                  aria-label="Critério de rateio"
                  value={index}
                  onChange={(e) => setIndex(Number(e.target.value))}
                >
                  <option value={0}>Partes iguais</option>
                  <option value={1}>Proporcional aos dias úteis</option>
                </select>
                <button
                  onClick={() =>
                    tryDo(() => {
                      if (
                        confirm(
                          "Redistribuir os custos e quantitativos dos serviços vinculados nesta simulação?",
                        )
                      )
                        commit(allocate(plan, data.items, index === 1), "Rateio atualizado. Confira o saldo.");
                    })
                  }
                >
                  Refazer rateio
                </button>
              </div>
              <details>
                <summary>Conferir vínculos do orçamento</summary>
                {data.items.map((item, i) => (
                  <div className="pt-line" key={i}>
                    <span>
                      {item.code} · {item.description}
                    </span>
                    <strong>
                      {item.service_id && references.has(item.service_id)
                        ? rows.filter((r) => r.service === item.service_id).length + " linhas"
                        : "Sem vínculo"}{" "}
                      · {money(Number(item.total_direct_cost))}
                    </strong>
                  </div>
                ))}
              </details>
            </div>
            <button
              className="primary"
              disabled={!revision.trim() || busy || sum(plan) > total + 0.001}
              onClick={write}
            >
              Salvar rascunho
            </button>
          </>
        )}
      </div>
      <footer>
        <span>Simulação · {money(sum(plan))}</span>
        {tab !== 7 && (
          <button className="primary" disabled={!!draft || !!row || busy} onClick={() => show(7)}>
            Conferir e salvar
          </button>
        )}
      </footer>
    </>
  );
}
