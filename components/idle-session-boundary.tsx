"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { createIdleSession, idleSessionId } from "@/lib/auth/idle-session.mjs";
import { syncSessionActivity } from "@/app/login/idle-actions";

export function IdleSessionBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The login/recovery page must not monitor the previous session or issue
  // sign-out requests while the user is creating a new authenticated session.
  // Unmounting also disposes timers/subscriptions from the protected page.
  if (pathname === "/login") return <>{children}</>;
  return <AuthenticatedIdleSessionBoundary>{children}</AuthenticatedIdleSessionBoundary>;
}

function AuthenticatedIdleSessionBoundary({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(false);
  const [warning, setWarning] = useState(false);
  const [remaining, setRemaining] = useState(120);
  const [unavailable, setUnavailable] = useState(false);
  const continueSession = useRef<() => void>(() => {});

  useEffect(() => {
    const supabase = createClient();
    let controller: ReturnType<typeof createIdleSession> | null = null;
    let sessionId: string | null = null;
    let disposed = false;
    function check() {
      void controller?.check(true);
    }
    function activity(event: Event) {
      if (!event.isTrusted) return;
      if (document.visibilityState !== "visible") return;
      void controller?.activity();
    }
    continueSession.current = () => { void controller?.activity(true); };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (disposed) return;
      const id = session ? idleSessionId(session.access_token) : null;
      if (id === sessionId) return; // Refresh/focus events never renew activity.
      if (sessionId) {
        controller?.dispose();
        setLocked(true);
        window.location.replace(id ? "/dashboard" : "/login");
        return;
      }
      sessionId = id;
      controller = null;
      setWarning(false);
      if (!id) return;
      controller = createIdleSession({
        sync: (active: boolean) => syncSessionActivity(id, active),
        onState: (state: { locked: boolean; warning: boolean; remaining: number; unavailable: boolean }) => {
          if (disposed) return;
          setLocked(state.locked); setWarning(state.warning); setUnavailable(state.unavailable);
          setRemaining(Math.ceil(state.remaining / 1000));
        },
        onExpire: (reason?: string) => {
          if (disposed) return;
          void supabase.auth.stopAutoRefresh();
          window.location.replace(reason === "idle" ? "/login?expired=1" : "/login");
        },
        onChanged: () => { if (!disposed) window.location.replace("/dashboard"); },
      });
      // Do not perform another Auth operation inside its state-change callback.
      queueMicrotask(() => { if (!disposed) void controller?.check(true); });
    });
    const events = ["pointerdown", "pointermove", "keydown", "input", "wheel", "touchstart"];
    events.forEach(event => document.addEventListener(event, activity, { capture: true, passive: true }));
    // Focus is a check, never activity: returning after 30 minutes logs out.
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    const interval = setInterval(() => { void controller?.check(); }, 1000);
    return () => {
      disposed = true;
      controller?.dispose();
      subscription.unsubscribe();
      clearInterval(interval);
      events.forEach(event => document.removeEventListener(event, activity, true));
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return <>
    <div hidden={locked} inert={locked}>{children}</div>
    {locked ? <div className="idle-session-overlay" role="alert">
      <section className="idle-session-card"><h2>Verificando sua sessão</h2>
        <p>{unavailable ? "Não foi possível confirmar a conexão. Estamos tentando novamente; sua sessão não será encerrada por esta falha." : "Aguarde enquanto confirmamos sua sessão no servidor."}</p>
      </section>
    </div> : warning ? <aside className="idle-session-warning" role="alert" aria-label="Aviso de inatividade">
      <strong>Sua sessão será encerrada em {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}.</strong>
      <p>Salve o que estiver preenchendo. Alterações não salvas poderão ser perdidas.</p>
      <button className="elos-button" onClick={() => continueSession.current()}>Continuar conectado</button>
    </aside> : null}
  </>;
}
