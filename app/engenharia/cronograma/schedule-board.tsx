import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { money } from "@/components/schedule-forecast";
import type { ScheduleWorkbenchActivity as Task, ScheduleWorkbenchBaseline, ScheduleWorkbenchDependency } from "./schedule-workbench";
import type { ScheduleLocationOption, ScheduleServiceOption } from "./schedule-dialogs";
import type { CalendarMode } from "./schedule-calendar";
import { workdayCount, type CalendarException } from "./schedule-cascade.mjs";
import { normalizeServiceText, serviceVisual } from "./schedule-visual";
import { planMove, type ScheduleMove } from "./schedule-plan";
import { frontOf, groupBars, type Bar, type Level } from "./schedule-groups.mjs";
import { dateBR, ScheduleReview, StageReview, ForecastBand } from "./schedule-review";

export type BoardProps = {
  onPackage?:(keys:string[])=>void;
  base: ScheduleWorkbenchBaseline; activities: Task[]; dependencies: ScheduleWorkbenchDependency[];
  services: ScheduleServiceOption[]; locations: ScheduleLocationOption[]; exceptions: CalendarException[];
  level: Level; setLevel: (level: Level) => void;
  calendarMode: CalendarMode;
  version: string; today: string; projectName: string; canMove: boolean; canManage: boolean;
  pickMonth: (value: string) => void;
  balance: boolean; service: string; setService: (value: string) => void;
};

const day = (iso: string) => Date.parse(iso.slice(0, 10)) / 86400000;
const iso = (index: number) => new Date(index * 86400000).toISOString().slice(0, 10);
const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const scales = { Obra: 0, Mês: 3.6, Semana: 9, Dia: 30 };
type Scale = keyof typeof scales;
type Group = { key: string; label: string; items: Bar[] };
type Editor = { bar: Bar; initial: ScheduleMove; parent?: Editor };
function movable(task: Bar) {
  return !task.locked && !(task.level === "stage" && task.members.length > 1);
}
function barVisual(task: Bar, service?: ScheduleServiceOption) {
  const original = serviceVisual(service, task.name);
  const color=task.packageColor;
  if (task.level!=="stage" && color && /^#[a-f0-9]{6}$/i.test(color)) {
    const n=parseInt(color.slice(1),16);
    const light=0.299*(n>>16)+0.587*((n>>8)&255)+0.114*(n&255);
    return {color,abbreviation:task.packageName?.slice(0,5) || original.abbreviation,textColor:light>150?"#142e32":"#ffffff"};
  }
  return task.color ? { color: task.color, abbreviation: task.tag, textColor: "#142e32" }
    : { ...original, abbreviation: original.abbreviation.slice(0, 4) };
}
function requestFor(task: Bar): ScheduleMove {
  return { movedId: task.id, newStart: task.planned_start, newDuration: task.duration_days, cascade: true,
    memberIds: task.members.length > 1 ? task.members.map(m=>m.id) : undefined };
}
type Drag = { id: string; x: number; scroll: number; delta: number; resize: boolean; pointer: number };
const loose = "__general__";

function limits(tasks: Task[], startDate: string) {
  let first = day(startDate), last = first + 30;
  for (const a of tasks) {
    first = Math.min(first, day(a.planned_start), day(a.baseStart ?? a.planned_start));
    last = Math.max(last, day(a.planned_finish), day(a.baseFinish ?? a.planned_finish));
  }
  const start = day(iso(first).slice(0, 7) + "-01");
  const end = new Date((last + 35) * 86400000);
  end.setUTCMonth(end.getUTCMonth() + 1, 1);
  return { start, days: end.getTime() / 86400000 - start };
}

