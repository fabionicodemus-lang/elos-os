"use server";

import { notFound, redirect } from "next/navigation";
import { resolveActiveWorkspace } from "@/lib/workspace";
import { clockAccess } from "@/lib/attendance/access";
import { validId, validNumber } from "@/lib/attendance/pilot.mjs";

export async function changeLink(form: FormData) {
  const workspace = await resolveActiveWorkspace();
  const access = await clockAccess(workspace);
  const employee = String(form.get("employee"));
  const external = String(form.get("external"));
  const mode = form.get("mode");
  if (!access?.manage || access.scope.d !== form.get("device") || !validId(employee) ||
      (mode !== "close" && mode !== "link")) notFound();
  const path = "/rh/ponto?employee=" + employee;
  if (!validNumber(external) || form.get("confirm") !== "yes") redirect(path + "&result=invalid");
  const { error } = await workspace.supabase.rpc("hr_clock_link", {
    ...access.scope, employee, external_user: external, closing: mode === "close",
  });
  redirect(path + "&result=" + (error ? "failed" : mode));
}
