import { packageVisual } from "./schedule-groups.mjs";
import type { ScheduleWorkbenchActivity, ScheduleWorkbenchDependency } from "./schedule-workbench";
import type { ScheduleLocationOption, ScheduleServiceOption } from "./schedule-dialogs";
import { finishFromStart, workdayCount, type CalendarException } from "./schedule-cascade.mjs";

export type Relation = "FS" | "SS" | "FF" | "SF";
export type Edge = { from: string; to: string; type: Relation; lag: number };
export type Step = {
  name: string;
  days: number;
  unit: string;
  service: string;
  team: number;
  owner: string;
  resource: string;
};
export type Package = {
  name: string;
  color: string;
  steps: Step[];
  auto: boolean;
  links: Edge[];
  checklist: string;
};
export type Lot = { name: string; id: string; code: string; group: string; area?: number };
export type Row = Step & {
  key: string;
  pack: string;
  lot: string;
  start: string;
  end: string;
  cost: number;
  qty: number;
  prod: number;
  notes: string;
  risk: string;
  milestone: boolean;
  progress?: number;
  external?: string;
  critical?: boolean;
  baseStart?: string;
  baseEnd?: string;
};
export type Plan = { lots: Lot[]; packs: Package[]; rows: Row[]; edges: Edge[] };
export type Calendar = { sat: boolean; exceptions: CalendarException[] };
export type Layout = {
  packs: Package[];
  lots: Lot[];
  details: Record<
    string,
    Pick<
      Row,
      "pack" | "owner" | "resource" | "risk" | "milestone" | "external" | "critical" | "baseStart" | "baseEnd"
    >
  >;
};
export type BudgetLine = {
  service_id: string | null;
  quantity: number;
  total_direct_cost: number;
  code: string;
  description: string;
};
export const clean = (s: string) =>
  s
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
export function valid(s: string) {
  return (
    /^(19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export function integer(n: number, min = 1, max = 3650) {
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error("Informe dias inteiros de " + min + " a " + max + ".");
  return n;
}
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export function next(s: string, n: number, c: Calendar) {
  if (!valid(s)) throw Error("Verifique a data de início.");
  const d = finishFromStart(s + "T12:00:00Z", integer(n, 0, 36500) + 1, c.sat, c.exceptions);
  return iso(d);
}
export const step = (name = ""): Step => ({
  name,
  days: 1,
  service: "",
  unit: "un",
  team: 1,
  owner: "",
  resource: "",
});
export const emptyPackage = (name = ""): Package => ({
  name,
  color: packageVisual(name).color,
  steps: [],
  auto: true,
  links: [],
  checklist: "",
});
export const blank = (): Plan => ({ lots: [], packs: [], rows: [], edges: [] });
export const sequential = (n: number): Edge[] =>
  Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({
    from: String(i),
    to: String(i + 1),
    type: "FS",
    lag: 0,
  }));
export function topology(keys: string[], edges: Edge[]) {
  if (keys.length > 12000 || edges.length > 60000)
    throw Error("Limite por versão de 12 mil serviços ou 60 mil vínculos.");
  const indegree = new Map(keys.map((k) => [k, 0])),
    successors = new Map(keys.map((k) => [k, new Set<string>()]));
  if (keys.length !== indegree.size || keys.some((k) => !k.trim()))
    throw Error("Há identificadores vazios ou repetidos.");
  for (const e of edges) {
    const list = successors.get(e.from);
    if (!list || !indegree.has(e.to))
      throw Error("Vínculo sem atividade correspondente em " + e.from + " → " + e.to + ".");
    if (list.has(e.to)) throw Error("Vínculo repetido entre " + e.from + " e " + e.to + ".");
    if (!["FS", "SS", "FF", "SF"].includes(e.type)) throw Error("Tipo de dependência inválido.");
    integer(e.lag, -3650, 3650);
    list.add(e.to);
    indegree.set(e.to, indegree.get(e.to)! + 1);
  }
  const order = keys.filter((k) => !indegree.get(k));
  for (let i = 0; i < order.length; i++)
    for (const k of successors.get(order[i])!) {
      const n = indegree.get(k)! - 1;
      indegree.set(k, n);
      if (!n) order.push(k);
    }
  if (order.length !== keys.length)
    throw Error("Dependência circular. Revise os vínculos de " + keys.find((k) => indegree.get(k)) + ".");
  return new Map(order.map((k, i) => [k, i]));
}
export function validate(plan: Plan) {
  const lots = new Set(plan.lots.map((l) => l.name)),
    packs = new Set(plan.packs.map((p) => p.name));
  for (const names of [plan.lots, plan.packs]) {
    const distinct = new Set(names.map((i) => clean(i.name)));
    if (distinct.size !== names.length || distinct.has(""))
      throw Error("Há nomes de pacote ou lote vazios ou repetidos.");
  }
  for (const p of plan.packs) {
    if (
      !/^#[a-f0-9]{6}$/i.test(p.color) ||
      p.steps.some((t) => !t.name.trim() || !(t.team > 0) || !integer(t.days))
    )
      throw Error("Confira os serviços, equipes e a cor de " + p.name + ".");
    topology(
      p.steps.map((_, i) => String(i)),
      p.auto ? sequential(p.steps.length) : p.links,
    );
  }
  for (const r of plan.rows) {
    if (!r.name.trim() || !packs.has(r.pack) || (r.lot && !lots.has(r.lot)))
      throw Error("Confira o pacote e o lote de " + r.key + ".");
    if (!valid(r.start) || !valid(r.end) || r.start > r.end || !integer(r.days))
      throw Error("Confira as datas de " + r.name + ".");
    if (
      ![r.team, r.prod, r.qty, r.cost].every(Number.isFinite) ||
      r.team <= 0 ||
      r.prod <= 0 ||
      r.qty < 0 ||
      r.cost < 0 ||
      !Number.isSafeInteger(Math.round(r.cost * 100))
    )
      throw Error("Confira custos, quantidades e equipe de " + r.name + ".");
  }
  return topology(
    plan.rows.map((a) => a.key),
    plan.edges,
  );
}
// Quando há locais homônimos, mantenha o ID original e diferencie o rótulo pelo código.
export function lotOptions(locations: ScheduleLocationOption[]): Lot[] {
  const count = new Map<string, number>();
  for (const l of locations) count.set(clean(l.name), (count.get(clean(l.name)) ?? 0) + 1);
  return locations.map((l) => ({
    ...l,
    group: "",
    name: count.get(clean(l.name))! > 1 ? l.name + " · " + l.code : l.name,
  }));
}
export function packageCounts(rows: Row[]) {
  const keys = new Map<string, Set<string>>();
  for (const row of rows) {
    const launches = keys.get(row.pack) ?? new Set<string>();
    launches.add(JSON.stringify([row.lot, row.key.split("__")[0]]));
    keys.set(row.pack, launches);
  }
  return new Map([...keys].map(([name, launches]) => [name, launches.size] as const));
}
export function fromGrid(
  tasks: ScheduleWorkbenchActivity[],
  deps: ScheduleWorkbenchDependency[],
  locations: ScheduleLocationOption[],
  services: ScheduleServiceOption[],
  layout?: Layout | null,
): Plan {
  const options = lotOptions(locations);
  const loc = new Map(options.map((l) => [l.id, l.name])),
    names = new Map(services.map((s) => [s.id, s.description]));
  const lots = (layout?.lots ?? []).map((l) => ({ ...l, name: loc.get(l.id) ?? l.name }));
  const used = new Set(lots.map((l) => l.id));
  const referenced = new Set(tasks.map((a) => a.location_id));
  const typical = new Set(
    tasks
      .filter((a) => a.notes?.startsWith("Prevision ID ") && a.notes.includes(" · TIPOS"))
      .map((a) => a.location_id),
  );
  for (const l of options)
    if (!used.has(l.id) && (!layout || referenced.has(l.id)))
      lots.push({ ...l, group: typical.has(l.id) ? "TIPOS" : "" });
  const codes = new Map(tasks.map((a) => [a.id, a.code]));
  const rows = tasks
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((a) => {
      const pv = a.notes?.match(/^Prevision ID (\d+) \| Pacote (\d+)/);
      const pack = pv ? a.name.split(" · ")[0] : a.name;
      const meta = layout?.details?.[a.code];
      return {
        ...step(),
        pack,
        external: pv?.[1],
        risk: "",
        milestone: false,
        critical: !!pv && !!a.notes?.includes("Caminho crítico"),
        ...meta,
        key: a.code,
        name: a.name,
        days: +a.duration_days,
        lot: loc.get(a.location_id ?? "") ?? "",
        service: a.service_id ?? "",
        unit: a.unit_snapshot || "un",
        start: a.planned_start,
        end: a.planned_finish,
        cost: +a.planned_cost,
        qty: +a.quantity_snapshot,
        prod: +a.productivity_per_team_day,
        team: +a.team_count,
        notes: a.notes ?? "",
        progress: a.progress,
        baseStart: a.baseStart ?? meta?.baseStart,
        baseEnd: a.baseFinish ?? meta?.baseEnd,
      };
    });
  const packs = [...(layout?.packs ?? [])],
    seen = new Set(packs.map((p) => p.name)),
    samples = new Map<string, Row[]>();
  for (const r of rows) {
    if (seen.has(r.pack)) continue;
    let sample = samples.get(r.pack);
    if (!sample) {
      sample = [];
      samples.set(r.pack, sample);
    }
    if (!sample.length || (sample.length < 100 && sample[0].lot === r.lot)) sample.push(r);
  }
  for (const [name, group] of samples) {
    const p = emptyPackage(name);
    // O pai do Prevision pode ter verbas próprias. Elas não representam etapas adicionais do pacote.
    const children = group
      .filter((r) => r.external && r.name.startsWith(name + " · "))
      .sort((a, b) => a.start.localeCompare(b.start));
    const steps = children.length ? children : group;
    p.auto = steps.every((r, i) => !i || r.start > steps[i - 1].end);
    p.steps = steps.map((r) => ({
      name: children.length ? r.name.slice(name.length + 3) : (names.get(r.service) ?? r.name),
      unit: r.unit,
      days: r.days,
      team: r.team,
      owner: r.owner,
      resource: r.resource,
      service: r.service,
    }));
    packs.push(p);
  }
  return {
    lots,
    packs,
    rows,
    edges: deps.map((d) => ({
      from: codes.get(d.predecessor_id) ?? "",
      to: codes.get(d.successor_id) ?? "",
      type: d.relation_type,
      lag: +d.lag_days,
    })),
  };
}
function offset(s: string, n: number, c: Calendar) {
  if (n >= 0) return next(s, n, c);
  const d = new Date(s + "T12:00:00Z");
  const special = new Map(c.exceptions.map((e) => [e.exception_date, e.exception_type === "working"]));
  while (n < 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (special.get(iso(d)) ?? (d.getUTCDay() !== 0 && (c.sat || d.getUTCDay() !== 6))) n++;
  }
  return iso(d);
}
export function cascade(plan: Plan, c: Calendar) {
  const order = validate(plan),
    incoming = new Map<string, Edge[]>(),
    map = new Map(plan.rows.map((r) => [r.key, r]));
  for (const e of plan.edges) {
    const list = incoming.get(e.to) ?? [];
    list.push(e);
    incoming.set(e.to, list);
  }
  for (const k of order.keys()) {
    const r = map.get(k)!;
    let start = r.start;
    for (const e of incoming.get(k) ?? []) {
      const p = map.get(e.from)!;
      const anchor = e.type[0] === "F" ? p.end : p.start;
      let candidate = offset(anchor, e.lag + (e.type === "FS" ? 1 : 0), c);
      if (e.type[1] === "F") candidate = offset(candidate, 1 - r.days, c);
      if (candidate > start) start = candidate;
    }
    if (start > r.start) map.set(k, { ...r, start, end: next(start, r.days - 1, c) });
  }
  return { ...plan, rows: plan.rows.map((r) => map.get(r.key)!) };
}
function makeKey(plan: Plan) {
  const used = new Set(plan.rows.map((t) => t.key.split("__")[0]));
  let n = plan.rows.length;
  return () => {
    let k;
    do {
      k = "PT-" + String(++n).padStart(5, "0");
    } while (used.has(k));
    used.add(k);
    return k;
  };
}
export function launch(
  plan: Plan,
  pack: Package,
  lots: string[],
  start: string,
  pace: number,
  c: Calendar,
  chain: boolean,
) {
  if (!lots.length) throw Error("Selecione os lotes de destino.");
  const generate = makeKey(plan),
    delta = blank();
  delta.lots = plan.lots;
  delta.packs = [pack];
  const steps = pack.steps.length ? pack.steps : [step(pack.name)];
  if (steps.length * lots.length + plan.rows.length > 12000) throw Error("Reduza a quantidade de repetições.");
  let last = "",
    date = next(start, 0, c);
  for (const lot of lots) {
    const code = generate(),
      keys = steps.map((_, i) => code + "__" + (i + 1));
    steps.forEach((s, i) =>
      delta.rows.push({
        ...s,
        key: keys[i],
        name: s.name,
        pack: pack.name,
        lot,
        start: date,
        end: next(date, s.days - 1, c),
        qty: 0,
        cost: 0,
        prod: 1,
        notes: "",
        risk: "",
        milestone: false,
      }),
    );
    for (const e of pack.auto ? sequential(steps.length) : pack.links)
      delta.edges.push({ ...e, from: keys[+e.from], to: keys[+e.to] });
    if (chain && last) delta.edges.push({ from: last, to: keys[0], type: "FS", lag: 0 });
    last = keys[keys.length - 1];
    date = next(date, integer(pace, 0), c);
  }
  const result = cascade(delta, c);
  return { ...plan, rows: plan.rows.concat(result.rows), edges: plan.edges.concat(result.edges) };
}
export function replicate(
  plan: Plan,
  selected: Set<string>,
  lots: string[],
  start: string,
  pace: number,
  c: Calendar,
) {
  const rows = plan.rows.filter((r) => selected.has(r.key));
  if (!rows.length || !lots.length) throw Error("Selecione atividades e lotes de destino.");
  if (rows.length * lots.length + plan.rows.length > 12000) throw Error("Reduza o número de cópias.");
  const generate = makeKey(plan),
    out = { ...plan, rows: plan.rows.slice(), edges: plan.edges.slice() };
  const min = rows.reduce((s, r) => (r.start < s ? r.start : s), rows[0].start);
  const delays = rows.map((r) => workdayCount(min, r.start, c.sat, c.exceptions) - 1);
  const links = plan.edges.filter((e) => selected.has(e.from) && selected.has(e.to));
  let date = next(start, 0, c);
  for (const lot of lots) {
    const mapping = new Map<string, string>(),
      prefix = new Map<string, string>();
    rows.forEach((r, i) => {
      const root = r.key.split("__")[0];
      if (!prefix.has(root)) prefix.set(root, generate());
      const key = prefix.get(root) + "__" + (i + 1);
      mapping.set(r.key, key);
      const s = next(date, delays[i], c);
      out.rows.push({
        ...r,
        lot,
        key,
        start: s,
        end: next(s, r.days - 1, c),
        cost: 0,
        qty: 0,
        notes: "",
        progress: undefined,
        baseStart: undefined,
        baseEnd: undefined,
        external: undefined,
        critical: false,
        risk: "",
      });
    });
    for (const e of links) out.edges.push({ ...e, from: mapping.get(e.from)!, to: mapping.get(e.to)! });
    date = next(date, integer(pace, 0), c);
  }
  return out;
}
export function remove(plan: Plan, ids: Set<string>) {
  return {
    ...plan,
    rows: plan.rows.filter((r) => !ids.has(r.key)),
    edges: plan.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)),
  };
}
export function allocate(p: Plan, items: BudgetLine[], byDays: boolean) {
  const map = new Map<string, { c: number; q: number; w: number; acc: number }>();
  for (const item of items) {
    if (!item.service_id) continue;
    const v = map.get(item.service_id) ?? { c: 0, q: 0, w: 0, acc: 0 };
    v.c += Number(item.total_direct_cost);
    v.q += Number(item.quantity);
    map.set(item.service_id, v);
  }
  const weight = (r: Row) => (byDays ? r.days : 1);
  for (const r of p.rows) {
    const v = map.get(r.service);
    if (v) v.w += weight(r);
  }
  // Distribua os centavos restantes pelas maiores frações antes de ratear entre lotes.
  const mapped = [...map.values()].filter((v) => v.w > 0);
  const cents = (v: { c: number }) => Math.round(v.c * 1e6) / 1e4;
  const fraction = (v: { c: number }) => cents(v) - Math.floor(cents(v));
  const remainder =
    Math.round(mapped.reduce((sum, v) => sum + Math.round(v.c * 1e6), 0) / 1e4) -
    mapped.reduce((sum, v) => sum + Math.floor(cents(v)), 0);
  mapped
    .sort((a, b) => fraction(b) - fraction(a))
    .forEach((v, i) => {
      v.c = (Math.floor(cents(v)) + (i < remainder ? 1 : 0)) / 100;
    });
  return {
    ...p,
    rows: p.rows.map((r) => {
      const v = map.get(r.service);
      if (!v) return r;
      const share = (total: number, scale: number) => {
        const target = Math.round(total * scale);
        return (Math.round((target * (v.acc + weight(r))) / v.w) - Math.round((target * v.acc) / v.w)) / scale;
      };
      const cost = share(v.c, 100),
        qty = share(v.q, 1e6);
      v.acc += weight(r);
      return { ...r, cost, qty };
    }),
  };
}