function bands(start: number, days: number, scale: Scale, px: number) {
  const top: { left: number; width: number; label: string }[] = [];
  const bottom: { left: number; label: string }[] = [];
  const yearly = scale === "Obra" && px < 2.5;
  const step = px < 0.37 ? 12 : px < 0.8 ? 3 : 1;
  let index = 0;
  for (let offset = 0; offset < days;) {
    const date = new Date((start + offset) * 86400000);
    const name = months[date.getUTCMonth()];
    const year = date.getUTCFullYear();
    const next = new Date(date);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const label = yearly ? String(year) : `${name} ${year}`;
    const prior = top.at(-1);
    const width = (next.getTime() - date.getTime()) / 86400000 * px;
    if (prior && prior.label === label) prior.width += width;
    else top.push({ label, left: offset * px, width });
    if (yearly && index % step === 0) bottom.push({ label: name, left: offset * px });
    offset = next.getTime() / 86400000 - start;
    index++;
  }
  if (!yearly) {
    const interval = scale === "Dia" ? 1 : 7;
    const first = interval === 1 ? 0 : (8 - new Date(start * 86400000).getUTCDay()) % 7;
    for (let i = first; i < days; i += interval) {
      const date = new Date((start + i) * 86400000);
      bottom.push({ label: String(date.getUTCDate()).padStart(2, "0"), left: i * px });
    }
  }
  return { top, bottom };
}

// Empilha apenas atividades simultâneas. Uma barra curta continua selecionável no zoom da obra.
function layout(groups: Group[], expanded: Set<string>, all: boolean, balance: boolean, start: number, px: number) {
  let height = 0;
  const rows = groups.map(group => {
    const open = !balance && (all !== expanded.has(group.key));
    const lanes: number[] = [];
    const bars = group.items.map((task, i) => {
      const left = (day(task.planned_start) - start) * px;
      const width = Math.max(10, (day(task.planned_finish) - day(task.planned_start) + 1) * px);
      let lane = open ? i : lanes.findIndex(right => right + 2 <= left);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = left + width;
      const top = open ? 41 + lane * 44 : 8 + lane * 30;
      return { task, left, width, top, center: height + top + 10 };
    });
    const size = open ? 34 + bars.length * 44 : 12 + lanes.length * 30;
    height += size;
    return { ...group, bars, open, size };
  });
  return { rows, height };
}

function dateMove(task: Bar, drag: Drag, grid: BoardProps): ScheduleMove {
  return {
    ...requestFor(task),
    newStart: drag.resize ? task.planned_start : iso(day(task.planned_start) + drag.delta),
    newDuration: drag.resize && drag.delta
      ? workdayCount(task.planned_start, iso(day(task.planned_finish) + drag.delta), grid.base.work_on_saturday, grid.exceptions)
      : task.duration_days,
  };
}

