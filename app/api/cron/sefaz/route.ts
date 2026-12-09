import { timingSafeEqual } from "node:crypto";
import { createAuthAdminClient } from "@/lib/supabase/admin";
import { runSefazSync } from "@/lib/sefaz/sync";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = new TextEncoder().encode(request.headers.get("authorization") ?? "");
  const expected = new TextEncoder().encode(`Bearer ${secret ?? ""}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.VERCEL_ENV !== "production") return Response.json({ status: "disabled" });
  const db = createAuthAdminClient();
  const due = await db.from("finance_sefaz_connections").select("id").eq("auto_sync", true).eq("environment", "production").neq("status", "inactive").lte("next_sync_at", new Date().toISOString()).order("next_sync_at").limit(3);
  if (due.error) return Response.json({ error: "Consulta indisponível" }, { status: 503 });
  let completed = 0, failed = 0;
  for (const row of due.data ?? []) {
    try { const result = await runSefazSync(db, row.id); if (!result.skipped) completed++; }
    catch { failed++; }
  }
  return Response.json({ completed, failed }, { headers: { "Cache-Control": "no-store" } });
}
