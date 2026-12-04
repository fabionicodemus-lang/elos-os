import type { Block, Cell, ReportBranding, ReportSpec, TableRow } from "@/lib/reports/spec.mjs";
import { SERIES_COLORS, chartScale, formatValue } from "@/lib/reports/spec.mjs";
import { dateBR } from "@/lib/reports/format.mjs";

/**
 * Official printed report of Elos OS. Hidden on screen; when the user prints,
 * only this document is printed (app/report-print.css). Built from a ReportSpec,
 * the same model the Elos IA turns into a PDF, so every report looks alike.
 * Render it as a direct child of <AppShell> (i.e. inside .elos-module-content).
 */
export function ReportDocument({ spec, branding }: { spec: ReportSpec; branding: ReportBranding }) {
  const page = spec.orientation === "landscape" ? "rp-landscape" : "rp-portrait";
  const footer = [branding.companyName, branding.projectName, spec.title, `Emitido em ${dateBR(branding.issuedOn)}`, "Elos OS"].filter(Boolean).join(" · ");
  const marginFont = "font:7pt var(--font-ibm-plex),sans-serif;color:#8a90a0;vertical-align:top;padding-top:3mm";
  const pageCss = `@page ${page}{@bottom-left{content:${cssString(footer)};${marginFont}}@bottom-right{content:"Página " counter(page) " de " counter(pages);${marginFont}}}`;
  return <div className={`rp-doc ${page}`} data-report-file={spec.fileName}>
    <style dangerouslySetInnerHTML={{ __html: pageCss }} />
    <header className="rp-header">
      <div className="rp-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {branding.companyLogo ? <img src={branding.companyLogo} alt={branding.companyName} /> : <strong>{branding.companyName}</strong>}
      </div>
      <div className="rp-title">
        <span className="rp-kicker">{spec.kicker}</span>
        <h1>{spec.title}</h1>
        {spec.subtitle ? <p>{spec.subtitle}</p> : null}
      </div>
      <div className="rp-logo rp-logo-right">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {branding.projectLogo ? <img src={branding.projectLogo} alt={branding.projectName ?? ""} /> : branding.projectName ? <strong>{branding.projectName}</strong> : null}
      </div>
    </header>
    {spec.position || spec.tag ? <div className="rp-position">
      <span>{spec.position}</span>
      {spec.tag ? <span className={`rp-tag ${spec.tag.tone ?? "ok"}`}>{spec.tag.label}</span> : null}
    </div> : null}
    {spec.blocks.map((block, index) => <ReportBlock key={index} block={block} />)}
  </div>;
}

function cls(...names: (string | false | undefined | null)[]) {
  return names.filter(Boolean).join(" ");
}

function cssString(value: string) {
  return `"${value.replace(/[\\"]/g, "").replace(/[<>\n\r]/g, " ")}"`;
}

function Heading({ title, hint, legend }: { title?: string; hint?: string; legend?: { label: string; tone: string }[] }) {
  if (!title) return null;
  return <h2 className="rp-h2"><span>{title}{hint ? <small>{hint}</small> : null}</span>
    {legend?.length ? <em className="rp-legend">{legend.map(item => <span key={item.label}><i className={item.tone} />{item.label}</span>)}</em> : null}
  </h2>;
}

