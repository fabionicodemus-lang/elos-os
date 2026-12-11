"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function loginUrl(message: string, type: "error" | "success" = "error", extra?: Record<string, string>) {
  const params = new URLSearchParams({ [type]: message, ...(extra ?? {}) });
  return `/login?${params.toString()}`;
}

function cleanUrlCandidate(value: string | null | undefined) {
  const cleaned = value?.trim();

  if (!cleaned) {
    return undefined;
  }

  const hasWrappingQuotes =
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"));

  return hasWrappingQuotes ? cleaned.slice(1, -1).trim() : cleaned;
}

async function getEmailRedirectTo(next = "/dashboard") {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host?.startsWith("localhost") ? "http" : "https");

  const candidates = [
    cleanUrlCandidate(process.env.NEXT_PUBLIC_SITE_URL),
    cleanUrlCandidate(requestHeaders.get("origin")),
    host ? `${protocol}://${host}` : undefined,
    process.env.VERCEL_URL
      ? `https://${cleanUrlCandidate(process.env.VERCEL_URL)}`
      : undefined,
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    try {
      const siteUrl = new URL(candidate);

      if (!["https:", "http:"].includes(siteUrl.protocol)) {
        continue;
      }

      const confirmUrl = new URL("/auth/confirm", siteUrl.origin);
      confirmUrl.searchParams.set("next", next);
      return confirmUrl.toString();
    } catch {
      // Tenta o próximo endereço disponível.
    }
  }

  return undefined;
}

function friendlySignupError(message: string) {
  const normalized = message.toLowerCase();

  if (normalized.includes("invalid path specified")) {
    return "Não foi possível concluir o cadastro por causa da configuração do endereço. Atualize a página e tente novamente.";
  }

  if (normalized.includes("already registered")) {
    return "Este e-mail já possui cadastro. Use o botão Entrar.";
  }

  if (normalized.includes("password")) {
    return "A senha não atende aos requisitos de segurança do Supabase.";
  }

  return "Não foi possível criar o acesso. Verifique os dados e tente novamente.";
}

export async function login(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    redirect(loginUrl("Informe o e-mail e a senha."));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect(loginUrl("E-mail ou senha inválidos."));
  }

  const { data: platformAdmin } = await supabase.rpc("is_platform_admin");
  redirect(platformAdmin === true ? "/plataforma/ambientes" : "/dashboard");
}

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();

  if (!email) {
    redirect(loginUrl("Informe seu e-mail para recuperar a senha."));
  }

  const emailRedirectTo = await getEmailRedirectTo("/login?recovery=1");
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    ...(emailRedirectTo ? { redirectTo: emailRedirectTo } : {}),
  });

  if (error) {
    redirect(loginUrl("Não foi possível enviar o e-mail de recuperação. Tente novamente."));
  }

  redirect(
    loginUrl(
      "Enviamos um link para redefinir sua senha. Abra o e-mail e siga o link.",
      "success",
    ),
  );
}

export async function updatePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirmation = String(formData.get("confirmation") ?? "");

  if (password.length < 8) {
    redirect(loginUrl("A nova senha precisa ter pelo menos 8 caracteres.", "error", { recovery: "1" }));
  }

  if (password !== confirmation) {
    redirect(loginUrl("As senhas não conferem.", "error", { recovery: "1" }));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) {
    redirect(loginUrl("O link de recuperação expirou ou é inválido. Solicite outro."));
  }

  const { error: updateError } = await supabase.auth.updateUser({ password });

  if (updateError) {
    redirect(loginUrl("Não foi possível alterar a senha. Solicite um novo link."));
  }

  await supabase.auth.signOut();
  redirect("/crm-elos?senha=alterada");
}

export async function signup(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || password.length < 8) {
    redirect(loginUrl("Use um e-mail válido e uma senha com pelo menos 8 caracteres."));
  }

  const emailRedirectTo = await getEmailRedirectTo();
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    ...(emailRedirectTo
      ? {
          options: {
            emailRedirectTo,
          },
        }
      : {}),
  });

  if (error) {
    redirect(loginUrl(friendlySignupError(error.message)));
  }

  redirect(
    loginUrl(
      "Cadastro criado. Verifique seu e-mail para confirmar o acesso.",
      "success",
    ),
  );
}
