"use client";
import { useState } from "react";
import {
  next,
  valid,
  step,
  clipboardRows,
  sequential,
  clean,
  workdaysBetween,
  type Edge,
  type Package,
  type Step,
  type Row,
  type Plan,
  type Calendar,
  type Relation,
} from "./planning";
import type { ScheduleServiceOption as Service } from "./schedule-dialogs";

export const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const br = (d: string) => d.split("-").reverse().join("/");
export function NumberBox({
  label,
  value,
  on,
  min = 0,
  max = 3650,
  decimal = false,
}: {
  label: string;
  value: number;
  on: (n: number) => void;
  min?: number;
  max?: number;
  decimal?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={decimal ? "any" : 1}
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => on(e.target.valueAsNumber)}
      />
    </label>
  );
}
type Option = { key: string; name: string };
function Lookup({
  options,
  value,
  on,
  label,
  empty,
}: {
  options: Option[];
  value: string;
  on: (id: string) => void;
  label: string;
  empty?: string;
}) {
  const [q, search] = useState("");
  const filtered = options.filter((x) => x.key === value || clean(x.name + " " + x.key).includes(clean(q)));
  const list = filtered.slice(0, 150);
  const selected = filtered.find((x) => x.key === value);
  if (selected && !list.includes(selected)) list.unshift(selected);
  return (
    <div className="pt-find">
      {options.length > 35 && (
        <input
          type="search"
          aria-label={"Filtrar " + label}
          placeholder="Filtrar por código ou nome"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <label>
        {label}
        <select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>
          <option value="">{empty ?? "Selecione"}</option>
          {list.map((o) => (
            <option key={o.key} value={o.key}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {filtered.length > 150 && <small>Exibindo os primeiros 150. Refine a busca.</small>}
    </div>
  );
}
function Dependencies({
  links,
  options,
  on,
  successor,
}: {
  links: Edge[];
  options: Option[];
  on: (links: Edge[]) => void;
  successor?: string;
}) {
  const [item, set] = useState<Edge>({ from: "", to: successor ?? "", type: "FS", lag: 0 });
  const names = new Map(options.map((o) => [o.key, o.name]));
  const types = { FS: "Fim → início", SS: "Início → início", FF: "Fim → fim", SF: "Início → fim" };
  return (
    <div className="pt-box">
      <h3>{successor ? "Predecessoras" : "Dependências entre serviços"}</h3>
      {links.map((e, i) => (
        <div key={i} className="pt-line">
          <span>
            {names.get(e.from)} · {types[e.type]} {successor ? "" : " · " + names.get(e.to)} · {e.lag} d
          </span>
          <button
            onClick={() => {
              set(e);
              on(links.filter((x) => x !== e));
            }}
          >
            Editar
          </button>
          <button onClick={() => on(links.filter((x) => x !== e))}>Remover</button>
        </div>
      ))}
      <div className="pt-fields">
        <Lookup
          options={options.filter((o) => o.key !== successor)}
          label="Predecessora"
          value={item.from}
          on={(from) => set({ ...item, from })}
        />
        {!successor && (
          <Lookup options={options} label="Sucessora" value={item.to} on={(to) => set({ ...item, to })} />
        )}
        <label>
          Vínculo
          <select value={item.type} onChange={(e) => set({ ...item, type: e.target.value as Relation })}>
            {Object.entries(types).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <NumberBox
          label="Defasagem em dias úteis"
          value={item.lag}
          min={-3650}
          on={(lag) => set({ ...item, lag })}
        />
        <button
          disabled={
            !item.from ||
            !item.to ||
            item.from === item.to ||
            links.some((e) => e.from === item.from && e.to === item.to)
          }
          onClick={() => {
            on([...links, item]);
            set({ ...item, from: "", lag: 0 });
          }}
        >
          + Vincular
        </button>
      </div>
      <small>Fim → início com zero dias começa no próximo dia útil.</small>
    </div>
  );
}
function StepFields({
  s,
  on,
  services,
  create,
}: {
  s: Step;
  on: (patch: Partial<Step>) => void;
  services: Service[];
  create?: (x: Service) => void;
}) {
  const [code, setCode] = useState("");
  return (
    <>
      <div className="pt-fields">
        <label>
          Nome do serviço
          <input placeholder="Ex. Armação" value={s.name} onChange={(e) => on({ name: e.target.value })} />
        </label>
        <label>
          Unidade
          <input value={s.unit} onChange={(e) => on({ unit: e.target.value })} />
        </label>
        <NumberBox label="Duração em dias úteis" value={s.days} min={1} on={(days) => on({ days })} />
        <NumberBox label="Equipes" value={s.team} min={0.0001} decimal on={(team) => on({ team })} />
        <label>
          Responsável
          <input value={s.owner} onChange={(e) => on({ owner: e.target.value })} />
        </label>
        <label>
          Recurso
          <input value={s.resource} onChange={(e) => on({ resource: e.target.value })} />
        </label>
      </div>
      <Lookup
        label="Serviço do catálogo"
        empty="Somente no cronograma"
        options={services.map((r) => ({ key: r.id, name: r.code + " · " + r.description }))}
        value={s.service}
        on={(service) => {
          const ref = services.find((x) => x.id === service);
          on({ service, unit: ref?.unit || s.unit, name: s.name || ref?.description || "" });
        }}
      />
      {create && !s.service && (
        <details>
          <summary>Cadastrar também no catálogo da empresa</summary>
          <div className="pt-line">
            <label>
              Novo código
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            </label>
            <button
              disabled={
                !code.trim() ||
                !s.name.trim() ||
                !s.unit.trim() ||
                services.some((v) => clean(v.code) === clean(code))
              }
              onClick={() => {
                const id = crypto.randomUUID();
                create({ id, code: code.trim(), description: s.name.trim(), unit: s.unit });
                on({ service: id });
              }}
            >
              Incluir ao salvar
            </button>
          </div>
          <small>Informe nome, unidade e um código livre. O orçamento permanece inalterado.</small>
        </details>
      )}
    </>
  );
}
export function PackageForm({
  pack,
  position,
  services,
  create,
  apply,
  cancel,
}: {
  pack: Package;
  position: number;
  services: Service[];
  create?: (s: Service) => void;
  apply: (p: Package, pos: number, start: boolean) => void;
  cancel: () => void;
}) {
  const [p, set] = useState(pack),
    [pos, setPos] = useState(position);
  const [entry, type] = useState<string | null>(null);
  const [manual, linksMode] = useState(!pack.auto);
  function withServices() {
    const names = clipboardRows(entry ?? "");
    return { ...p, name: p.name.trim(), steps: p.steps.concat(names.map((n) => step(n))) };
  }
  function append() {
    if (!entry?.trim()) return;
    set(withServices());
    type("");
  }
  function move(i: number, to: number | null) {
    const order = p.steps.map((_, j) => j);
    order.splice(i, 1);
    if (to !== null) order.splice(to, 0, i);
    const links = p.links
      .map((e) => ({ ...e, from: String(order.indexOf(+e.from)), to: String(order.indexOf(+e.to)) }))
      .filter((e) => e.from !== "-1" && e.to !== "-1");
    set({ ...p, steps: order.map((j) => p.steps[j]), links });
  }
  return (
    <>
      <div className="pg-save">
        <button onClick={cancel}>Voltar</button>
        <button className="primary" disabled={!p.name.trim()} onClick={() => apply(withServices(), pos, false)}>
          Salvar
        </button>
      </div>
      <NumberBox label="Posição na lista" value={pos} min={1} max={12000} on={setPos} />
      <label>
        Nome
        <input
          autoFocus
          value={p.name}
          placeholder="Nome do pacote de trabalho"
          onChange={(e) => set({ ...p, name: e.target.value })}
        />
      </label>
      <div className="pt-line">
        <h3>Serviços</h3>
        <button disabled={entry !== null} onClick={() => type("")}>
          Adicionar
        </button>
      </div>
      <label className="pt-check">
        <input
          type="checkbox"
          role="switch"
          checked={p.auto}
          onChange={(e) => {
            const auto = e.target.checked;
            linksMode(!auto);
            set({ ...p, auto, links: auto ? p.links : sequential(p.steps.length) });
          }}
        />
        Dependências automáticas
      </label>
      {p.steps.map((s, i) => (
        <details key={i} className="pt-box">
          <summary>
            {i + 1} · {s.name || "Novo serviço"} · {s.days || 0} d
          </summary>
          <StepFields
            s={s}
            services={services}
            create={create}
            on={(patch) => set({ ...p, steps: p.steps.map((x, j) => (j === i ? { ...s, ...patch } : x)) })}
          />
          <div className="pt-line">
            <button disabled={!i} onClick={() => move(i, i - 1)}>
              ↑ Subir
            </button>
            <button disabled={i === p.steps.length - 1} onClick={() => move(i, i + 1)}>
              ↓ Descer
            </button>
            <button onClick={() => move(i, null)}>Remover serviço</button>
          </div>
        </details>
      ))}
      {entry !== null && (
        <div className="pt-box">
          <label>
            Escreva o nome do serviço
            <input
              autoFocus
              value={entry}
              placeholder="Nome do serviço"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  append();
                }
              }}
              onPaste={(e) => {
                const list = clipboardRows(e.clipboardData.getData("text"));
                if (list.length > 1) {
                  e.preventDefault();
                  set({ ...p, steps: p.steps.concat(list.map((n) => step(n))) });
                  type("");
                }
              }}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          <small>Enter adiciona o serviço. Para incluir vários, cole uma coluna do Excel.</small>
          <div className="pt-line">
            <button onClick={() => type(null)}>Sair</button>
            <button disabled={!entry.trim()} className="primary" onClick={append}>
              Adicionar
            </button>
          </div>
        </div>
      )}
      {!manual && (
        <>
          <div className="pt-line">
            <h3>Dependências entre serviços</h3>
            <button
              disabled={p.steps.length < 2}
              onClick={() => {
                linksMode(true);
                set({ ...p, auto: false, links: sequential(p.steps.length) });
              }}
            >
              Adicionar
            </button>
          </div>
          {p.steps.length < 2 ? (
            <p>Não há dependências entre serviços cadastrados.</p>
          ) : (
            <p>{p.steps.map((x) => x.name).join(" → ")}</p>
          )}
        </>
      )}
      {manual && p.steps.length > 1 && (
        <Dependencies
          links={p.links}
          options={p.steps.map((x, i) => ({ key: String(i), name: i + 1 + " · " + x.name }))}
          on={(links) => set({ ...p, links })}
        />
      )}
      <details>
        <summary>Checklist de conferência</summary>
        <label>
          Um item por linha
          <textarea value={p.checklist} onChange={(e) => set({ ...p, checklist: e.target.value })} />
        </label>
      </details>
      <label>
        Cor de identificação
        <input type="color" value={p.color} onChange={(e) => set({ ...p, color: e.target.value })} />
      </label>
      <div className="pg-palette">
        {[
          "#008780",
          "#3877b6",
          "#6847ac",
          "#963369",
          "#cb512d",
          "#eea735",
          "#8ab23a",
          "#487760",
          "#364e60",
        ].map((c) => (
          <button
            key={c}
            aria-label={"Cor " + c}
            style={{ background: c }}
            aria-pressed={p.color === c}
            onClick={() => set({ ...p, color: c })}
          />
        ))}
      </div>
      <p>
        Alterações nos serviços valem para os próximos lançamentos. Abra um serviço para ajustar duração, equipe
        ou catálogo.
      </p>
      <button disabled={!p.name.trim()} onClick={() => apply(withServices(), pos, true)}>
        Salvar e lançar
      </button>
    </>
  );
}
export function RowForm({
  row,
  dependenciesFirst,
  plan,
  services,
  cal,
  apply,
  cancel,
}: {
  row: Row;
  dependenciesFirst: boolean;
  plan: Plan;
  services: Service[];
  cal: Calendar;
  apply: (next: Plan, recalc: boolean) => void;
  cancel: () => void;
}) {
  const [r, set] = useState(row),
    [links, setLinks] = useState(plan.edges.filter((e) => e.to === row.key)),
    [auto, chain] = useState(false);
  const patch = (v: Partial<Row>) => {
    const m = { ...r, ...v };
    if (v.service !== undefined && v.service !== r.service) {
      m.cost = 0;
      m.qty = 0;
    }
    if ((v.start || v.days) && valid(m.start) && Number.isInteger(m.days) && m.days >= 1 && m.days <= 3650)
      m.end = next(m.start, m.days - 1, cal);
    if (v.end && valid(v.end) && valid(m.start) && v.end >= m.start)
      m.days = workdaysBetween(m.start, v.end, cal);
    set(m);
  };
  const options = plan.rows.map((x) => ({ key: x.key, name: x.lot + " · " + x.name + " · " + x.key }));
  const successors = new Set(plan.edges.filter((e) => e.from === row.key).map((e) => e.to));
  const checklist = plan.packs.find((p) => p.name === r.pack)?.checklist;
  const dependencies = (
    <>
      <Dependencies options={options} successor={r.key} links={links} on={setLinks} />
      <details>
        <summary>Sucessoras · {successors.size}</summary>
        {options
          .filter((o) => successors.has(o.key))
          .map((x) => (
            <p key={x.key}>{x.name}</p>
          ))}
      </details>
      <label className="pt-check">
        <input type="checkbox" checked={auto} onChange={(e) => chain(e.target.checked)} />
        Reprogramar a rede respeitando as dependências
      </label>
    </>
  );
  return (
    <>
      <div className="pt-line">
        <h3>
          {r.pack} · {r.key}
        </h3>
        <span>{r.progress != null ? "Avanço de origem " + r.progress + "%" : ""}</span>
      </div>
      {dependenciesFirst && dependencies}
      <div className="pt-fields">
        <label>
          Lote
          <select value={r.lot} onChange={(e) => patch({ lot: e.target.value })}>
            <option value="">Geral da obra</option>
            {plan.lots.map((l) => (
              <option key={l.name}>{l.name}</option>
            ))}
          </select>
        </label>
        <label>
          Início
          <input type="date" value={r.start} onChange={(e) => patch({ start: e.target.value })} />
        </label>
        <label>
          Fim
          <input type="date" value={r.end} onChange={(e) => patch({ end: e.target.value })} />
        </label>
      </div>
      <StepFields s={r} services={services} on={patch} />
      <div className="pt-fields">
        <NumberBox label="Quantidade" value={r.qty} decimal max={1e10} on={(qty) => patch({ qty })} />
        <NumberBox
          label="Custo planejado (R$)"
          value={r.cost}
          decimal
          max={1e11}
          on={(cost) => patch({ cost })}
        />
        <label>
          Restrição pendente
          <input value={r.risk} onChange={(e) => patch({ risk: e.target.value })} />
        </label>
      </div>
      <label className="pt-check">
        <input type="checkbox" checked={r.milestone} onChange={(e) => patch({ milestone: e.target.checked })} />
        Destacar término como marco
      </label>
      {checklist && <p style={{ whiteSpace: "pre-line" }}>{checklist}</p>}
      <label>
        Observações
        <textarea value={r.notes} onChange={(e) => patch({ notes: e.target.value })} />
      </label>
      {!dependenciesFirst && dependencies}
      <div className="pt-line">
        <button onClick={cancel}>Voltar</button>
        <button
          className="primary"
          onClick={() =>
            apply(
              {
                ...plan,
                rows: plan.rows.map((x) => (x.key === r.key ? r : x)),
                edges: plan.edges.filter((e) => e.to !== r.key).concat(links),
              },
              auto,
            )
          }
        >
          Salvar
        </button>
      </div>
    </>
  );
}
