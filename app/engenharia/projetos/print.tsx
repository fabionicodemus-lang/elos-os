"use client";
export function PrintLabel() {
  return <button type="button" className="elos-button" onClick={()=>window.print()}>Imprimir etiqueta</button>;
}
