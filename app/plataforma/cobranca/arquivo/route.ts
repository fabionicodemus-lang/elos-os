import { requireBillingOwner } from "@/lib/platform-admin";
import { createAuthAdminClient } from "@/lib/supabase/admin";
import { codes, type Ticket } from "@/lib/platform-billing-sicredi";
import { bankSession, verifiedMovement } from "@/lib/platform-billing-online";
import { boletoPdf } from "@/lib/platform-billing-boleto";

export async function GET(request:Request) {
  const {supabase,userId}=await requireBillingOwner();
  const params=new URL(request.url).searchParams;
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  const unavailable=()=>new Response("Documento indisponível. Confira o registro e a situação da cobrança.",{status:409,headers});
  const batch=params.get("batch");
  if(batch) {
    const {data}=await createAuthAdminClient().from("platform_billing_files").select("file_name,body").eq("id",batch).eq("created_by",userId).maybeSingle();
    if(!data || !/^\d{5}[1-9OND]\d{2}\.\d{3}$/.test(data.file_name)) return unavailable();
    return new Response(data.body,{headers:{...headers,"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="'+data.file_name+'"'}});
  }
  const {data}=await supabase.from("platform_billing_invoices").select("bank_ticket,bank_channel,bank_identifier,amount,payer_document,due_date")
    .eq("id",params.get("invoice")??"").eq("status","registered").eq("paid_amount",0).maybeSingle();
  const t:Ticket=data?.bank_ticket;
  if(!t||t.number!==data?.bank_identifier||t.payer_document!==data.payer_document||t.due_date!==data.due_date||Number(t.amount)!==Number(data.amount)) return unavailable();
  try {
    const expected=codes(t);
    let bytes:Uint8Array;
    if(data.bank_channel==="api") {
      const session=await bankSession(t.agreement);
      const movement=verifiedMovement(t,await session.lookup(t),expected,new Date().toISOString().slice(0,10));
      if(movement.code!=="02") return unavailable();
      bytes=await session.pdf(expected.line);
    } else if(data.bank_channel==="cnab") {
      bytes=await boletoPdf(t,expected.line,expected.barcode);
    } else return unavailable();
    return new Response(new Uint8Array(bytes),{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":'attachment; filename="Boleto-Elos-'+t.number+'.pdf"'}});
  } catch {return unavailable();}
}