export function refreshDates(plan: Plan, source: Plan) {
  const imported = new Map(source.rows.map((r) => [r.external, r]));
  const groups = new Map<string, string[]>();
  const byId = new Map<string, Row>();
  for (const r of source.rows) {
    if (!r.external || byId.has(r.external)) throw Error("A origem precisa de IDs únicos.");
    byId.set(r.external, r);
  }
  const rows = plan.rows.map((r) => {
    const x = r.external ? imported.get(r.external) : undefined;
    if (!x || x.lot !== r.lot || clean(x.pack) !== clean(r.pack))
      throw Error("ID, lote ou pacote diferente em " + r.key + ". Use um arquivo do mesmo projeto.");
    const group = groups.get(x.key) ?? [];
    group.push(r.key);
    groups.set(x.key, group);
    return {
      ...r,
      start: x.start,
      end: x.end,
      days: x.days,
      baseStart: x.baseStart,
      baseEnd: x.baseEnd,
      critical: x.critical,
      progress: x.progress,
    };
  });
  if (groups.size !== source.rows.length)
    throw Error("O arquivo tem atividades novas. Confira a lista antes de criar outra versão.");
  const edges: Edge[] = [];
  for (const e of source.edges)
    for (const from of groups.get(e.from)!)
      for (const to of groups.get(e.to)!) {
        if (edges.length >= 60000) throw Error("Muitos vínculos.");
        edges.push({ ...e, from, to });
      }
  return { ...plan, rows, edges };
}
export function fitLots(plan: Plan, source: Plan) {
  const dest = new Map(plan.lots.map((l) => [clean(l.name), l]));
  const aliases = new Map<string, string[]>();
  for (const l of plan.lots) {
    const suffix = " · " + l.code;
    if (!l.id || !l.name.endsWith(suffix)) continue;
    const key = clean(l.name.slice(0, -suffix.length));
    aliases.set(key, [...(aliases.get(key) ?? []), l.name]);
  }
  const used = new Set(plan.lots.map((l) => l.code));
  let k = 0;
  const lots = source.lots.map((l) => {
    const existing = dest.get(clean(l.name));
    if (existing) return { ...existing, group: l.group || existing.group, area: l.area ?? existing.area };
    const matches = aliases.get(clean(l.name));
    if (matches && matches.length > 1)
      throw Error(
        "Há mais de um local chamado " +
          l.name +
          ". Informe o nome com o código do destino no arquivo ou na lista: " +
          matches.join(" / ") +
          ".",
      );
    let code;
    do {
      code = "LOT-" + String(++k).padStart(3, "0");
    } while (used.has(code));
    used.add(code);
    return { ...l, id: "", code };
  });
  const names = new Map(source.lots.map((l, i) => [l.name, lots[i].name]));
  return { ...source, lots, rows: source.rows.map((r) => ({ ...r, lot: names.get(r.lot) ?? r.lot })) };
}
export function changePackage(p: Plan, original: string, t: Package, position: number) {
  if (!t.name.trim()) throw Error("Informe o nome do pacote.");
  const packs = p.packs.filter((x) => x.name !== original);
  packs.splice(integer(position, 1, packs.length + 1) - 1, 0, {
    ...t,
    links: t.auto ? sequential(t.steps.length) : t.links,
  });
  const rows = p.rows.map((r) => (r.pack === original ? { ...r, pack: t.name } : r));
  return { ...p, packs, rows };
}

