import type { Block, Cell, ReportBranding, ReportSpec, TableRow } from "@/lib/reports/spec.mjs";
import { SERIES_COLORS, barLabel, chartScale, columnValues, tickLabel } from "@/lib/reports/spec.mjs";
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
  const marginFont = "font:7pt var(--font-ibm-plex),sans-serif;color:#93a6a3;vertical-align:top;padding-top:3mm";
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
    {spec.blocks.map((block, index) => <ReportBlock key={index} block={block} wide={spec.orientation === "landscape"} />)}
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

function ReportBlock({ block, wide }: { block: Block; wide: boolean }) {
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
            <i style={{ width: `${(Math.abs(value) / max * 100).toFixed(2)}%`, background: value < 0 ? "#b8453f" : SERIES_COLORS[i] }} />
            <b>{barLabel(value, block.format, { currency: true })}</b></span>)}</span>
        </div>)}</div>
      </section>;
    }
    case "columns":
      return <section className="rp-section rp-chart"><Heading title={block.title} hint={block.hint} /><ColumnsChart block={block} wide={wide} /></section>;
    case "lines":
      return <section className="rp-section rp-chart"><Heading title={block.title} hint={block.hint} /><LinesChart block={block} wide={wide} /></section>;
    case "photos":
      return block.items.length ? <section className="rp-section">
        <Heading title={block.title} hint={block.hint} />
        <div className="rp-photos">{block.items.map((photo, i) => <figure key={i}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt={photo.caption ?? ""} />{photo.caption ? <figcaption>{photo.caption}</figcaption> : null}
        </figure>)}</div>
      </section> : null;
    case "signatures":
      return <div className="rp-signatures" style={{ gridTemplateColumns: `repeat(${block.items.length}, 1fr)` }}>
        {block.items.map(item => <div key={item.label}><b>{item.label}</b>{item.detail ? <small>{item.detail}</small> : null}</div>)}
      </div>;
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

function axisLabels(n: number, max: number) {
  const every = Math.max(1, Math.ceil(n / max));
  return (i: number) => i % every === 0 ? true : i === n - 1 && (n - 1) % every >= every * 0.6;
}

/** Value on top of a bar (below when negative); vertical when the bar is too narrow for the text. */
function BarValue({ label, cx, edge, negative, alert, barW }: { label: string; cx: number; edge: number; negative: boolean; alert: boolean; barW: number }) {
  const cls = alert ? "rp-svg-value neg" : "rp-svg-value";
  if (label.length * 7.4 <= barW + 4) return <text x={cx} y={negative ? edge + 13 : edge - 4} textAnchor="middle" className={cls}>{label}</text>;
  const ty = negative ? edge + 4 : edge - 4;
  return <text x={cx} y={ty} transform={`rotate(-90 ${cx} ${ty})`} dy="4.3" textAnchor={negative ? "end" : "start"} className={cls}>{label}</text>;
}

function ColumnsChart({ block, wide }: { block: Extract<Block, { type: "columns" }>; wide: boolean }) {
  const W = wide ? 1400 : 1000, H = 250, top = 10, bottom = 30, left = 74, right = 8, plotH = H - top - bottom, plotW = W - left - right;
  const scale = chartScale(columnValues(block));
  const n = Math.max(1, block.labels.length), slot = plotW / n, groupW = slot * 0.72, barW = groupW / Math.max(1, block.series.length);
  const y = (value: number) => top + scale.y(value, plotH);
  const show = axisLabels(n, wide ? 26 : 18);
  const linePoints = block.line?.values.map((value, i) => `${left + slot * i + slot / 2},${y(value).toFixed(1)}`).join(" ");
  return <>
    <div className="rp-chart-legend">{block.series.map((label, i) => <span key={label}><i style={{ background: SERIES_COLORS[i] }} />{label}</span>)}
      {block.line ? <span><i className="line" />{block.line.label}</span> : null}</div>
    <svg className="rp-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={block.title}>
      {scale.ticks.map(t => <g key={t}><line x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#b6c6c3" : "#edf1f1"} strokeWidth="1" />
        <text x={left - 6} y={y(t) + 4} textAnchor="end" className="rp-svg-label">{tickLabel(t, block.format)}</text></g>)}
      {block.labels.map((label, i) => <g key={label + i}>
        {block.series.map((_, s) => {
          const value = block.values[s]?.[i] ?? 0, x = left + slot * i + (slot - groupW) / 2 + barW * s;
          return <g key={s}>
            <rect x={x} y={Math.min(y(value), y(0))} width={Math.max(1, barW - 1)} height={Math.abs(y(value) - y(0))} fill={value < 0 && s === 0 ? "#b8453f" : SERIES_COLORS[s]} />
            {value !== 0 ? <BarValue label={barLabel(value, block.format)} cx={x + (barW - 1) / 2} edge={y(value)} negative={value < 0} alert={value < 0 && s === 0} barW={barW} /> : null}
          </g>;
        })}
        {show(i) ? <text x={left + slot * i + slot / 2} y={H - 10} textAnchor="middle" className="rp-svg-label">{label}</text> : null}
      </g>)}
      {linePoints ? <polyline points={linePoints} fill="none" stroke="#16211f" strokeWidth="2.2" strokeDasharray="5 3" /> : null}
    </svg>
  </>;
}

function LinesChart({ block, wide }: { block: Extract<Block, { type: "lines" }>; wide: boolean }) {
  const W = wide ? 1400 : 1000, H = 250, top = 12, bottom = 30, left = 62, right = 16, plotH = H - top - bottom, plotW = W - left - right;
  const scale = chartScale(block.values.flat().filter((v): v is number => v != null), { percent: block.format === "percent" });
  const n = Math.max(2, block.labels.length), step = plotW / (n - 1);
  const y = (value: number) => top + scale.y(value, plotH);
  const show = axisLabels(n, wide ? 22 : 16);
  return <>
    <div className="rp-chart-legend">{block.series.map((label, i) => <span key={label}><i style={{ background: SERIES_COLORS[i] }} />{label}</span>)}</div>
    <svg className="rp-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={block.title}>
      {scale.ticks.map(t => <g key={t}><line x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke="#edf1f1" strokeWidth="1" />
        <text x={left - 6} y={y(t) + 4} textAnchor="end" className="rp-svg-label">{tickLabel(t, block.format)}</text></g>)}
      {block.marker ? <g><line x1={left + step * block.marker.index} x2={left + step * block.marker.index} y1={top} y2={top + plotH} stroke="#16211f" strokeWidth="1.4" strokeDasharray="4 3" />
        <text x={left + step * block.marker.index + 4} y={top + 12} className="rp-svg-label accent">{block.marker.label}</text></g> : null}
      {block.values.map((series, s) => {
        const points = series.map((value, i) => value == null ? null : `${(left + step * i).toFixed(1)},${y(value).toFixed(1)}`).filter(Boolean).join(" ");
        return <polyline key={s} points={points} fill="none" stroke={SERIES_COLORS[s]} strokeWidth={s === 0 ? 2.6 : 2.2} strokeDasharray={s >= 2 ? "5 3" : undefined} />;
      })}
      {block.labels.map((label, i) => show(i) ? <text key={i} x={left + step * i} y={H - 10} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="rp-svg-label">{label}</text> : null)}
    </svg>
  </>;
}
