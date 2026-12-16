"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";
import { idPattern, external, path } from "./common";

export async function saveDrawing(form: FormData) {
  const { supabase,companyId,projectId } = await requireCompanyPermission("drawings.view");
  const get = (name:string) => String(form.get(name) ?? "").trim();
  if (!projectId || projectId!==get("project") || companyId!==get("company")) redirect(path+"?error=scope");
  const op=get("op");
  const sheet=get("sheet"), design=get("design");
  const back = path+"?"+(idPattern.test(sheet) ? "prancha="+sheet+"&" :
    idPattern.test(design) ? "design="+design+"&" : "tab=designs&");
  const args: Record<string, string|string[]> = {};
  for (const key of ["name","discipline","designer","folder","design","code","title","due","sheet","issue","initial","link","changes","reason"]) {
    args[key]=get(key);
  }
  for (const key of ["link","folder"]) {
    if (!get(key)) continue;
    const url = external(get(key));
    if (!url) redirect(back+"error=link");
    args[key]=url.href;
  }
  if (op==="send") args.recipients=form.getAll("recipients").map(String);
  const {data,error}=await supabase.rpc("drawing_command",{c:companyId,p:projectId,op,args});
  if (error || !data) {
    const key=error?.message || "";
    const code = ["denied","recipient","reason","pending","reused_link","stale"].includes(key) ?
      key : error?.code==="23505" ? "duplicate" : "invalid";
    redirect(back+"error="+code);
  }
  revalidatePath(path,"layout");
  redirect(path+"?"+(op==="design" ? "design=" : "prancha=")+data);
}