function ReportBlock({ block }: { block: Block }) {
  switch (block.type) {
    case "fields":
      return <section className="rp-section">
        <Heading title={block.title} />
        <dl className="rp-fields">{block.items.map(item => <div key={item.label}
          className={cls(`span-${item.span ?? 1}`, item.internal && "rp-internal", item.widenWhenInternalHidden && "rp-widen")}>
          <dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
      </section>;
    case "kpis":
      return <section className="rp-section">
        <Heading title={block.title} hint={block.hint} />
        <div className="rp-kpis" style={{ gridTemplateColumns: `repeat(${Math.min(4, block.items.length)}, 1fr)` }}>
          {block.items.map(item => <article key={item.label} className={item.tone}><span>{item.label}</span><strong>{item.value}</strong>{item.note ? <small>{item.note}</small> : null}</article>)}
        </div>
      </section>;
    case "progress": {
      const pct = Math.max(0, Math.min(100, block.pct));
      return <div className="rp-progress">
        <div className="rp-bar"><i className={block.tone ?? "ok"} style={{ width: `${pct.toFixed(1)}%` }} /></div>
        <div className="rp-progress-legend"><span>{block.left}</span>{block.right ? <span>{block.right}</span> : null}</div>
      </div>;
    }
    case "alerts":
      return <div className="rp-alerts" style={{ gridTemplateColumns: `repeat(${block.items.length}, 1fr)` }}>
        {block.items.map(item => <div key={item.label} className={cls("rp-alert", item.tone)}><span>{item.label}</span><strong>{item.value}</strong>{item.note ? <small>{item.note}</small> : null}</div>)}
      </div>;
    case "table":
      return <section className={`rp-section${block.breakBefore ? " rp-break" : ""}`}>
        <Heading title={block.title} hint={block.hint} legend={block.legend} />
        <table className={`rp-table${block.dense ? " dense" : ""}`}>
          {block.columns.some(column => column.width) ? <colgroup>{block.columns.map((column, i) => <col key={i} style={column.width ? { width: `${(column.width * 100).toFixed(1)}%` } : undefined} />)}</colgroup> : null}
          <thead><tr>{block.columns.map((column, i) => <th key={i} className={column.align ?? "left"}>{column.label}</th>)}</tr></thead>
          <tbody>
            {block.rows.map((row, i) => <Row key={row.key ?? i} row={row} columns={block.columns} />)}
            {!block.rows.length ? <tr><td colSpan={block.columns.length} className="rp-empty">{block.empty ?? "Nenhum registro para os filtros selecionados."}</td></tr> : null}
            {block.total ? <tr className="rp-total">{block.total.map((cell, i) => <CellView key={i} cell={cell} align={block.columns[i]?.align} />)}</tr> : null}
          </tbody>
        </table>
      </section>;
    case "bars": {
      const max = Math.max(1, ...block.rows.flatMap(row => row.values.map(Math.abs)));
      return <section className="rp-section">
        <Heading title={block.title} hint={block.hint} />
        {block.series.length > 1 ? <div className="rp-chart-legend">{block.series.map((label, i) => <span key={label}><i style={{ background: SERIES_COLORS[i] }} />{label}</span>)}</div> : null}
        <div className="rp-bars">{block.rows.map(row => <div key={row.label} className="rp-bars-row">
          <span className="rp-bars-label">{row.label}{row.note ? <small>{row.note}</small> : null}</span>
          <span className="rp-bars-tracks">{row.values.map((value, i) => <span key={i} className="rp-bars-track">
            <i style={{ width: `${(Math.abs(value) / max * 100).toFixed(2)}%`, background: value < 0 ? "#b3412f" : SERIES_COLORS[i] }} />
            <b>{formatValue(value, block.format)}</b></span>)}</span>
        </div>)}</div>
      </section>;
    }
    case "columns":
      return <section className="rp-section"><Heading title={block.title} hint={block.hint} /><ColumnsChart block={block} /></section>;
    case "lines":
      return <section className="rp-section"><Heading title={block.title} hint={block.hint} /><LinesChart block={block} /></section>;
    case "notes":
      return block.items.length ? <section className="rp-section rp-notes">
        <Heading title={block.title} />
        <ul>{block.items.map((note, i) => <li key={i}>{note}</li>)}</ul>
      </section> : null;
  }
}

function Row({ row, columns }: { row: TableRow; columns: { align?: string }[] }) {
  if ("group" in row) return <tr className="rp-group"><td colSpan={columns.length}><b>{row.group}</b>{row.note ? <small>{row.note}</small> : null}</td></tr>;
  return <tr className={row.tone}>{row.cells.map((cell, i) => <CellView key={i} cell={cell} align={columns[i]?.align} />)}</tr>;
}

function CellView({ cell, align }: { cell: Cell; align?: string }) {
  if (typeof cell === "string") return <td className={align ?? "left"}>{cell}</td>;
  const content = cell.chip ? <span className={`rp-chip ${cell.tone ?? "open"}`}>{cell.text}</span> : cell.text;
  return <td className={cls(align ?? "left", cell.strong && "b", !cell.chip && cell.tone && `t-${cell.tone}`)}>
    {content}{cell.sub ? <small>{cell.sub}</small> : null}
  </td>;
}

const W = 1000;
function ColumnsChart({ block }: { block: Extract<Block, { type: "columns" }> }) {
  const H = 230, top = 14, bottom = 34, left = 8, plotH = H - top - bottom;
  const scale = chartScale([...block.values.flat(), ...(block.line?.values ?? [])]);
  const n = Math.max(1, block.labels.length), slot = (W - left * 2) / n, groupW = slot * 0.72, barW = groupW / Math.max(1, block.series.length);
  const y = (value: number) => top + scale.y(value, plotH);
  const every = Math.max(1, Math.ceil(n / 18));
  const linePoints = block.line?.values.map((value, i) => `${left + slot * i + slot / 2},${y(value).toFixed(1)}`).join(" ");
  return <>
    <div className="rp-chart-legend">{block.series.map((label, i) => <span key={label}><i style={{ background: SERIES_COLORS[i] }} />{label}</span>)}
      {block.line ? <span><i className="line" />{block.line.label}</span> : null}</div>
    <svg className="rp-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={block.title}>
      <line x1={left} x2={W - left} y1={y(0)} y2={y(0)} stroke="#c9ced8" strokeWidth="1" />
      {block.labels.map((label, i) => <g key={label + i}>
        {block.series.map((_, s) => {
          const value = block.values[s]?.[i] ?? 0, x = left + slot * i + (slot - groupW) / 2 + barW * s;
          return <rect key={s} x={x} y={Math.min(y(value), y(0))} width={Math.max(1, barW - 1)} height={Math.abs(y(value) - y(0))} fill={value < 0 ? "#b3412f" : SERIES_COLORS[s]} />;
        })}
        {i % every === 0 ? <text x={left + slot * i + slot / 2} y={H - 14} textAnchor="middle" className="rp-svg-label">{label}</text> : null}
      </g>)}
      {linePoints ? <polyline points={linePoints} fill="none" stroke="#b07a45" strokeWidth="2.2" strokeDasharray="5 3" /> : null}
    </svg>
    <div className="rp-chart-scale"><span>{formatValue(scale.max, block.format)}</span><span>{formatValue(scale.min, block.format)}</span></div>
  </>;
}

function LinesChart({ block }: { block: Extract<Block, { type: "lines" }> }) {
  const H = 240, top = 12, bottom = 30, left = 8, plotH = H - top - bottom;
  const scale = chartScale(block.values.flat().filter((v): v is number => v != null));
  const n = Math.max(2, block.labels.length), step = (W - left * 2) / (n - 1);
  const y = (value: number) => top + scale.y(value, plotH);
  const every = Math.max(1, Math.ceil(n / 16));
  return <>
    <div className="rp-chart-legend">{block.series.map((label, i) => <span key={label}><i style={{ background: SERIES_COLORS[i] }} />{label}</span>)}</div>
    <svg className="rp-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={block.title}>
      {[0, 0.25, 0.5, 0.75, 1].map(f => <line key={f} x1={left} x2={W - left} y1={top + plotH * f} y2={top + plotH * f} stroke="#eceef2" strokeWidth="1" />)}
      {block.marker ? <g><line x1={left + step * block.marker.index} x2={left + step * block.marker.index} y1={top} y2={top + plotH} stroke="#b07a45" strokeWidth="1.4" strokeDasharray="4 3" />
        <text x={left + step * block.marker.index + 4} y={top + 10} className="rp-svg-label accent">{block.marker.label}</text></g> : null}
      {block.values.map((series, s) => {
        const points = series.map((value, i) => value == null ? null : `${(left + step * i).toFixed(1)},${y(value).toFixed(1)}`).filter(Boolean).join(" ");
        return <polyline key={s} points={points} fill="none" stroke={SERIES_COLORS[s]} strokeWidth={s === 0 ? 2.6 : 2.2} strokeDasharray={s === 0 ? undefined : s === 1 ? undefined : "5 3"} />;
      })}
      {block.labels.map((label, i) => i % every === 0 || i === n - 1 ? <text key={i} x={left + step * i} y={H - 10} textAnchor="middle" className="rp-svg-label">{label}</text> : null)}
    </svg>
    <div className="rp-chart-scale"><span>{formatValue(scale.max, block.format)}</span><span>{formatValue(scale.min, block.format)}</span></div>
  </>;
}