export function ScheduleBoard(grid: BoardProps) {
  const { projectName, base, level, setLevel, activities, today, locations, services, balance, canMove, service, setService } = grid;
  const [query, setQuery] = useState("");
  const [grouping, groupBy] = useState(activities.some(a => a.location_id) ? "location" : "service");
  const [all, expand] = useState(!!service);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [scale, setScale] = useState<Scale>("Mês");
  const [wide, setWide] = useState(false);
  const [financial, showFinancial] = useState(false);
  const [baseVisible, compare] = useState(true);
  const [family, setFamily] = useState("");
  const [focus, setFocus] = useState("all");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [edit, setEdit] = useState<Editor | null>(null);
  const [message, setMessage] = useState("");
  const [width, setWidth] = useState(900);
  const shell = useRef<HTMLDivElement>(null);
  const center = useRef<number | null>(null);
  const firstView = useRef(!service);
  const execution = base.status === "approved";
  const byLocation = balance || grouping === "location";
  const serviceMap = useMemo(() => new Map(services.map(s => [s.id, s])), [services]);
  const locationMap = useMemo(() => new Map(locations.map(l => [l.id, l])), [locations]);
  const scheduled = useMemo(() => new Set(activities.map(a => a.service_id)), [activities]);
  const { start, days } = useMemo(() => limits(activities, base.start_date), [activities, base.start_date]);
  const label = width < 520 ? 136 : width < 850 ? 210 : 287;
  const px = Math.max(scales[scale], (width - label) / days);
  const chartWidth = days * px;
  const axis = useMemo(() => bands(start, days, scale, px), [start, days, scale, px]);
  const x = (value: string) => (day(value) - start) * px;
  const changed = (a: Task) => a.baseStart && (a.baseStart !== a.planned_start || a.baseFinish !== a.planned_finish);

  const { groups, legend, visibleCount, barsById } = useMemo(() => {
    const map = new Map<string, Group>();
    const search = normalizeServiceText(query);
    const legend = new Map<string, { name: string; color: string; abbreviation: string }>();
    const barsById = new Map<string, Bar>();
    const options = byLocation ? locations : services;
    for (const option of options) {
      const name = "name" in option ? option.name : option.description;
      map.set(option.id, { key: option.id, label: name || option.code, items: [] });
    }
    map.set(loose, { key: loose, label: byLocation ? "Geral da obra" : "Sem serviço ativo", items: [] });
    const visible: Task[] = [];
    for (const a of activities) {
      if (service && a.service_id !== service) continue;
      if (focus === "active" && !(a.planned_start <= today && a.planned_finish >= today && Number(a.progress || 0) < 100)) continue;
      if (focus === "late" && !(a.planned_finish < today && Number(a.progress||0)<100)) continue;
      if (focus === "pending" && a.planning_status === "approved") continue;
      if (focus === "moved" && !changed(a)) continue;
      if (focus === "unlinked" && a.service_id) continue;
      if (search) {
        const s = serviceMap.get(a.service_id ?? ""), l = locationMap.get(a.location_id ?? "");
        if (!normalizeServiceText([a.code, a.name, a.packageName, a.restriction, frontOf(a).label, s?.code, s?.description, l?.code, l?.name].join(" ")).includes(search)) continue;
      }
      visible.push(a);
    }
    let visibleCount = 0;
    // A opção "Por serviço" mantém serviços distintos em linhas próprias.
    const mode = byLocation ? level : "service";
    for (const task of groupBars(visible, mode)) {
      const info = serviceMap.get(task.service_id ?? "");
      if (task.series) {
        const visual = barVisual(task, info);
        const name = mode === "service" ? info?.description ?? task.name : task.label;
        legend.set(task.series, { name, color: visual.color, abbreviation: visual.abbreviation });
      }
      if (family && byLocation && task.series !== family) continue;
      const target = (byLocation ? task.location_id : task.service_id) ?? loose;
      (map.get(target) ?? map.get(loose)!).items.push(task);
      barsById.set(task.id, task);
      visibleCount += task.members.length;
    }
    const rows = [...map.values()].filter(g => g.items.length);
    return { groups: balance ? rows.reverse() : rows, legend, visibleCount, barsById };
  }, [activities, balance, byLocation, query, focus, locations, services, serviceMap, locationMap, service, today, level, family]);
  const { rows, height } = useMemo(() => layout(groups, expanded, all, balance, start, px), [groups, expanded, all, balance, start, px]);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  const lines = useMemo(() => {
    const lines = new Map<string, string[]>();
    if (!balance) return lines;
    for (const row of rows) for (const bar of row.bars) {
      const id = bar.task.series;
      if (!id || !bar.task.location_id) continue;
      const points = lines.get(id) ?? [];
      points.push(`${bar.left},${bar.center}`);
      lines.set(id, points);
    }
    return lines;
  }, [balance, rows]);

  useEffect(() => {
    const node = shell.current!;
    const observer = new ResizeObserver(() => {
      setWidth(node.clientWidth);
      if (firstView.current) {
        firstView.current = false;
        const now = day(today) - start;
        if (now > 0 && now < days) node.scrollLeft = now * scales.Mês - node.clientWidth / 4;
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [today, start, days]);
  useEffect(() => {
    if (!wide) return;
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape" && !edit) setWide(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [wide, edit]);
  useEffect(() => {
    const el = shell.current;
    if (!el) return;
    if (center.current !== null) {
      el.scrollLeft = center.current * px - (width - label) / 2;
      center.current = null;
    }
  }, [scale, px, width, label]);
  const firstServiceDate = service || family || (query.trim() && count === 1) ? groups.reduce((min, g) => Math.min(min, day(g.items[0].planned_start)), Infinity) : null;
  useEffect(() => {
    if (shell.current && firstServiceDate && Number.isFinite(firstServiceDate)) {
      shell.current.scrollLeft = (firstServiceDate - start) * px - 42;
      shell.current.scrollTop = 0;
    }
  }, [firstServiceDate, start, px]);

  const dragging = drag && barsById.get(drag.id);
  const preview = useMemo(() => drag?.delta && dragging ? planMove(grid, base, dateMove(dragging, drag, grid)) : null,
    [drag, dragging, base, grid]);
  const ghosts = new Map(preview?.changes.map(item => [item.id, item]));
  const live = drag && ghosts.get(drag.id);

  function open(bar: Bar, parent?: Editor) {
    setMessage("");
    setEdit({ bar, initial: requestFor(bar), parent });
  }
  function begin(e: PointerEvent<HTMLButtonElement>, task: Bar) {
    if (!canMove || !movable(task) || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: task.id, x: e.clientX, scroll: shell.current!.scrollLeft, delta: 0,
      resize: (e.target as HTMLElement).dataset.resize === "true", pointer: e.pointerId });
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const el = shell.current!;
    const rect = el.getBoundingClientRect();
    if (e.clientX > rect.right - 24) el.scrollLeft += 14;
    if (e.clientX < rect.left + label + 24) el.scrollLeft -= 14;
    const distance = e.clientX - drag.x + el.scrollLeft - drag.scroll;
    const delta = Math.abs(distance) < 4 ? 0 : Math.round(distance / px);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  }
  function release(e: PointerEvent<HTMLButtonElement>, task: Bar) {
    if (!drag || drag.id !== task.id || drag.pointer !== e.pointerId) return;
    setDrag(null);
    if (drag.delta) setEdit({ bar: task, initial: dateMove(task, drag, grid) });
    else open(task);
  }
  function toggle(key: string) {
    const next = new Set(expanded);
    if (next.has(key)) next.delete(key); else next.add(key);
    setExpanded(next);
  }
  function reset() { setFamily(""); setQuery(""); setService(""); setFocus("all"); }
  const todayX = x(today);
  const filled = !!(family || query || service || focus !== "all");
  return <section className={`sb-board${wide ? " sb-wide" : ""}`} aria-label={balance ? "Linha de balanço" : "Gantt"}>
    <div className="sb-tools">
      {byLocation && <div className="sb-levels" role="group" aria-label="Detalhamento do cronograma">
        {(["stage", "front", "service"] as const).map((mode,i)=>
          <button key={mode} type="button" aria-pressed={level === mode}
            onClick={() => { setLevel(mode); setFamily(""); }}>{["Etapa","Frentes","Serviços"][i]}</button>)}
      </div>}
      <input type="search" placeholder="Buscar atividade, serviço ou local" aria-label="Buscar no cronograma" value={query} onChange={e => { setFamily(""); setQuery(e.target.value); }} />
      {!balance && <select aria-label="Agrupar por" value={grouping} onChange={e => { groupBy(e.target.value); setFamily(""); setExpanded(new Set()); }}>
        <option value="location">Por pavimento</option><option value="service">Por serviço</option>
      </select>}
      <select aria-label="Filtrar serviço" value={service} onChange={e => { setFamily(""); setService(e.target.value); }}>
        <option value="">Todos os serviços</option>
        {services.filter(s => scheduled.has(s.id)).map(s => <option key={s.id} value={s.id}>{s.code} · {s.description}</option>)}
        {service && !serviceMap.has(service) && <option value={service}>Serviço selecionado</option>}
      </select>
      <select aria-label="Filtrar situação" value={focus} onChange={e => { setFamily(""); setFocus(e.target.value); }}>
        <option value="all">Todas as atividades</option><option value="late">Atrasadas</option><option value="active">Em curso hoje</option>
        {execution ? <option value="moved">Reprogramadas</option> : <option value="pending">A revisar</option>}
        <option value="unlinked">Sem serviço</option>
      </select>
      {filled && <button type="button" onClick={reset}>Limpar</button>}
      <button type="button" aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? "Sair da tela cheia" : "Tela cheia"}</button>
    </div>
    <div className="sb-tools sb-scale">
      <div role="group" aria-label="Escala">
        {(Object.keys(scales) as Scale[]).map(key => <button type="button" key={key} aria-pressed={scale === key}
          onClick={() => {
            if (key === scale) return;
            center.current = (shell.current!.scrollLeft + (width - label) / 2) / px;
            setScale(key);
          }}>{key}</button>)}
      </div>
      <button type="button" disabled={todayX < 0 || todayX >= chartWidth}
        onClick={() => { shell.current!.scrollLeft = todayX - (width - label) / 3; }}>Hoje</button>
      {!balance && <button type="button" onClick={() => { expand(!all); setExpanded(new Set()); }}>{all ? "Recolher tudo" : "Expandir tudo"}</button>}
      <button type="button" aria-pressed={financial} onClick={() => showFinancial(!financial)}>R$ por mês</button>
      {execution && <label className="sb-check"><input type="checkbox" checked={baseVisible} onChange={e => compare(e.target.checked)} />Comparar base</label>}
      {family && <button type="button" onClick={() => setFamily("")}>{legend.get(family)?.name ?? "Filtro"} ×</button>}
      <span role="status">{message || `${count.toLocaleString("pt-BR")} ${count === 1 ? "barra" : "barras"} · ${visibleCount.toLocaleString("pt-BR")} de ${activities.length.toLocaleString("pt-BR")} atividades`}</span>
    </div>
    <div className="prevision-print-title">{projectName} · {base.code} · {balance ? "Linha de balanço" : "Cronograma"}</div>
    <div className="sb-scroll prevision-gantt-shell" ref={shell} tabIndex={0} aria-label="Linha do tempo">
      <div className="sb-content" style={{ width: label + chartWidth, "--label": label + "px" } as CSSProperties}>
        <div className="sb-head">
          <div className="sb-label">{byLocation ? "Pavimento / local" : "Serviço"}<small>{balance ? "Sequência de execução" : "Atividades e prazos"}</small></div>
          <div className="sb-axis">
            {axis.top.map(t => <strong key={t.left} style={{ left: t.left, width: t.width }}>{t.label}</strong>)}
            {axis.bottom.map(t => <small key={t.left} style={{ left: t.left }}>{t.label}</small>)}
            {todayX >= 0 && todayX < chartWidth && <b style={{ left: todayX }}>Hoje</b>}
          </div>
        </div>
        {financial && <ForecastBand key={grid.version} baseline={base.id} px={px} start={start} service={service} pick={grid.pickMonth} />}
        <div className="sb-body">
          <div className="sb-grid">
            {axis.bottom.map(t => <i key={t.left} style={{ left: t.left }} />)}
            {axis.top.map(t => <i key={t.left} className="sb-boundary" style={{ left: t.left }} />)}
            {px >= 3 && grid.exceptions.filter(e => x(e.exception_date) >= 0 && x(e.exception_date) < chartWidth)
              .map(e => <i className={e.exception_type} key={e.exception_date} title={e.name} style={{ left: x(e.exception_date), width: px }} />)}
            {balance && <svg width={chartWidth} height={height} aria-hidden="true">
              {[...lines].map(([id, points]) => <polyline key={id} points={points.join(" ")} fill="none"
                stroke={legend.get(id)?.color} strokeWidth={service || family ? 3 : 1.6} opacity={service || family ? 1 : 0.65} />)}
            </svg>}
          </div>
          {rows.map(row => <div className="sb-row" key={row.key} style={{ height: row.size }}>
            <div className="sb-label">
              <button type="button" className="sb-group" style={{ height: row.open ? 34 : row.size - 1 }}
                onClick={() => balance ? setQuery(row.key === loose ? "" : (locationMap.get(row.key)?.name ?? "")) : toggle(row.key)}
                title={row.label + " · " + row.items.length + " barras"} aria-expanded={balance ? undefined : row.open}>
                {!balance && <b>{row.open ? "−" : "+"}</b>}<strong>{row.label}</strong><small>{row.items.length}</small>
              </button>
              {row.open && row.items.map(a => <button className="sb-task" type="button" key={a.id} title={`${a.name} · ${a.members.length} serviço(s) · ${money(a.planned_cost)}`}
                onClick={() => open(a)}>
                <strong>{byLocation ? a.name : locationMap.get(a.location_id ?? "")?.name ?? a.name}{a.members.length > 1 && ` · ${a.members.length}`}</strong>
                <small>{dateBR(a.planned_start).slice(0, 5)} – {dateBR(a.planned_finish).slice(0, 5)}{grid.calendarMode !== "unavailable" && a.level !== "stage" && ` · ${a.duration_days}d`}
                  {label > 210 && ` · ${money(a.planned_cost)}`}</small>
              </button>)}
            </div>
            <div className="sb-bars">
              {row.bars.map(({ task, left, width: w, top }) => {
                const info = serviceMap.get(task.service_id ?? "");
                const visual = barVisual(task, info);
                const ghost = ghosts.get(task.id);
                const a = ghost?.plannedStart ?? task.planned_start, b = ghost?.plannedFinish ?? task.planned_finish;
                const barWidth = ghost ? Math.max(10, x(b) - x(a) + px) : w;
                const many = task.members.length > 1;
                const title = `${many ? task.tag : task.code} · ${task.name}${many ? ` · ${task.members.length} serviços · ${task.done} concluídos` : ""} · ${dateBR(a)} a ${dateBR(b)} · ${money(task.planned_cost)}`;
                const editable = canMove && movable(task);
                return <div key={task.id}>
                  {execution && baseVisible && <i className="sb-baseline" style={{
                    left: x(task.baseStart ?? task.planned_start), top: top + 23,
                    width: Math.max(5, x(task.baseFinish ?? task.planned_finish) - x(task.baseStart ?? task.planned_start) + px),
                  }} />}
                  {ghost && <i className="sb-origin" style={{ left, top, width: w }} />}
                  <button type="button" onContextMenu={e=>{if(grid.onPackage){e.preventDefault();grid.onPackage(task.members.map(m=>m.code))}}}
                    title={title+(task.restriction?" · Restrição: "+task.restriction:"")+(grid.onPackage?" · Clique direito para editar ou copiar":"")} aria-label={title} data-movable={editable}
                    className={`sb-bar${ghost ? " sb-ghost" : ""}`} data-size={task.members.length}
                    style={{ top, left: ghost ? x(a) : left, width: barWidth, backgroundColor: visual.color, color: visual.textColor }}
                    onPointerDown={e => begin(e, task)} onPointerMove={move} onPointerUp={e => release(e, task)}
                    onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)}
                    onClick={e => { if (!editable || e.detail === 0) open(task); }}>
                    {barWidth > 25 && <span>{task.milestone?"◆ ":""}{barWidth > 108 && task.color && task.label.length * 6.5 + 38 < barWidth ? task.label : visual.abbreviation.slice(0, Math.max(2, Math.floor((barWidth-7)/7)))}
                      {many && barWidth > 52 ? ` · ${task.members.length}` : !many && grid.calendarMode !== "unavailable" && barWidth > 130 ? ` · ${task.duration_days}d` : ""}</span>}
                    {execution && Number(task.progress) > 0 && <i style={{ width: `${task.progress}%` }} />}
                    {editable && barWidth > 32 && <b data-resize="true" title="Arraste para alterar a duração" />}
                  </button>
                </div>;
              })}
            </div>
          </div>)}
          {todayX >= 0 && todayX < chartWidth && <i className="sb-today" style={{ left: label + todayX }} />}
        </div>
      </div>
      {!rows.length && <div className="sb-empty">{filled ? "Nenhuma atividade corresponde aos filtros." : "Nenhuma atividade nesta linha de base."}
        {filled && <button type="button" onClick={reset}>Limpar filtros</button>}</div>}
    </div>
    <div className="sb-caption">
      {live ? <strong>{dragging?.code} · {dateBR(live.plannedStart)} a {dateBR(live.plannedFinish)} · {preview?.changes.length} afetada(s)</strong>
        : <span>{level === "stage" && byLocation ? "Clique na etapa para abrir suas frentes e serviços." : canMove ? "Arraste a barra ou ajuste a borda direita. Clique para conferir serviços, datas e impacto financeiro." : "Clique em uma atividade para consultar os detalhes."}</span>}
      {execution && baseVisible && <span><i /> Base aprovada</span>}
    </div>
    <div className="sb-legend">
      {[...legend].map(([id, v]) => {
        const individual = !byLocation || level === "service";
        const active = individual ? service === id : family === id;
        return <button key={id} type="button" aria-pressed={active}
          onClick={() => individual ? setService(active ? "" : id) : setFamily(active ? "" : id)}>
          <i style={{ background: v.color }} /><b>{v.abbreviation}</b> {v.name}
        </button>;
      })}
    </div>
    {edit && (edit.bar.level === "stage" && edit.bar.members.length > 1
      ? <StageReview bar={edit.bar} grid={grid} close={() => setEdit(null)} open={bar => open(bar,edit)} />
      : <ScheduleReview key={edit.bar.level + edit.bar.id} grid={grid} initial={edit.initial} bar={edit.bar}
          open={bar => open(bar,edit)} back={edit.parent ? () => setEdit(edit.parent!) : undefined}
          close={() => setEdit(null)}
          saved={() => { setEdit(null); setMessage("Datas salvas"); window.setTimeout(() => setMessage(""), 3000); }} />)}
  </section>;
}
