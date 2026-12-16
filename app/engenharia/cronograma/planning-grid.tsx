"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clean, iso, type Plan, type Row } from "./planning";
import { br } from "./planning-editors";

type Mode = "individual" | "multiple" | "copy" | "dependencies" | "remove";
type Props = {
  plan: Plan;
  start: string;
  today: string;
  selected: Set<string>;
  select: (s: Set<string>) => void;
  create: (lot: string, date: string) => void;
  act: (mode: Mode, row: Row) => void;
  move: (row: Row, days: number, resize: boolean, linked: boolean) => void;
  open: (tab: number) => void;
  enabled: boolean;
  showBase: boolean;
  critical: boolean;
  focusLot: string;
  focusDate: string;
};
const DAY = 86400000;
const day = (s: string) => Math.round(Date.parse(s) / DAY);
const date = (d: number) => iso(new Date(d * DAY));
const shift = (s: string, n: number) => {
  const d = new Date(s);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return day(iso(d));
};
const title = (r: Row) =>
  r.pack +
  " · " +
  r.name +
  "\n" +
  (r.lot || "Geral") +
  " · " +
  br(r.start) +
  " a " +
  br(r.end) +
  " · " +
  r.days +
  " dias úteis" +
  (r.progress != null ? " · " + r.progress + "%" : "") +
  (r.risk ? "\n" + r.risk : "");
