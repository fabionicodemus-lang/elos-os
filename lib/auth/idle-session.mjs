export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const IDLE_WARNING_MS = 2 * 60 * 1000;
export const IDLE_SYNC_MS = 15 * 1000;

// The server owns the deadline. Browser time only draws a countdown and can
// request a check; it can never revoke a session or renew another tab's deadline.
// performance.now is monotonic, unlike the workstation clock. No localStorage
// timestamp/expired marker is used as evidence for signing out.
/** @param {{ sync: (activity: boolean) => Promise<{status: string, remaining_ms?: number, reason?: string}>, onState?: (state: {remaining: number, warning: boolean, locked: boolean, unavailable: boolean}) => void, onExpire?: (reason?: string) => void, onChanged?: () => void, now?: () => number }} options */
export function createIdleSession({ sync, onState = () => {}, onExpire = () => {}, onChanged = () => {}, now = () => performance.now() }) {
  let deadline = null, lastRequest = -Infinity, lastActivity = -Infinity;
  let pendingActivity = false, inFlight = false, disposed = false, ended = false;
  let unavailable = false;
  function emit() {
    if (disposed) return;
    const remaining = deadline === null ? 0 : Math.max(0, deadline - now());
    onState({ remaining, warning: !ended && remaining > 0 && remaining <= IDLE_WARNING_MS,
      locked: ended || deadline === null || remaining === 0, unavailable });
  }
  async function request() {
    if (disposed || ended || inFlight) return;
    inFlight = true;
    const activity = pendingActivity;
    pendingActivity = false;
    const started = now();
    lastRequest = started;
    if (activity) lastActivity = started;
    try {
      const result = await sync(activity);
      if (disposed) return;
      if (result.status === 'active' && Number.isFinite(result.remaining_ms) && result.remaining_ms > 0 && result.remaining_ms <= IDLE_TIMEOUT_MS) {
        deadline = started + result.remaining_ms;
        unavailable = false;
      } else if (result.status === 'expired') {
        ended = true;
        onExpire(result.reason);
      } else if (result.status === 'changed') {
        ended = true;
        onChanged();
      } else {
        unavailable = true;
        pendingActivity ||= activity;
      }
    } catch {
      if (!disposed) { unavailable = true; pendingActivity ||= activity; }
    } finally {
      inFlight = false;
      emit();
    }
  }
  return {
    check(force = false) {
      emit();
      // Focus/reload/polling only check. They never send activity.
      if (force || now() - lastRequest >= IDLE_SYNC_MS || (pendingActivity && deadline !== null && deadline - now() <= IDLE_WARNING_MS && now() - lastRequest >= 1000)) return request();
    },
    activity(force = false) {
      if (disposed || ended) return;
      pendingActivity = true;
      // Flush promptly near the deadline; coalesce pointer movement otherwise.
      const throttle = deadline !== null && deadline - now() <= IDLE_WARNING_MS ? 1000 : IDLE_SYNC_MS;
      if (force || now() - lastActivity >= throttle) return request();
    },
    dispose() { disposed = true; pendingActivity = false; },
  };
}

// Read only a stable session namespace; authentication stays with Supabase.
export function idleSessionId(accessToken) {
  try {
    const encoded = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = JSON.parse(atob(encoded)).session_id;
    return typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id) ? id : null;
  } catch { return null; }
}
