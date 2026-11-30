"use server";

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseConfig } from "@/lib/supabase/config";

export async function syncSessionActivity(expectedSessionId: string, activity = false) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  // Transient Auth/network failures must not destroy a valid session.
  if (error || !data?.claims) return { status: "unavailable" as const };
  if (data.claims.session_id !== expectedSessionId) return { status: "changed" as const };
  const state = await supabase.rpc("sync_app_session_activity", { p_activity: activity === true });
  if (state.error || !state.data) return { status: "unavailable" as const };
  if (state.data.status === "active" && Number.isFinite(state.data.remaining_ms)) {
    return { status: "active" as const, remaining_ms: Number(state.data.remaining_ms) };
  }
  if (state.data.status !== "expired") return { status: "unavailable" as const };
  // Only a server-confirmed deadline/revocation may clear credentials. The RPC
  // serializes activity/checks for this JWT session, across all browser tabs.
  await supabase.auth.signOut({ scope: "local" });
  const store = await cookies();
  const { url } = getSupabaseConfig();
  const authCookie = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  for (const cookie of store.getAll()) {
    if (cookie.name === authCookie || cookie.name.startsWith(`${authCookie}.`) || cookie.name === `${authCookie}-code-verifier`) {
      store.delete(cookie.name);
    }
  }
  store.delete("elos_company_id");
  store.delete("elos_project_id");
  return { status: "expired" as const, reason: state.data.reason === "idle" ? "idle" : "revoked" };
}

// Compatibility for already-open tabs from the previous deployment. They must
// consult the server too; an obsolete local timestamp cannot revoke a session.
export async function logoutInactiveSession(expectedSessionId: string) {
  const result = await syncSessionActivity(expectedSessionId);
  if (result.status === "unavailable") throw new Error("Não foi possível verificar a sessão. Tente novamente.");
  return result.status === "expired" ? "expired" : "changed";
}