export const workdaysBetween = (a: string, b: string, c: Calendar) => workdayCount(a, b, c.sat, c.exceptions);

// Os comandos do quadro atuam apenas no modelo da simulação.
export function addLots(plan: Plan, available: Lot[], incoming: Lot[]) {
  if (!incoming.length) throw Error("Informe pelo menos um lote.");
  if (plan.lots.length + incoming.length > 2500) throw Error("Máximo de 2.500 lotes por versão.");
  if (incoming.some((l) => l.area !== undefined && (!Number.isFinite(l.area) || l.area < 0)))
    throw Error("Confira a área em m².");
  const fresh = fitLots({ ...plan, lots: [...available, ...plan.lots] }, { ...blank(), lots: incoming });
  const result = { ...plan, lots: plan.lots.concat(fresh.lots) };
  validate(result);
  return result;
}
export function series(prefix: string, quantity: number, first: number, group: string, area?: number): Lot[] {
  if (!prefix.trim()) throw Error("Informe o prefixo.");
  integer(quantity, 1, 2500);
  integer(first, 0, 99999);
  return Array.from({ length: quantity }, (_, i) => ({
    name: prefix.trim() + " " + (first + i),
    id: "",
    code: "",
    group: group.trim(),
    area,
  }));
}
export function linkedRows(p: Plan, row: Row) {
  const group = p.lots.find((l) => l.name === row.lot)?.group;
  if (!group) return [row];
  const locations = new Set(p.lots.filter((l) => l.group === group).map((l) => l.name));
  return p.rows.filter(
    (r) => r.pack === row.pack && r.name === row.name && r.service === row.service && locations.has(r.lot),
  );
}
export function shiftRows(
  plan: Plan,
  selected: Set<string>,
  delta: number,
  c: Calendar,
  resize: boolean,
  chain: boolean,
) {
  integer(delta, -36500, 36500);
  const rows = plan.rows.map((r) => {
    if (!selected.has(r.key)) return r;
    const moved = new Date((resize ? r.end : r.start) + "T12:00:00Z");
    moved.setUTCDate(moved.getUTCDate() + delta);
    const target = iso(moved);
    if (resize) {
      if (target < r.start) throw Error("O fim deve ser igual ou posterior ao início.");
      const days = workdayCount(r.start, target, c.sat, c.exceptions);
      return { ...r, days, end: next(r.start, days - 1, c) };
    }
    const start = next(target, 0, c);
    return { ...r, start, end: next(start, r.days - 1, c) };
  });
  const result = { ...plan, rows };
  return chain ? cascade(result, c) : result;
}
export function setDuration(pack: Package, total: number) {
  const steps = pack.steps.length ? pack.steps : [step(pack.name)];
  if (!pack.auto && steps.length > 1)
    throw Error("Defina a duração em cada serviço quando houver vínculos manuais.");
  if (total < steps.length) throw Error("Reserve pelo menos um dia útil para cada serviço.");
  integer(total);
  const extra = total - steps.length;
  const weights = steps.map((s) => Math.max(0, s.days - 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  let assigned = 0;
  return {
    ...pack,
    steps: steps.map((s, i) => {
      const a = assigned;
      assigned += sum ? weights[i] : 1;
      return {
        ...s,
        days:
          1 +
          Math.round((extra * assigned) / (sum || steps.length)) -
          Math.round((extra * a) / (sum || steps.length)),
      };
    }),
  };
}
export function lotOrder(lots: Lot[], selected: string[], fromTop: boolean) {
  const names = lots.filter((l) => selected.includes(l.name)).map((l) => l.name);
  return fromTop ? names : names.reverse();
}
export function clipboardRows(value: string) {
  return value
    .split(/\r?\n/)
    .map((x) => x.split("\t")[0].trim())
    .filter(Boolean);
}
export function copyTemplates(plan: Plan, source: Plan, selection: Set<string>) {
  const seen = new Set(plan.packs.map((p) => clean(p.name)));
  const added = source.packs.filter((p) => selection.has(p.name) && !seen.has(clean(p.name)));
  if (!added.length) throw Error("Escolha um pacote que ainda não existe no destino.");
  return { ...plan, packs: [...plan.packs, ...added] };
}

export function nextRevision(versions: { code: string; version: string; id: string }[], id: string) {
  const base = versions.find((t) => t.id === id);
  const sequence = base?.version.match(/^R(\d{1,6})$/i);
  const prefix = base?.code ?? "CRONO";
  let n = sequence ? Number(sequence[1]) + 1 : 1;
  let version: string, code: string;
  do {
    version = "R" + String(n++).padStart(Math.max(2, sequence?.[1].length ?? 0), "0");
    code =
      base && sequence && prefix.endsWith("-" + base.version)
        ? prefix.slice(0, -base.version.length) + version
        : prefix;
  } while (versions.some((v) => v.version === version && v.code === code));
  return { version, code };
}
