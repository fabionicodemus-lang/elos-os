"use client";
import { useState } from "react";
import { NumberBox, br } from "./planning-editors";
import {
  type Plan,
  type Lot,
  type Package,
  type Calendar,
  clean,
  series,
  step,
  launch,
  addLots,
  emptyPackage,
  clipboardRows,
  workdaysBetween,
  next,
  valid,
  setDuration,
  lotOrder,
  copyTemplates,
  cascade,
} from "./planning";

type Action = {
  plan: Plan;
  commit: (next: Plan, text: string, tab?: number) => void;
  attempt: (fn: () => void) => void;
};
type Switch = { show: (tab: number) => void; copy: () => void };
function Order<T>({ items, on }: { items: T[]; on: (items: T[]) => void }) {
  const [index, choose] = useState(1),
    [to, dest] = useState(1);
  return (
    <div className="pt-line">
      <NumberBox label="Da posição" value={index} min={1} max={items.length} on={choose} />
      <NumberBox label="Para a posição" value={to} min={1} max={items.length} on={dest} />
      <button
        disabled={![index, to].every((n) => Number.isInteger(n) && n > 0 && n <= items.length) || to === index}
        onClick={() => {
          const out = items.slice();
          out.splice(to - 1, 0, ...out.splice(index - 1, 1));
          on(out);
          choose(to);
        }}
      >
        Mover
      </button>
    </div>
  );
}
function useSelection() {
  const [ids, set] = useState(new Set<string>());
  const pick = (name: string) => (
    <input
      type="checkbox"
      aria-label={"Selecionar " + name}
      checked={ids.has(name)}
      onChange={() => {
        const n = new Set(ids);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        set(n);
      }}
    />
  );
  const tools = (names: string[]) => (
    <div className="pt-line">
      <button onClick={() => set(new Set(names))}>Selecionar todos</button>
      <button onClick={() => set(new Set())}>Limpar</button>
      <small>{ids.size} selecionados</small>
    </div>
  );
  return { ids, set, pick, tools };
}
export function Packages({
  plan,
  commit,
  attempt,
  copy,
  edit,
  counts,
  launchNow,
}: Action &
  Switch & {
    edit: (p: Package, original?: string, pos?: number) => void;
    counts: Map<string, number>;
    launchNow: (p: Package) => void;
  }) {
  const [mode, set] = useState(""),
    [q, find] = useState("");
  const check = useSelection();
  const available = plan.packs.filter((p) =>
    clean(p.name + " " + p.steps.map((s) => s.name).join(" ")).includes(clean(q)),
  );
  const [list, paste] = useState("");
  return (
    <>
      <div className="pg-actions">
        <input
          type="search"
          placeholder="Buscar"
          aria-label="Buscar pacotes"
          value={q}
          onChange={(e) => find(e.target.value)}
        />
        <button
          className="primary pg-plus"
          aria-label="Criar pacote"
          title="Criar pacote"
          onClick={() => edit(emptyPackage())}
        >
          +
        </button>
        <details>
          <summary aria-label="Opções dos pacotes">⋮</summary>
          <div>
            <button onClick={copy}>Copiar lista de outro projeto</button>
            {["Ordenar pacotes de trabalho", "Excluir em massa", "Colar lista do Excel"].map((m) => (
              <button
                key={m}
                onClick={(e) => {
                  e.currentTarget.closest("details")!.open = false;
                  set(m);
                  find("");
                  check.set(new Set());
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </details>
      </div>
      {mode && (
        <div className="pt-box">
          <div className="pt-line">
            <h3>{mode}</h3>
            <button onClick={() => set("")}>Concluir</button>
          </div>
          {mode === "Ordenar pacotes de trabalho" ? (
            <Order
              items={plan.packs}
              on={(packs) => attempt(() => commit({ ...plan, packs }, "Ordem atualizada."))}
            />
          ) : mode === "Excluir em massa" ? (
            <>
              <small>Somente pacotes sem atividades podem ser removidos.</small>
              {check.tools(available.filter((p) => !counts.has(p.name)).map((p) => p.name))}
              <button
                disabled={!check.ids.size}
                onClick={() =>
                  attempt(() => {
                    if (confirm("Remover os pacotes selecionados da simulação?")) {
                      commit(
                        {
                          ...plan,
                          packs: plan.packs.filter((p) => !check.ids.has(p.name) || counts.has(p.name)),
                        },
                        "Pacotes retirados.",
                      );
                      set("");
                    }
                  })
                }
              >
                Excluir selecionados
              </button>
            </>
          ) : (
            <>
              <label>
                Pacote e serviço em duas colunas
                <textarea
                  value={list}
                  placeholder={"Estrutura\tFôrmas\nEstrutura\tArmação"}
                  onChange={(e) => paste(e.target.value)}
                />
              </label>
              <button
                onClick={() =>
                  attempt(() => {
                    const batches = new Map<string, Package>();
                    for (const line of list.split(/\r?\n/)) {
                      const [name, s] = line.split("\t").map((t) => t.trim());
                      if (!name) continue;
                      const p = batches.get(name) ?? emptyPackage(name);
                      if (s) p.steps.push(step(s));
                      batches.set(name, p);
                    }
                    if (!batches.size) throw Error("Cole ao menos um pacote.");
                    commit(
                      { ...plan, packs: plan.packs.concat([...batches.values()]) },
                      batches.size + " pacotes incluídos.",
                    );
                    set("");
                    paste("");
                  })
                }
              >
                Incluir pacotes
              </button>
            </>
          )}
        </div>
      )}
      {available.map((p) => {
        const i = plan.packs.indexOf(p),
          n = counts.get(p.name) ?? 0;
        return (
          <div key={p.name} className="pg-line">
            {mode === "Excluir em massa" && !n && check.pick(p.name)}
            <i style={{ backgroundColor: p.color }} />
            <span>{i + 1}</span>
            <button className="pg-desc" title="Editar pacote" onClick={() => edit(p, p.name, i + 1)}>
              <strong>{p.name}</strong>
              <small>{n === 1 ? "1 atividade cadastrada" : n + " atividades cadastradas"}</small>
              {p.steps.length > 1 && (
                <small>
                  {p.steps
                    .slice(0, 3)
                    .map((s) => s.name)
                    .join(p.auto ? " → " : " / ")}
                  {p.steps.length > 3 ? " …" : ""}
                </small>
              )}
            </button>
            <button aria-label={"Lançar " + p.name} onClick={() => launchNow(p)}>
              Lançar
            </button>
            <button
              title="Duplicar"
              aria-label={"Duplicar " + p.name}
              onClick={() => edit({ ...p, name: p.name + " (cópia)" })}
            >
              ⧉
            </button>
          </div>
        );
      })}
      {!available.length && (
        <p>
          {q ? "Nenhum resultado." : "Use + para criar um pacote ou ⋮ para copiar a lista de outro projeto."}
        </p>
      )}
    </>
  );
}
export function Lots({ plan, commit, attempt, copy, available }: Action & Switch & { available: Lot[] }) {
  const [mode, setMode] = useState(""),
    [q, find] = useState(""),
    [prefix, set] = useState(""),
    [group, groupBy] = useState(""),
    [count, amount] = useState(1),
    [first, number] = useState(1),
    [area, size] = useState(0),
    [bulk, enter] = useState("");
  const check = useSelection();
  const lots = plan.lots.filter((l) => clean(l.name + " " + l.code + " " + l.group).includes(clean(q)));
  const used = new Set(plan.rows.map((r) => r.lot));
  const groups = [...new Set(lots.map((l) => l.group))].sort((a, b) => (!a ? 1 : !b ? -1 : 0));
  const create = mode.startsWith("Criar") || mode.startsWith("Colar");
  const multi = mode === "Criar múltiplos lotes" || mode === "Criar com assistente";
  const clear = () => {
    setMode("");
    set("");
    amount(1);
    number(1);
    size(0);
    groupBy("");
    enter("");
    check.set(new Set());
    find("");
  };
  function add() {
    const name = prefix.trim(),
      g = group.trim();
    const batch = multi
      ? series(name, count, first, g, area || undefined).reverse()
      : (mode === "Criar manualmente" ? [name] : clipboardRows(bulk)).map((name) => ({
          name,
          id: "",
          code: "",
          group: g,
          area: area || undefined,
        }));
    commit(
      addLots(plan, available, batch),
      batch.length === 1 ? "Lote incluído na simulação." : batch.length + " lotes incluídos na simulação.",
    );
    clear();
  }
  const menu = (items: string[]) =>
    items.map((m) => (
      <button
        key={m}
        onClick={(e) => {
          e.currentTarget.closest("details")!.open = false;
          clear();
          if (m.startsWith("Copiar")) copy();
          else setMode(m);
        }}
      >
        {m}
      </button>
    ));
  return (
    <>
      {!mode && (
        <div className="pg-actions">
          <input
            type="search"
            placeholder="Buscar"
            aria-label="Buscar lotes"
            value={q}
            onChange={(e) => find(e.target.value)}
          />
          <details>
            <summary className="pg-plus" aria-label="Adicionar lotes">
              +
            </summary>
            <div>
              {menu([
                "Criar com assistente",
                "Criar manualmente",
                "Copiar lista de outro projeto",
                "Criar múltiplos lotes",
                "Colar lista do Excel",
              ])}
            </div>
          </details>
          <details>
            <summary aria-label="Opções dos lotes">⋮</summary>
            <div>
              {menu([
                "Reordenar lotes",
                "Lotes simultâneos",
                "Configurar grupos de replicação",
                "Excluir em massa",
              ])}
            </div>
          </details>
        </div>
      )}
      {mode && (
        <div className="pt-line">
          <h3>{mode}</h3>
          <button onClick={clear}>Voltar</button>
        </div>
      )}
      {create && (
        <>
          {mode === "Criar com assistente" && (
            <>
              <p>Escolha o tipo e confira o intervalo de nomes antes de salvar.</p>
              <div className="pt-line">
                {["Tipo", "Garagem", "Torre", "Apartamento"].map((k) => (
                  <button
                    key={k}
                    onClick={() => {
                      set(k);
                      groupBy(k.toUpperCase());
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </>
          )}
          {mode.startsWith("Colar") ? (
            <label>
              Um lote por linha
              <textarea value={bulk} onChange={(e) => enter(e.target.value)} />
            </label>
          ) : (
            <label>
              {multi ? "Prefixo (nome)" : "Nome"}
              <input autoFocus value={prefix} onChange={(e) => set(e.target.value)} />
            </label>
          )}
          {multi && (
            <div className="pt-fields">
              <NumberBox label="Quantidade" min={1} max={2500} value={count} on={amount} />
              <NumberBox label="Primeiro número" value={first} on={number} />
            </div>
          )}
          <NumberBox label="Área (m²)" value={area} decimal max={1e9} on={size} />
        </>
      )}
      {(create || mode === "Configurar grupos de replicação") && (
        <label>
          Grupo de replicação
          <input
            list="pg-groups"
            value={group}
            placeholder="Não agrupados"
            onChange={(e) => groupBy(e.target.value)}
          />
          <datalist id="pg-groups">
            {groups.filter(Boolean).map((g) => (
              <option key={g}>{g}</option>
            ))}
          </datalist>
        </label>
      )}
      {create && (
        <>
          {multi && prefix && count > 0 && (
            <p>
              {prefix} {first} até {prefix} {first + count - 1}
            </p>
          )}
          <button className="primary" onClick={() => attempt(add)}>
            Salvar
          </button>
        </>
      )}
      {mode === "Reordenar lotes" && (
        <Order items={plan.lots} on={(lots) => attempt(() => commit({ ...plan, lots }, "Ordem atualizada."))} />
      )}
      {mode === "Lotes simultâneos" && (
        <p>Selecione os lotes para iniciar no mesmo dia. Você pode alterar o ritmo ao lançar.</p>
      )}
      {!create && (
        <>
          {mode && mode !== "Reordenar lotes" && (
            <>
              {check.tools(
                lots.filter((l) => mode !== "Excluir em massa" || !used.has(l.name)).map((l) => l.name),
              )}
              <button
                className="primary"
                disabled={!check.ids.size}
                onClick={() =>
                  attempt(() => {
                    if (
                      mode === "Excluir em massa" &&
                      !confirm("Retirar somente os lotes vazios da simulação?")
                    )
                      return;
                    const next =
                      mode === "Excluir em massa"
                        ? plan.lots.filter((l) => used.has(l.name) || !check.ids.has(l.name))
                        : plan.lots.map((l) =>
                            check.ids.has(l.name)
                              ? { ...l, group: mode === "Lotes simultâneos" ? "Simultâneos" : group.trim() }
                              : l,
                          );
                    commit({ ...plan, lots: next }, "Lista de lotes atualizada.");
                    clear();
                  })
                }
              >
                {mode === "Excluir em massa" ? "Excluir selecionados" : "Salvar"}
              </button>
            </>
          )}
          {mode === "Reordenar lotes"
            ? lots.map((l, i) => (
                <p key={l.name}>
                  {i + 1} · {l.name}
                </p>
              ))
            : groups.map((g) => (
                <details className="pg-group" key={g} open={!!mode || !!q || groups.length === 1}>
                  <summary>
                    {g || "Não agrupados"} · {lots.filter((l) => l.group === g).length}
                  </summary>
                  {lots
                    .filter((l) => l.group === g)
                    .map((l) => (
                      <label className="pt-check" key={l.name}>
                        {mode && !(mode === "Excluir em massa" && used.has(l.name)) && check.pick(l.name)}
                        {l.name} {l.area ? "· " + l.area + " m²" : ""}
                      </label>
                    ))}
                </details>
              ))}
          {!lots.length && <p>Use + para adicionar lotes.</p>}
        </>
      )}
    </>
  );
}
export function CopyList({
  plan,
  source,
  available,
  kind,
  commit,
  attempt,
}: Action & { source: Plan; available: Lot[]; kind: "lots" | "packs" }) {
  const check = useSelection(),
    [q, find] = useState("");
  const items = kind === "lots" ? source.lots : source.packs;
  const exists = new Set((kind === "lots" ? plan.lots : plan.packs).map((p) => clean(p.name)));
  const choices = items.filter((p) => !exists.has(clean(p.name)) && clean(p.name).includes(clean(q)));
  return (
    <>
      <p>
        Selecione os {kind === "lots" ? "lotes" : "pacotes"} a copiar. Cadastros existentes serão preservados.
      </p>
      <input type="search" placeholder="Buscar" value={q} onChange={(e) => find(e.target.value)} />
      {check.tools(choices.map((p) => p.name))}
      {choices.map((p) => (
        <label className="pt-check" key={p.name}>
          {check.pick(p.name)}
          {p.name}
        </label>
      ))}
      {!choices.length && <p>Nenhum item novo encontrado.</p>}
      <button
        disabled={!check.ids.size}
        className="primary"
        onClick={() =>
          attempt(() => {
            const result =
              kind === "lots"
                ? addLots(
                    plan,
                    available,
                    source.lots.filter((l) => check.ids.has(l.name)),
                  )
                : copyTemplates(plan, source, check.ids);
            commit(result, "Lista copiada na simulação.", kind === "lots" ? 1 : 0);
          })
        }
      >
        Copiar
      </button>
    </>
  );
}

export function ActivityForm({
  plan,
  attempt,
  commit,
  cal,
  initial,
  dates,
  chosen,
  createLot,
  createPack,
  onLaunch,
}: Action & {
  cal: Calendar;
  initial: Package | undefined;
  dates: string;
  chosen: string[];
  createLot: () => void;
  createPack: () => void;
  onLaunch: (date: string, lot: string, pack: string) => void;
}) {
  const [value, change] = useState(initial),
    [date, at] = useState(dates),
    [filter, search] = useState(""),
    [picks, select] = useState(chosen);
  const [pace, days] = useState(0),
    [linked, chain] = useState(false),
    [reverse, invert] = useState(false);
  const [person, assign] = useState(""),
    [resource, allocate] = useState("");
  const groups = [...new Set(plan.lots.map((l) => l.group).filter(Boolean))];
  const selected = lotOrder(plan.lots, picks, reverse);
  const candidates = plan.packs.filter(
    (p) => !filter || clean(p.name).includes(clean(filter)) || p.name === value?.name,
  );
  const steps = value?.steps.length ? value.steps : value ? [step(value.name)] : [];
  const allValid = steps.every((s) => Number.isInteger(s.days) && s.days > 0 && s.days <= 3650);
  const manual = value && !value.auto && steps.length > 1;
  const total = allValid ? steps.reduce((sum, s) => sum + s.days, 0) : 0;
  const start = valid(date) ? next(date, 0, cal) : "";
  const end = start && total && total <= 3650 && !manual ? next(start, total - 1, cal) : "";
  function applyDuration(n: number) {
    if (value) attempt(() => change(setDuration(value, n)));
  }
  function save() {
    if (!value || !selected.length || !start || !allValid)
      throw Error("Confira o pacote, os lotes e as datas.");
    if (
      plan.rows.some((r) => r.pack === value.name && picks.includes(r.lot)) &&
      !confirm("Já há atividades deste pacote em pelo menos um lote. Lançar novamente sem duplicar custos?")
    )
      return;
    const pack = {
      ...value,
      steps: steps.map((s) => ({
        ...s,
        owner: person.trim() || s.owner,
        resource: resource.trim() || s.resource,
      })),
    };
    const out = launch(plan, pack, selected, start, pace, cal, linked);
    commit(out, "Lançamento incluído na simulação.", -1);
    onLaunch(start, selected[0], pack.name);
  }
  return (
    <>
      {!plan.packs.length ? (
        <button className="primary" onClick={createPack}>
          + Criar pacote
        </button>
      ) : (
        <>
          {plan.packs.length > 15 && (
            <input
              aria-label="Filtrar pacotes"
              type="search"
              placeholder="Buscar pacote"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <label>
            Pacote de trabalho
            <select
              value={value?.name ?? ""}
              onChange={(e) => change(plan.packs.find((p) => p.name === e.target.value))}
            >
              <option value="">Selecione</option>
              {candidates.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          </label>
          <button onClick={createPack}>+ Criar pacote</button>
        </>
      )}
      <div className="pt-line">
        <h3>Lotes · {selected.length === 1 ? selected[0] : selected.length}</h3>
        <button onClick={() => select(plan.lots.map((l) => l.name))}>Todos</button>
        <button onClick={() => select([])}>Limpar</button>
        {groups.map((g) => (
          <button
            key={g}
            onClick={() => {
              select(plan.lots.filter((l) => l.group === g).map((l) => l.name));
              if (g === "Simultâneos") {
                days(0);
                chain(false);
              }
            }}
          >
            {g}
          </button>
        ))}
      </div>
      <div className="pt-lots">
        {plan.lots.map((l) => (
          <label key={l.name} className="pt-check">
            <input
              type="checkbox"
              checked={picks.includes(l.name)}
              onChange={(e) =>
                select(e.target.checked ? [...picks, l.name] : picks.filter((n) => n !== l.name))
              }
            />
            {l.name}
          </label>
        ))}
      </div>
      <button onClick={createLot}>+ Lotes</button>
      {selected.length > 1 && (
        <>
          <label className="pt-check">
            <input type="checkbox" checked={reverse} onChange={(e) => invert(e.target.checked)} />
            Replicar começando pelo topo
          </label>
          <p>
            {selected[0]} → {selected.at(-1)}
          </p>
          <label className="pt-check">
            <input
              type="checkbox"
              checked={pace === 0 && !linked}
              onChange={(e) => {
                days(e.target.checked ? 0 : 1);
                chain(false);
              }}
            />
            Lotes simultâneos
          </label>
          <NumberBox label="Ritmo em dias úteis por lote" value={pace} on={days} />
          <label className="pt-check">
            <input type="checkbox" checked={linked} onChange={(e) => chain(e.target.checked)} />
            Vincular ao fim do lote anterior
          </label>
        </>
      )}
      <div className="pt-fields">
        <label>
          Início
          <input type="date" value={date} onChange={(e) => at(e.target.value)} />
        </label>
        {value && !manual && (
          <>
            <label>
              Término
              <input
                type="date"
                min={start}
                value={end}
                onChange={(e) => {
                  if (start && valid(e.target.value) && e.target.value >= start)
                    applyDuration(workdaysBetween(start, e.target.value, cal));
                }}
              />
            </label>
            <label>
              Duração em dias úteis
              <input
                key={value.name + total}
                type="number"
                min={steps.length}
                max={3650}
                defaultValue={total}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  if (e.target.valueAsNumber !== total) applyDuration(e.target.valueAsNumber);
                  e.target.value = String(total);
                }}
              />
            </label>
          </>
        )}
      </div>
      {start && date !== start && <p>O calendário desloca o início para {br(start)}.</p>}
      {value && steps.length > 1 && (
        <>
          <h3>Serviços</h3>
          {steps.map((s, i) => (
            <div key={i} className="pg-days">
              <span>{s.name}</span>
              <NumberBox
                label="Dias úteis"
                min={1}
                value={s.days}
                on={(n) => change({ ...value, steps: steps.map((t, j) => (i === j ? { ...t, days: n } : t)) })}
              />
            </div>
          ))}
        </>
      )}
      <details>
        <summary>Responsável e recurso</summary>
        <label>
          Responsável
          <input value={person} onChange={(e) => assign(e.target.value)} />
        </label>
        <label>
          Recurso
          <input value={resource} onChange={(e) => allocate(e.target.value)} />
        </label>
      </details>
      <div className="pg-sticky">
        <button
          className="primary"
          disabled={!selected.length || !value || !start || !allValid}
          onClick={() => attempt(save)}
        >
          Lançar
        </button>
      </div>
    </>
  );
}
export function BulkEdit({
  plan,
  commit,
  attempt,
  selected,
  select,
  cal,
  field,
}: Action & { selected: Set<string>; select: (s: Set<string>) => void; cal: Calendar; field: string }) {
  const [q, search] = useState(""),
    [unit, measure] = useState(""),
    [owner, assign] = useState(""),
    [resource, allocate] = useState(""),
    [days, duration] = useState(""),
    [mark, flag] = useState(""),
    [auto, link] = useState(false);
  const [lot, place] = useState(""),
    [pack, pick] = useState("");
  const choices = plan.rows.filter(
    (r) =>
      (!pack || pack === r.pack) &&
      (!lot || lot === r.lot) &&
      clean([r.lot, r.pack, r.name].join(" ")).includes(clean(q)),
  );
  const choicesSet = new Set(choices.map((r) => r.key));
  const active = plan.rows.filter((r) => selected.has(r.key));
  function save() {
    if (!active.length) throw Error("Selecione as atividades.");
    if (!unit.trim() && !owner.trim() && !resource.trim() && !days && !mark)
      throw Error("Preencha ao menos um campo.");
    if (days && (!Number.isInteger(+days) || +days < 1 || +days > 3650)) throw Error("Duração inválida.");
    const result = {
      ...plan,
      rows: plan.rows.map((r) =>
        !selected.has(r.key)
          ? r
          : {
              ...r,
              unit: unit.trim() || r.unit,
              resource: resource.trim() || r.resource,
              owner: owner.trim() || r.owner,
              days: days ? +days : r.days,
              end: days ? next(r.start, +days - 1, cal) : r.end,
              milestone: mark ? mark === "yes" : r.milestone,
            },
      ),
    };
    if (
      active.some((r) => !choicesSet.has(r.key)) &&
      !confirm(
        "A seleção inclui atividades fora do filtro. Aplicar a todas as " + active.length + " selecionadas?",
      )
    )
      return;
    commit(auto ? cascade(result, cal) : result, "Alterações aplicadas à seleção.", -1);
    select(new Set());
  }
  return (
    <>
      <h3>{field || "Seleção múltipla"}</h3>
      <label>
        Pacote de trabalho
        <select value={pack} onChange={(e) => pick(e.target.value)}>
          <option value="">Todos</option>
          {plan.packs.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </label>
      <label>
        Lote
        <select value={lot} onChange={(e) => place(e.target.value)}>
          <option value="">Todos</option>
          {plan.lots.map((l) => (
            <option key={l.name}>{l.name}</option>
          ))}
        </select>
      </label>
      <input
        type="search"
        aria-label="Filtrar seleção"
        placeholder="Buscar"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      <div className="pt-line">
        <button onClick={() => select(choicesSet)}>Selecionar resultados ({choices.length})</button>
        <button onClick={() => select(new Set())}>Limpar</button>
      </div>
      <div className="pt-lots">
        {choices.slice(0, 200).map((r) => (
          <label className="pt-check" key={r.key}>
            <input
              type="checkbox"
              checked={selected.has(r.key)}
              onChange={(e) => {
                const s = new Set(selected);
                if (e.target.checked) s.add(r.key);
                else s.delete(r.key);
                select(s);
              }}
            />
            {r.lot} · {r.name}
          </label>
        ))}
        {choices.length > 200 && <small>Refine a busca para mostrar outras atividades.</small>}
      </div>
      <strong>{active.length} atividades selecionadas</strong>
      <p>Campos em branco preservam os dados atuais.</p>
      <div className="pt-fields">
        <label>
          Unidade de medida
          <input value={unit} onChange={(e) => measure(e.target.value)} />
        </label>
        <label>
          Responsável
          <input value={owner} onChange={(e) => assign(e.target.value)} />
        </label>
        <label>
          Recurso
          <input value={resource} onChange={(e) => allocate(e.target.value)} />
        </label>
        <label>
          Duração em dias úteis
          <input type="number" min={1} value={days} onChange={(e) => duration(e.target.value)} />
        </label>
        <label>
          Data marco
          <select value={mark} onChange={(e) => flag(e.target.value)}>
            <option value="">Manter</option>
            <option value="yes">Marcar término</option>
            <option value="no">Desmarcar</option>
          </select>
        </label>
      </div>
      <label className="pt-check">
        <input type="checkbox" checked={auto} onChange={(e) => link(e.target.checked)} />
        Reprogramar sucessoras
      </label>
      <button className="primary" disabled={!active.length} onClick={() => attempt(save)}>
        Salvar
      </button>
    </>
  );
}