function textColor(color: string) {
  const x = parseInt(color.slice(1), 16);
  return 0.299 * (x >> 16) + 0.587 * ((x >> 8) & 255) + 0.114 * (x & 255) > 153 ? "#102e2b" : "white";
}
type Drag = { x: number; key: string; n: number; resize: boolean };
const zooms = [4, 8, 15, 26, 43];
const left = 158;
export function PlanningGrid({
  plan,
  start,
  today,
  selected,
  select,
  create,
  act,
  move,
  open,
  enabled,
  showBase,
  critical,
  focusLot,
  focusDate,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [level, zoom] = useState(2),
    [search, find] = useState(""),
    [linked, cascade] = useState(false);
  const [slice, view] = useState({ x: 0, y: 0, w: 1600, h: 1000 });
  const [menu, context] = useState<{ x: number; y: number; row: Row } | null>(null);
  const [drag, update] = useState<Drag | null>(null);
  const px = zooms[level];
  const colors = useMemo(() => new Map(plan.packs.map((p) => [p.name, p.color])), [plan.packs]);
  const data = useMemo(() => {
    const min = plan.rows.reduce((v, r) => (r.start < v ? r.start : v), start);
    const max = plan.rows.reduce((v, r) => (r.end > v ? r.end : v), start);
    const first = shift(min, -1),
      last = Math.max(shift(max, 5), shift(min, 14));
    const months = [];
    for (let m = first; m < last; m = shift(date(m), 1)) {
      const next = shift(date(m), 1);
      months.push({
        m,
        n: next - m,
        label: new Date(m * DAY)
          .toLocaleString("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" })
          .replace(/\.? de /, " "),
      });
    }
    const q = clean(search);
    const byLot = new Map<string, Row[]>();
    for (const r of plan.rows) {
      if (critical && !r.critical) continue;
      if (
        q &&
        !clean(r.pack + " " + r.name + " " + r.lot + " " + r.owner + " " + r.resource + " " + r.key).includes(q)
      )
        continue;
      const group = byLot.get(r.lot) ?? [];
      group.push(r);
      byLot.set(r.lot, group);
    }
    const names = plan.lots.map((l) => l.name);
    if (byLot.has("")) names.push("");
    const offset = { height: 0 };
    const tracks = names
      .filter((n) => byLot.has(n) || (!critical && (!q || clean(n).includes(q))))
      .map((name) => {
        const lanes: number[] = [];
        const bars = (byLot.get(name) || [])
          .sort((a, b) => a.start.localeCompare(b.start))
          .map((r) => {
            const x = (day(r.start) - first) * px,
              w = Math.max(9, (day(r.end) - day(r.start) + 1) * px - 1);
            let lane = lanes.findIndex((i) => i <= x);
            if (lane === -1) lane = lanes.length;
            lanes[lane] = x + w + 1;
            return { r, x, w, lane };
          });
        const top = offset.height,
          h = Math.max(62, lanes.length * 29 + 17);
        offset.height += h;
        return { name, top, h, bars };
      });
    return { first, last, months, height: offset.height, tracks };
  }, [plan, start, px, search, critical]);
  const { first, last, months, height, tracks } = data;
  function scroll() {
    const el = ref.current;
    if (el) view({ x: el.scrollLeft, y: el.scrollTop, w: el.clientWidth, h: el.clientHeight });
  }
  const previous = useRef({ first, px });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prev = previous.current;
    if (first !== prev.first || px !== prev.px) {
      const mid = (el.clientWidth - left) / 2;
      el.scrollLeft = ((el.scrollLeft + mid) / prev.px + prev.first - first) * px - mid;
    }
    previous.current = { first, px };
    const obs = new ResizeObserver(scroll);
    obs.observe(el);
    return () => obs.disconnect();
  }, [first, px]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dt = focusDate || (day(today) >= first && day(today) < last ? today : start);
    el.scrollLeft = (day(dt) - first) * px - Math.min(210, el.clientWidth * 0.25);
    const track = tracks.find((t) => t.name === focusLot);
    if (focusLot && track) el.scrollTop = Math.max(0, track.top - 70);
    // Preserva a rolagem ao editar. Só reposiciona no lançamento ou ao abrir o editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusDate, focusLot]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !enabled ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === "Escape" && menu) {
        e.preventDefault();
        context(null);
        return;
      }
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-px * 7, 0],
        ArrowRight: [px * 7, 0],
        ArrowUp: [0, -62],
        ArrowDown: [0, 62],
      };
      if (e.key === "+" || e.key === "=" || e.key === "-") {
        e.preventDefault();
        zoom((z) => Math.max(0, Math.min(4, z + (e.key === "-" ? -1 : 1))));
      }
      if (arrows[e.key]) {
        e.preventDefault();
        ref.current?.scrollBy(...arrows[e.key]);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [px, enabled, menu]);
  const begin = Math.max(0, Math.floor(slice.x / px) - 4),
    end = Math.min(last - first, Math.ceil((slice.x + slice.w) / px) + 5);
  const ticks = Array.from({ length: Math.max(0, end - begin) }, (_, i) => i + begin).filter(
    (i) => px >= 25 || new Date((first + i) * DAY).getUTCDay() === 1,
  );
  const width = (last - first) * px;
  const rightClick = (r: Row, x: number, y: number) =>
    context({
      row: r,
      x: Math.max(4, Math.min(innerWidth - 255, x)),
      y: Math.max(6, Math.min(innerHeight - 314, y)),
    });
  return (
    <section
      className="pg-board"
      aria-label="Linha de balanço para edição"
      onPointerDown={(e) => {
        if (menu && !(e.target as HTMLElement).closest(".pg-menu")) context(null);
      }}
    >
      <div className="pg-strip">
        <button disabled={level === 0} aria-label="Diminuir zoom" onClick={() => zoom(level - 1)}>
          −
        </button>
        <button
          onClick={() => {
            if (ref.current) ref.current.scrollLeft = (day(today) - first) * px - 145;
          }}
        >
          Hoje
        </button>
        <button disabled={level === 4} aria-label="Aumentar zoom" onClick={() => zoom(level + 1)}>
          +
        </button>
        <input
          type="search"
          aria-label="Filtrar na linha de balanço"
          placeholder="Buscar lote ou atividade"
          value={search}
          onChange={(e) => {
            find(e.target.value);
            if (ref.current) ref.current.scrollTop = 0;
          }}
        />
        <label className="pt-check">
          <input type="checkbox" checked={linked} onChange={(e) => cascade(e.target.checked)} />
          Mover sucessoras
        </label>
        {selected.size > 0 && (
          <>
            <button onClick={() => open(10)}>Editar seleção ({selected.size})</button>
            <button onClick={() => select(new Set())}>Limpar seleção</button>
          </>
        )}
      </div>
      <div
        ref={ref}
        className="pg-scroll"
        onScroll={scroll}
        onWheel={() => {
          if (menu) context(null);
        }}
      >
        <div className="pg-time" style={{ width: width + left }}>
          <div className="pg-corner">
            Mês
            <br />
            {px >= 25 ? "Dia" : "Semana"}
          </div>
          {months
            .filter(({ m, n }) => (m + n - first) * px >= slice.x && (m - first) * px < slice.x + slice.w)
            .map(({ m, n, label }) => (
              <span key={m} style={{ left: left + (m - first) * px, width: n * px }}>
                <b
                  style={{
                    position: "sticky",
                    left: left + 7,
                    display: "block",
                    width: "max-content",
                    fontWeight: "inherit",
                  }}
                >
                  {label}
                </b>
              </span>
            ))}
          {ticks.map((i) => (
            <small key={i} style={{ left: left + i * px, width: px >= 25 ? px : 7 * px }}>
              {date(first + i).slice(-2)}
            </small>
          ))}
        </div>
        {!plan.lots.length && !plan.rows.length ? (
          <div className="pg-empty">
            <h2>Cadastre os lotes da obra</h2>
            <p>Crie pavimentos, copie de outro projeto ou importe uma planilha.</p>
            <button className="primary" onClick={() => open(1)}>
              + Lotes
            </button>{" "}
            <button onClick={() => open(5)}>Importar</button>
          </div>
        ) : (
          <div style={{ position: "relative", height, width: width + left }} className="pg-rows">
            {tracks
              .filter((t) => t.top + t.h >= slice.y - 200 && t.top < slice.y + slice.h + 150)
              .map((t) => (
                <div key={t.name} className="pg-track" style={{ top: t.top, height: t.h }}>
                  <div className="pg-label">{t.name || "Geral da obra"}</div>
                  <button
                    className="pg-cell"
                    type="button"
                    aria-label={"Criar atividade em " + (t.name || "Geral da obra")}
                    style={{
                      width,
                      backgroundSize: px + "px 100%, " + px * 7 + "px 100%",
                      backgroundPosition: "0 0, " + -((first + 3) % 7) * px + "px 0",
                    }}
                    onClick={(e) => {
                      if (!enabled) return;
                      const d = e.detail
                        ? Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / px)
                        : Math.floor((slice.x + 32) / px);
                      if (!t.name) {
                        open(2);
                        return;
                      }
                      create(t.name, date(Math.min(last - 1, first + Math.max(0, d))));
                    }}
                  />
                  {t.bars
                    .filter((b) => b.x + b.w > slice.x - 200 && b.x < slice.x + slice.w + 200)
                    .map(({ r, x, w, lane }) => {
                      const color = colors.get(r.pack) || "#087f79",
                        top = lane * 29 + 6;
                      const delta = drag?.key === r.key ? drag.n * px : 0;
                      return (
                        <div key={r.key}>
                          {showBase && r.baseStart && r.baseEnd && (
                            <i
                              className="pg-base"
                              style={{
                                left: left + (day(r.baseStart) - first) * px,
                                width: (day(r.baseEnd) - day(r.baseStart) + 1) * px,
                                top: top + 23,
                              }}
                            />
                          )}
                          <button
                            type="button"
                            className="pg-bar"
                            aria-label={title(r)}
                            title={title(r)}
                            aria-pressed={selected.has(r.key)}
                            style={{
                              left: left + x + (drag?.resize ? 0 : delta),
                              width: Math.max(8, w + (drag?.resize ? delta : 0)),
                              top,
                              backgroundColor: color,
                              color: textColor(color),
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              rightClick(r, e.clientX, e.clientY);
                            }}
                            onDoubleClick={() => act("individual", r)}
                            onClick={(e) => {
                              if (!e.detail) {
                                act("individual", r);
                                return;
                              }
                              if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                const list = new Set(selected);
                                if (list.has(r.key)) list.delete(r.key);
                                else list.add(r.key);
                                select(list);
                              } else if (
                                e.detail === 1 &&
                                e.nativeEvent instanceof PointerEvent &&
                                e.nativeEvent.pointerType === "touch"
                              )
                                rightClick(r, e.clientX, e.clientY);
                            }}
                            onPointerDown={(e) => {
                              if (e.button !== 0 || !enabled || e.pointerType === "touch") return;
                              e.currentTarget.setPointerCapture(e.pointerId);
                              update({
                                key: r.key,
                                x: e.clientX,
                                n: 0,
                                resize:
                                  e.clientX >=
                                  e.currentTarget.getBoundingClientRect().right - Math.min(8, w / 3),
                              });
                            }}
                            onPointerMove={(e) => {
                              if (drag?.key === r.key && e.buttons === 1)
                                update({ ...drag, n: Math.round((e.clientX - drag.x) / px) });
                            }}
                            onPointerCancel={() => update(null)}
                            onLostPointerCapture={() => update(null)}
                            onPointerUp={(e) => {
                              if (drag?.key !== r.key) return;
                              const n = Math.round((e.clientX - drag.x) / px);
                              update(null);
                              if (n) move(r, n, drag.resize, linked);
                            }}
                          >
                            {r.milestone ? "◆ " : ""}
                            {w < 47 ? r.pack.split(" ")[0] : r.name}
                            <b />
                          </button>
                        </div>
                      );
                    })}
                </div>
              ))}
            <i className="pg-today" style={{ left: left + (day(today) - first) * px }} />
            {!tracks.length && <p className="pg-none">Nenhuma atividade nesse filtro.</p>}
          </div>
        )}
      </div>
      {menu && enabled && (
        <div className="pg-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <strong>{menu.row.name}</strong>
          {(
            [
              ["individual", "Edição individual"],
              ["multiple", "Seleção múltipla"],
              ["dependencies", "Editar dependências"],
              ["copy", "Copiar"],
              ["remove", "Excluir"],
            ] as const
          ).map(([mode, label]) => (
            <button
              role="menuitem"
              key={mode}
              onClick={() => {
                act(mode, menu.row);
                context(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
