"use client";
import { useFormStatus } from "react-dom";
import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
export function SefazSubmit({ children, pending, disabled = false }: { children: ReactNode; pending: string; disabled?: boolean }) {
  const status = useFormStatus();
  return <button className="elos-button primary" type="submit" disabled={disabled || status.pending}>{status.pending ? pending : children}</button>;
}

export function SefazRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
