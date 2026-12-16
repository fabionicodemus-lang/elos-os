import "server-only";
import { pilotScope, validId } from "./pilot.mjs";
import type { resolveActiveWorkspace } from "@/lib/workspace";

type Workspace = Pick<Awaited<ReturnType<typeof resolveActiveWorkspace>>, "supabase" | "companyId" | "projectId">;

export async function clockAccess({ supabase, companyId, projectId }: Workspace) {
  if (!projectId) return null;
  if (process.env.VERCEL_ENV === "production") {
    const { data, error } = await supabase.rpc("hr_clock_pending", { c: companyId, p: projectId });
    if (error || !validId(data)) return null;
    return { scope: { c: companyId, p: projectId, d: String(data) }, manage: false, pending: true };
  }
  const scope = pilotScope();
  if (!scope || scope.c !== companyId || scope.p !== projectId) return null;
  const { data, error } = await supabase.rpc("hr_clock_access", scope);
  if (error || !["view", "manage"].includes(data)) return null;
  return { scope, manage: data === "manage", pending: false };
}
