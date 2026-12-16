"use client";
import { PlanningGrid } from "./planning-grid";
import { Packages, Lots, ActivityForm, CopyList, BulkEdit } from "./planning-entry";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { copyPlanning, loadPlanning, savePlanning } from "./planning-actions";
import { PackageForm, RowForm, NumberBox, br, money } from "./planning-editors";
import {
  allocate,
  linkedRows,
  shiftRows,
  cascade,
  changePackage,
  clean,
  emptyPackage,
  fitLots,
  fromGrid,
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
  "Criar atividade",
  "Atividades",
  "Copiar e replicar",
  "Importar",
  "Controle",
  "Versões",
  "Funcionalidades",
  "Atividade",
  "Seleção múltipla",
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
      className="pt-panel pg-editor"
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
  const [dependenciesFirst, showDependencies] = useState(false);
  const [row, open] = useState<Row | null>(null),
    [pick, choose] = useState("");
  const [lotNames, setLots] = useState<string[]>([]);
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
    [pace, days] = useState(0);
  const [incoming, imported] = useState<{ plan: Plan; inferred: number } | null>(null);
  const [busy, run] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState("");
  const [revision, revise] = useState(data.next?.version ?? (base ? "" : "R01")),
    [code, identify] = useState(data.next?.code ?? base?.code ?? "CRONO"),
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
  const current = packs.find((p) => p.name === pick);
  const previous = useMemo(() => new Map(original.rows.map((r) => [r.key, r])), [original]);
  const counts = useMemo(() => packageCounts(rows), [rows]);
  const dirty = original !== plan || !!draft || !!row;
  function quit() {
    if (!busy && (!dirty || confirm("Sair e descartar as alterações desta simulação?"))) close();
  }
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
    copyKind(null);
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
    [
      [p.packs.length, "pacote"],
      [p.lots.length, "lote"],
      [p.rows.length, "linha"],
      [p.edges.length, "vínculo"],
    ]
      .map(([count, label]) => count + " " + label + (count === 1 ? "" : "s"))
      .join(" · ");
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
    if (busy || !budget.id) return;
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
                  <button
                    className="pt-text"
                    onClick={() => {
                      launched(false);
                      showDependencies(false);
                      open(r);
                    }}
                  >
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
  const [compare, setCompare] = useState(false),
    [critical, onlyCritical] = useState(false);
  const [field, setField] = useState(""),
    [kind, copyKind] = useState<"lots" | "packs" | null>(null);
  const [anchor, locate] = useState({ lot: "", date: "" });
  const [fromBoard, launched] = useState(false);
  const [quick, point] = useState<Row | null>(() =>
    settings.tab === 9 ? (original.rows.find((r) => selected.has(r.key)) ?? null) : null,
  );
  function navigate(to: number) {
    if (busy) return;
    if ((draft || row) && !confirm("Voltar sem aplicar as alterações deste formulário?")) return;
    copyKind(null);
    setField("");
    point(null);
    show(to);
  }
  function back() {
    if (busy) return;
    if (draft) {
      edit(null);
      return;
    }
    if (row) {
      open(null);
      if (fromBoard) show(-1);
      return;
    }
    if (tab === -1) {
      quit();
      return;
    }
    if (tab === 8 || tab === 2 || tab === 9 || tab === 10) {
      navigate(-1);
      return;
    }
    if (kind && tab === 4) {
      navigate(kind === "lots" ? 1 : 0);
      return;
    }
    navigate(8);
  }
  function revert(forward = false) {
    const target = forward ? future[0] : past.at(-1);
    if (!target || draft || row || busy) return;
    restore(target);
    if (forward) {
      redo(future.slice(1));
      undo(past.concat(plan));
    } else {
      undo(past.slice(0, -1));
      redo([plan, ...future]);
    }
    point(null);
    show(-1);
  }
  useEffect(() => {
    dismissRef.current = back;
    const shortcut = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
      ) {
        const key = e.key.toLowerCase();
        if (key === "z" || key === "y") {
          e.preventDefault();
          revert(key === "y" || e.shiftKey);
        }
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  });
  function gridCommand(cmd: string, r: Row) {
    if (busy) return;
    if (cmd === "individual" || cmd === "dependencies") {
      show(3);
      launched(true);
      showDependencies(cmd === "dependencies");
      open(r);
      return;
    }
    if (cmd === "multiple") {
      const ids = new Set(linkedRows(plan, r).map((t) => t.key));
      select(ids);
      show(10);
      return;
    }
    if (cmd === "copy") {
      const items = selected.has(r.key) ? selected : new Set([r.key]);
      select(items);
      setLots([]);
      at(
        rows
          .filter((t) => items.has(t.key))
          .map((t) => t.start)
          .sort()[0],
      );
      copyKind(null);
      show(4);
      return;
    }
    if (cmd === "remove" && confirm("Retirar " + r.name + " e seus vínculos somente desta simulação?")) {
      tryDo(() => {
        commit(remove(plan, new Set([r.key])), "Atividade retirada da simulação.", -1);
        select(new Set());
      });
    }
  }
  function exportXlsx() {
    void work(async () => {
      const file = await exportPlan(plan),
        href = URL.createObjectURL(file),
        a = document.createElement("a");
      a.href = href;
      a.download = "cronograma-" + code + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 3000);
    });
  }
  const actions = { plan, commit, attempt: tryDo };
  function fromProject(what: "lots" | "packs") {
    copyKind(what);
    setCopy(null);
    from("");
    show(4);
  }
  function bulkField(label: string) {
    setField(label);
    select(new Set());
    show(10);
  }
  function openMenu(id: number) {
    navigate(id);
    if (id === 2) setLots([]);
  }
  const wide = !row && !draft && (tab === 3 || tab === 6);
  const activeTab = !!draft || !!row || tab !== -1;
  const canAct = !activeTab && !busy;
  const toggle = () => navigate(activeTab ? -1 : 8);
  const status = !!past.length || plan !== original;
  return (
    <>
      <header className="pg-head">
        <div>
          <strong>{projectName}</strong>{" "}
          <small>
            · {base?.version ?? "Novo cronograma"} · Simulação {status ? "com alterações" : ""}
          </small>
        </div>
        <div className="pg-head-actions">
          <button
            aria-label="Desfazer"
            title="Desfazer (Ctrl+Z)"
            disabled={!past.length || !!draft || !!row || busy}
            onClick={() => revert()}
          >
            ↶
          </button>
          <button
            aria-label="Refazer"
            title="Refazer (Ctrl+Y)"
            disabled={!future.length || !!draft || !!row || busy}
            onClick={() => revert(true)}
          >
            ↷
          </button>
          <button className="pg-aux" aria-pressed={compare} onClick={() => setCompare(!compare)}>
            Comparar com a linha de base
          </button>
          <button
            className="pg-aux"
            aria-pressed={critical}
            onClick={() => onlyCritical(!critical)}
            title="Atividades críticas sinalizadas na origem"
          >
            Caminho crítico
          </button>
          <button aria-label="Fechar planejamento" disabled={busy} onClick={quit}>
            Sair
          </button>
          <button disabled={busy || !!draft || !!row} onClick={() => navigate(7)}>
            Salvar versão
          </button>
          <button disabled={busy} aria-label="Funcionalidades" className="primary" onClick={() => navigate(8)}>
            ☰ <span>Funcionalidades</span>
          </button>
        </div>
      </header>
      <div className="pg-work">
        <div className="pg-view" inert={!canAct}>
          <PlanningGrid
            plan={plan}
            start={base?.start_date || min || today}
            today={today}
            selected={selected}
            select={select}
            create={(lot, d) => {
              setLots([lot]);
              at(d);
              choose("");
              show(2);
            }}
            act={gridCommand}
            move={(r, n, resize, linked) =>
              tryDo(() => {
                const ids = selected.has(r.key) ? selected : new Set([r.key]);
                commit(
                  shiftRows(plan, ids, n, cal, resize, linked),
                  resize ? "Duração atualizada." : "Atividade reposicionada.",
                  -1,
                );
              })
            }
            enabled={canAct}
            open={openMenu}
            showBase={compare}
            critical={critical}
            focusLot={anchor.lot}
            focusDate={anchor.date}
          />
        </div>
        {!activeTab && (
          <button className="pg-fab" title="Funcionalidades" aria-label="Ferramentas" onClick={toggle}>
            ☰
          </button>
        )}
        {activeTab && (
          <aside className={"pg-drawer" + (wide ? " pg-wide" : "")}>
            <header>
              <button onClick={back} disabled={busy} aria-label="Voltar">
                ←
              </button>
              <h2>
                {draft
                  ? draft.original
                    ? "Editar pacote"
                    : "Criar pacote"
                  : row
                    ? "Edição individual"
                    : kind
                      ? "Copiar lista de outro projeto"
                      : tabs[tab]}
              </h2>
              <button disabled={busy} onClick={() => navigate(-1)} aria-label="Voltar ao cronograma">
                ×
              </button>
            </header>
            {(notice || error || busy) && (
              <div role={error ? "alert" : "status"} className={"pt-feedback " + (error ? "pt-error" : "")}>
                {busy ? "Processando…" : error || notice}
              </div>
            )}
            <div className="pt-body" ref={body} inert={busy}>
              {tab === 8 && !draft && !row ? (
                <div className="pg-features">
                  <h3>Cotidiano</h3>
                  <button
                    onClick={() => {
                      show(6);
                      focus("late");
                    }}
                  >
                    Atrasos e adiantamentos<small>{rows.filter(late).length} atrasadas</small>
                  </button>
                  <button onClick={() => show(6)}>Reprogramação automática</button>
                  <button onClick={() => show(7)}>Versões</button>
                  <h3>Configurações</h3>
                  <button onClick={() => show(1)}>Lotes</button>
                  <button onClick={() => show(0)}>Pacotes de trabalho</button>
                  <button onClick={() => bulkField("Atribuir unidade de medida")}>
                    Atribuir unidade de medida
                  </button>
                  <button onClick={() => openMenu(2)}>Criar atividade</button>
                  <button onClick={() => bulkField("Datas marco")}>Datas marco</button>
                  <button onClick={() => bulkField("Responsáveis")}>Responsáveis</button>
                  <button onClick={() => bulkField("Recursos")}>Recursos</button>
                  <h3>Outros</h3>
                  <button onClick={() => show(3)}>Atividades</button>
                  <button onClick={() => navigate(4)}>Copiar lista de outro projeto</button>
                  <button onClick={() => show(5)}>Importar</button>
                  <button onClick={exportXlsx}>Exportar Excel</button>
                  <button onClick={() => setCompare(!compare)}>
                    Comparar com a linha de base <small>{compare ? "Ativo" : "Inativo"}</small>
                  </button>
                  <button onClick={() => onlyCritical(!critical)}>
                    Caminho crítico da origem <small>{critical ? "Ativo" : "Inativo"}</small>
                  </button>
                </div>
              ) : tab === 9 && quick && !row ? (
                <div className="pg-features">
                  <h3>
                    {quick.lot} · {quick.name}
                  </h3>
                  <button onClick={() => gridCommand("individual", quick)}>Edição individual</button>
                  <button onClick={() => gridCommand("multiple", quick)}>Seleção múltipla</button>
                  <button onClick={() => gridCommand("dependencies", quick)}>Editar dependências</button>
                  <button onClick={() => gridCommand("copy", quick)}>Copiar</button>
                </div>
              ) : tab === 10 ? (
                <BulkEdit {...actions} selected={selected} select={select} cal={cal} field={field} />
              ) : draft ? (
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
                        launchNow || tab === 2 ? 2 : 0,
                      );
                      choose(t.name);
                    })
                  }
                />
              ) : row ? (
                <RowForm
                  dependenciesFirst={dependenciesFirst}
                  key={row.key}
                  row={row}
                  plan={plan}
                  cal={cal}
                  services={catalog}
                  cancel={back}
                  apply={(p, auto) =>
                    tryDo(() =>
                      commit(
                        auto ? cascade(p, cal) : p,
                        "Atividade atualizada na simulação.",
                        fromBoard ? -1 : 3,
                      ),
                    )
                  }
                />
              ) : tab === 0 ? (
                <Packages
                  {...actions}
                  counts={counts}
                  show={show}
                  edit={addPackage}
                  copy={() => fromProject("packs")}
                  launchNow={(p) => {
                    choose(p.name);
                    setLots([]);
                    show(2);
                  }}
                />
              ) : tab === 1 ? (
                <Lots {...actions} available={allLocations} show={show} copy={() => fromProject("lots")} />
              ) : tab === 2 ? (
                <ActivityForm
                  {...actions}
                  cal={cal}
                  initial={current}
                  dates={date}
                  chosen={lotNames}
                  createLot={() => show(1)}
                  createPack={() => addPackage(emptyPackage())}
                  onLaunch={(d, l, p) => {
                    locate({ date: d, lot: l });
                    choose(p);
                    at(d);
                    select(new Set());
                    setLots([]);
                  }}
                />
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
                            confirm(
                              "Retirar " + affected.length + " linhas e seus vínculos apenas desta simulação?",
                            )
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
                        A troca de serviço zera a quantidade e o custo das linhas alteradas na simulação. Refaça
                        o rateio em Versões.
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
                              !confirm(
                                "Vincular " + affected.length + " linhas a " + ref.code + " nesta simulação?",
                              )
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
                  <h3>
                    {kind === "lots"
                      ? "Copiar lotes"
                      : kind === "packs"
                        ? "Copiar pacotes"
                        : "Copiar de outro projeto ou versão"}
                  </h3>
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
                  {copy &&
                    (kind ? (
                      <CopyList key={source} {...actions} available={allLocations} source={copy} kind={kind} />
                    ) : (
                      copyOptions(copy)
                    ))}
                  {!kind && (
                    <>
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
                            Serão copiados apenas os vínculos internos da seleção. Os novos serviços começam sem
                            valor, quantidade e avanço.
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
                  )}
                </>
              ) : tab === 5 ? (
                <>
                  <h3>Importar cronograma</h3>
                  <p>
                    Use o Excel do Prevision com ID, pacote, lote, início e término. Inclua predecessoras e
                    sucessoras para manter a sequência. O XML do MS Project usa a hierarquia pacote e lote.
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
                  {!budget.id && (
                    <p>
                      O salvamento de versões no Elos requer um orçamento base aprovado.{" "}
                      <button onClick={exportXlsx}>Exportar Excel</button>
                    </p>
                  )}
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
                              commit(
                                allocate(plan, data.items, index === 1),
                                "Rateio atualizado. Confira o saldo.",
                              );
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
                    disabled={!budget.id || !revision.trim() || busy || sum(plan) > total + 0.001}
                    onClick={write}
                  >
                    Salvar rascunho
                  </button>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
      {!activeTab && (notice || error || busy) && (
        <div role={error ? "alert" : "status"} className={"pt-feedback " + (error ? "pt-error" : "")}>
          {busy ? "Processando…" : error || notice}
        </div>
      )}
      <footer>
        <span>{summary(plan)}</span>
        <small>
          {budget.id
            ? "Simulação · " + money(sum(plan))
            : "Prévia sem orçamento · exporte em Excel para guardar"}
        </small>
        <button disabled={busy || !!row || !!draft} onClick={() => navigate(-1)}>
          Linha de balanço
        </button>
        {!activeTab && (
          <button className="primary" onClick={() => openMenu(2)}>
            + Criar atividade
          </button>
        )}
      </footer>
    </>
  );
}
