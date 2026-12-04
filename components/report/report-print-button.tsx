"use client";

import { useState } from "react";

/**
 * "Imprimir relatório / PDF" for any page that renders a <ReportDocument>.
 * Browsers suggest document.title as the PDF file name, so the title is swapped
 * for the report's file name while the print dialog is open.
 * With `href` the button opens the page's print mode (see ReportAutoPrint).
 * `internalLabel` adds an opt-in checkbox for internal data (e.g. commission),
 * which is hidden from the printed document unless checked.
 */
export function ReportPrintButton({ fileName, disabled = false, internalLabel, label = "Imprimir relatório / PDF", href }: {
  fileName: string; disabled?: boolean; internalLabel?: string; label?: string;
  /** Pages whose report needs every record (not only the current page) link to their print mode. */
  href?: string;
}) {
  const [withInternal, setWithInternal] = useState(false);
  if (href) return disabled
    ? <button type="button" className="elos-button" disabled>{label}</button>
    : <a className="elos-button" href={href}>{label}</a>;
  function print() {
    const root = document.documentElement;
    const previousTitle = document.title;
    root.toggleAttribute("data-rp-internal", withInternal);
    document.title = fileName;
    const restore = () => { document.title = previousTitle; root.removeAttribute("data-rp-internal"); };
    window.addEventListener("afterprint", restore, { once: true });
    window.print();
  }
  return <span className="rp-print-actions">
    {internalLabel ? <label className="rp-print-option"><input type="checkbox" checked={withInternal} disabled={disabled} onChange={event => setWithInternal(event.target.checked)} /> {internalLabel}</label> : null}
    <button type="button" className="elos-button" disabled={disabled} onClick={print}>{label}</button>
  </span>;
}
