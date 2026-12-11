import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims) redirect("/login");
  const { data: platformAdmin } = await supabase.rpc("is_platform_admin");
  redirect(platformAdmin === true ? "/plataforma/ambientes" : "/dashboard");
}
