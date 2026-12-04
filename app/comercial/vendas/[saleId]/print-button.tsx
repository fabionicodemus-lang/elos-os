"use client";

import { useState } from "react";

/** Prints the A4 client mirror. Commission is internal: printed only when asked. */
export function SalePrintButton({disabled=false}:{disabled?:boolean}) {
  const [withCommission,setWithCommission]=useState(false);
  function print(){
    const root=document.documentElement;
    root.toggleAttribute("data-print-commission",withCommission);
    window.addEventListener("afterprint",()=>root.removeAttribute("data-print-commission"),{once:true});
    window.print();
  }
  return <span className="sale-print-actions">
    <label className="sale-print-option"><input type="checkbox" checked={withCommission} disabled={disabled} onChange={event=>setWithCommission(event.target.checked)}/> Incluir comissão</label>
    <button type="button" className="elos-button" disabled={disabled} onClick={print}>Imprimir relatório / PDF</button>
  </span>;
}
