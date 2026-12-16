import { drawingKey, path as drawingsPath } from "@/app/engenharia/projetos/common";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function loginRedirect(request: Request, message: string, drawing: string) {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", message);
  if (drawing) url.searchParams.set("prancha", drawing);
  return NextResponse.redirect(url, 303);
}

export async function POST(request: Request) {
  const formData = await request.formData();
  const drawing = drawingKey(formData.get("prancha"));
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return loginRedirect(request, "Informe o e-mail e a senha.", drawing);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return loginRedirect(request, "E-mail ou senha inválidos.", drawing);
  }

  if (drawing) return NextResponse.redirect(new URL(drawingsPath + "?prancha=" + drawing, request.url), 303);
  const { data: platformAdmin } = await supabase.rpc("is_platform_admin");
  return NextResponse.redirect(new URL(platformAdmin === true ? "/plataforma/ambientes" : "/dashboard", request.url), 303);
}
