"use client";

export function SalePrintButton({disabled=false}:{disabled?:boolean}) {
  return <button type="button" className="elos-button" disabled={disabled} onClick={()=>window.print()}>Imprimir relatório / PDF</button>;
}
