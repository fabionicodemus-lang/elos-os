import { createAuthAdminClient } from "@/lib/supabase/admin";
import { receive } from "@/lib/attendance/receive.mjs";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return receive(request, async (args: Record<string, unknown>) => {
    const { data, error } = await createAuthAdminClient().rpc("hr_clock_receive", args);
    if (error) throw new Error("Falha na gravação");
    return data;
  });
}
