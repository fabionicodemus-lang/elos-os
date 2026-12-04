"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Print mode (?imprimir=1): the page rendered its <ReportDocument> with every
 * record of the current filters. Opens the print dialog once, suggests the PDF
 * name through document.title and then returns to the normal URL.
 * With &visualizar=1 it only shows the A4 report on screen (no dialog).
 */
export function ReportAutoPrint({ fileName, returnHref }: { fileName: string; returnHref: string }) {
  const router = useRouter();
  useEffect(() => {
    const root = document.documentElement;
    if (new URLSearchParams(window.location.search).get("visualizar") === "1") {
      root.setAttribute("data-rp-preview", "");
      return () => root.removeAttribute("data-rp-preview");
    }
    const previousTitle = document.title;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      document.title = previousTitle;
      router.replace(returnHref, { scroll: false });
    };
    window.addEventListener("afterprint", finish, { once: true });
    const timer = window.setTimeout(() => {
      document.title = fileName;
      window.print();
    }, 350);
    return () => { window.clearTimeout(timer); window.removeEventListener("afterprint", finish); };
  }, [fileName, returnHref, router]);
  return null;
}
