import {
  blank,
  clean,
  emptyPackage,
  iso,
  step,
  validate,
  valid,
  type Plan,
  type Row,
  type Calendar,
  type Edge,
  type Relation,
} from "./planning";
import { workdayCount } from "./schedule-cascade.mjs";

const cell = (v: unknown) =>
  v instanceof Date
    ? iso(v)
    : String(v ?? "")
        .trim()
        .replace(/^[-—]$/, "");
function date(v: string) {
  const br = v.match(/^(\d\d?)\/(\d\d?)\/(\d{4})/);
  const s = br ? br[3] + "-" + br[2].padStart(2, "0") + "-" + br[1].padStart(2, "0") : v.slice(0, 10);
  if (!valid(s)) throw Error("Data inválida. Use dd/mm/aaaa ou a data do Excel.");
  return s;
}
function csv(raw: string) {
  const rows: string[][] = [];
  let field = "",
    line: string[] = [],
    quoted = false;
  const sep = raw.split(/\r?\n/).slice(0, 6).join("").includes(";") ? ";" : ",";
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    if (s === '"') {
      if (quoted && raw[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (s === sep || s === "\n")) {
      line.push(field.trim());
      field = "";
      if (s === "\n") {
        rows.push(line);
        line = [];
      }
    } else field += s;
    if (line.length > 150 || rows.length > 12100) throw Error("Planilha acima do limite de linhas ou colunas.");
  }
  if (quoted) throw Error("Verifique as aspas do CSV.");
  rows.push([...line, field]);
  return rows;
}
export function importGrid(grid: unknown[][], c: Calendar) {
  const start = grid.findIndex(
    (row) => row.some((v) => clean(cell(v)) === "ID") && row.some((v) => clean(cell(v)).startsWith("PACOTE")),
  );
  if (start < 0)
    throw Error("Não encontrei ID e Pacote de trabalho. Exporte as atividades do Prevision ou use o modelo.");
  const h = Array.from(grid[start], (x) => clean(cell(x)));
  const idx = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const iKey = idx("ID"),
    iPack = h.findIndex((x) => x.startsWith("PACOTE")),
    iLot = idx("LOTE", "PAVIMENTO", "LOCAL"),
    iS = idx("DATA DE INICIO", "INICIO"),
    iE = idx("DATA DE TERMINO", "TERMINO", "FIM"),
    iPred = idx("PREDECESSORAS", "PRED."),
    iSucc = idx("SUCESSORAS", "SUC.");
  if ([iKey, iPack, iLot, iS, iE].includes(-1)) throw Error("Inclua ID, pacote, lote, início e término.");
  const plan = blank(),
    byId = new Map<string, Row>(),
    parents = new Map<string, string>(),
    lots = new Set<string>(),
    packs = new Map<string, ReturnType<typeof emptyPackage>>(),
    pre = new Set<string>(),
    suc = new Set<string>(),
    explicit = new Map<string, Edge>();
  const list = (value: string) =>
    value
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  const base = (r: Row) => JSON.stringify([r.lot, r.pack]);
  for (let i = start + 1; i < grid.length; i++) {
    const cells = grid[i],
      get = (pos: number) => cell(cells[pos]),
      read = (...n: string[]) => get(idx(...n));
    if (!cells.some(cell)) continue;
    try {
      const id = get(iKey),
        lot = get(iLot),
        pack = get(iPack),
        sub = read("SERVICO");
      if (!/^[\p{L}\d._-]{1,90}$/u.test(id) || byId.has(id))
        throw Error("ID vazio, repetido ou inválido (" + id + ").");
      if (!pack) throw Error("Pacote vazio.");
      const s = date(get(iS)),
        end = date(get(iE)),
        d = read("DURACAO", "DURACAO (DIAS UTEIS)");
      if (s > end) throw Error("Término anterior ao início.");
      const r: Row = {
        ...step(sub || pack),
        external: id,
        pack,
        lot,
        key: id,
        unit: read("UNIDADE") || "un",
        team: Number(read("EQUIPE").replace(",", ".") || 1),
        owner: read("RESPONSAVEL", "RESPONSAVEIS"),
        resource: read("RECURSO", "RECURSOS"),
        start: s,
        end,
        days: d ? Number(d) : workdayCount(s, end, c.sat, c.exceptions),
        qty: 0,
        cost: 0,
        prod: 1,
        notes: "",
        risk: read("RESTRICAO"),
        milestone: read("MARCO") === "Sim",
        critical: !!read("CAMINHO CRITICO").match(/cr[ií]tica|sim/i),
      };
      const bs = read("DATA DE INICIO DA LINHA DE BASE"),
        be = read("DATA DE TERMINO DA LINHA DE BASE");
      if (bs && be) {
        r.baseStart = date(bs);
        r.baseEnd = date(be);
      }
      const progress = get(h.lastIndexOf("REALIZADO"));
      if (progress) {
        r.progress = Number(progress.replace("%", "").replace(",", "."));
        if (!Number.isFinite(r.progress) || r.progress < 0 || r.progress > 100) throw Error("Avanço inválido.");
      }
      if (!sub) parents.set(base(r), id);
      if (lot && !lots.has(lot)) {
        const group = read("GRUPO DE REPLICACAO");
        plan.lots.push({ id: "", name: lot, group: clean(group) === "NAO AGRUPADO" ? "" : group, code: "" });
        lots.add(lot);
      }
      if (!packs.has(pack)) packs.set(pack, emptyPackage(pack));
      const p = packs.get(pack)!;
      if (sub && !p.steps.some((t) => t.name === sub))
        p.steps.push({ ...step(sub), days: r.days, unit: r.unit, team: r.team });
      for (const u of list(get(iPred))) pre.add(u + "|" + id);
      for (const v of list(get(iSucc))) suc.add(id + "|" + v);
      for (const token of list(read("VINCULOS"))) {
        const [from, type, lag] = token.split(":");
        explicit.set(from + "|" + id, { from, to: id, type: type as Relation, lag: Number(lag) });
      }
      byId.set(id, r);
      plan.rows.push(r);
    } catch (e) {
      throw Error("Linha " + (i + 1) + " · " + (e as Error).message);
    }
  }
  if (!plan.rows.length) throw Error("A planilha não tem atividades.");
  if (iPred >= 0 && iSucc >= 0 && (pre.size !== suc.size || [...pre].some((k) => !suc.has(k))))
    throw Error("Predecessoras e sucessoras divergem. Exporte todas as atividades sem filtros.");
  let inferred = 0;
  for (const pair of new Set([...pre, ...suc, ...explicit.keys()])) {
    const [from, to] = pair.split("|"),
      a = byId.get(from),
      b = byId.get(to);
    if (!a || !b) throw Error("Dependência sem atividade correspondente em " + pair + ".");
    let edge = explicit.get(pair);
    if (!edge) {
      inferred++;
      const delta = (s: string, e: string) =>
        s === e
          ? 0
          : s > e
            ? 1 - workdayCount(e, s, c.sat, c.exceptions)
            : workdayCount(s, e, c.sat, c.exceptions) - 1;
      edge =
        b.start > a.end
          ? { from, to, type: "FS", lag: Math.max(0, delta(a.end, b.start) - 1) }
          : a.start !== b.start &&
              a.end === b.end &&
              workdayCount(b.start, b.end, c.sat, c.exceptions) === b.days
            ? { from, to, type: "FF", lag: 0 }
            : { from, to, type: "SS", lag: delta(a.start, b.start) };
    }
    plan.edges.push(edge);
  }
  const keys = new Map<string, string>();
  for (const r of plan.rows) {
    const id = r.external!;
    r.key = "PV-" + (parents.get(base(r)) ?? id) + "__" + id;
    keys.set(id, r.key);
  }
  plan.edges = plan.edges.map((e) => ({ ...e, from: keys.get(e.from)!, to: keys.get(e.to)! }));
  plan.packs = [...packs.values()];
  validate(plan);
  return { plan, inferred };
}
// Estrutura do MS Project XML. Somente tarefas-folha, sem inventar uma relação com resumos.
function project(xml: string, c: Calendar) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error("Arquivo XML com entidades não aceito.");
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  const tasks = Array.from(dom.getElementsByTagNameNS("*", "Task"));
  const get = (e: Element, n: string) => e.getElementsByTagNameNS("*", n)[0]?.textContent?.trim() ?? "";
  const table = [["ID", "Pacote", "Lote", "Início", "Fim", "Vínculos"]];
  const stack: string[] = [];
  for (const task of tasks) {
    const depth = Number(get(task, "OutlineLevel"));
    if (!Number.isInteger(depth) || depth < 0 || depth > 200) throw Error("Nível de EAP inválido.");
    stack.length = depth;
    const name = get(task, "Name");
    if (get(task, "Summary") === "1") {
      stack[depth] = name;
      continue;
    }
    if (get(task, "UID") === "0") continue;
    const links = Array.from(task.getElementsByTagNameNS("*", "PredecessorLink")).map((e) => {
      const lag = Number(get(e, "LinkLag")) / (10 * Number(get(dom.documentElement, "MinutesPerDay") || 480));
      if (!Number.isInteger(lag))
        throw Error("A dependência de " + name + " tem intervalo fracionário. Revise no MS Project.");
      return [get(e, "PredecessorUID"), ["FF", "FS", "SF", "SS"][Number(get(e, "Type") || 1)], lag].join(":");
    });
    table.push([
      get(task, "UID"),
      stack[depth - 1] || name,
      stack[depth - 1] ? name : "",
      get(task, "Start"),
      get(task, "Finish"),
      links.join(","),
    ]);
  }
  return importGrid(table, c);
}
export async function readPlan(file: File, c: Calendar) {
  if (!file.size || file.size > 8 * 1024 * 1024) throw Error("Escolha um arquivo de até 8 MB.");
  if (/\.csv$/i.test(file.name)) return importGrid(csv(await file.text()), c);
  if (/\.xml$/i.test(file.name)) return project(await file.text(), c);
  if (!/\.xlsx$/i.test(file.name)) throw Error("Escolha Excel (.xlsx), CSV ou MS Project (.xml).");
  const { Workbook } = (await import("exceljs")).default;
  const book = new Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet = book.getWorksheet("Activities") ?? book.worksheets[0];
  if (!sheet || sheet.rowCount > 12100 || sheet.columnCount > 150)
    throw Error("Confira o limite de 12 mil atividades e 150 colunas.");
  const grid: unknown[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) =>
    grid.push(
      Array.from({ length: row.cellCount }, (_, i) => {
        const v = row.getCell(i + 1);
        return v.value === null ? "" : v.value instanceof Date ? v.value : (v.result ?? v.value);
      }),
    ),
  );
  return importGrid(grid, c);
}
export async function exportPlan(p: Plan) {
  const { Workbook } = (await import("exceljs")).default;
  const book = new Workbook(),
    sheet = book.addWorksheet("Activities");
  const parents = new Map<string, string[]>();
  const ids = new Map(p.rows.map((r, i) => [r.key, i + 1]));
  for (const e of p.edges) {
    const a = parents.get(e.to) ?? [];
    a.push([ids.get(e.from), e.type, e.lag].join(":"));
    parents.set(e.to, a);
  }
  sheet.addRow([
    "ID",
    "Pacote de trabalho",
    "Serviço",
    "Grupo de replicação",
    "Lote",
    "Data de início",
    "Data de término",
    "Duração",
    "Unidade",
    "Equipe",
    "Responsável",
    "Recurso",
    "Restrição",
    "Marco",
    "Vínculos",
    "Realizado",
    "Código Elos",
    "Custo planejado",
  ]);
  const lots = new Map(p.lots.map((l) => [l.name, l.group]));
  for (const [i, r] of p.rows.entries())
    sheet.addRow([
      i + 1,
      r.pack,
      r.name,
      lots.get(r.lot),
      r.lot,
      r.start,
      r.end,
      r.days,
      r.unit,
      r.team,
      r.owner,
      r.resource,
      r.risk,
      r.milestone ? "Sim" : "",
      (parents.get(r.key) ?? []).join(", "),
      r.progress,
      r.key,
      r.cost,
    ]);
  sheet.columns.forEach((col, i) => {
    col.width = [1, 2, 14].includes(i) ? 36 : 18;
  });
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00615C" } };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = "A1:R1";
  return new Blob([await book.xlsx.writeBuffer()], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
