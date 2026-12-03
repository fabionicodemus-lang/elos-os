import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveElosIaAccess } from '@/lib/elos-ia/server';
import { parseReportPath, REPORTS, REPORT_BUCKET } from '@/lib/reports/catalog.mjs';

export const runtime='nodejs';
export const maxDuration=60;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
export async function GET(request:NextRequest) {
  const path=request.nextUrl.searchParams.get('path'),report=parseReportPath(path);
  if(!report)return NextResponse.json({error:'Relatório inválido.'},{status:400,headers});
  const client=await createClient();
  const auth=await client.auth.getClaims();
  if(auth.error||!auth.data?.claims?.sub)return NextResponse.json({error:'Entre novamente para acessar o relatório.'},{status:401,headers});
  const access=await resolveElosIaAccess(),{workspace}=access;
  if(!access.allowed||workspace.companyId!==report.companyId||workspace.userId!==report.userId||!REPORTS[report.kind].permissions.every(access.can))return NextResponse.json({error:'Sem acesso a este relatório na empresa atual.'},{status:403,headers});
  if(report.projectId){
    const project=await workspace.supabase.from('projects').select('id').eq('company_id',workspace.companyId).eq('id',report.projectId).maybeSingle();
    if(project.error||!project.data)return NextResponse.json({error:'Sem acesso ao empreendimento deste relatório.'},{status:403,headers});
  }
  const file=await workspace.supabase.storage.from(REPORT_BUCKET).download(path!);
  if(file.error||!file.data)return NextResponse.json({error:'PDF indisponível. Peça à IA para gerar novamente.'},{status:404,headers});
  return new Response(await file.data.arrayBuffer(),{headers:{...headers,'content-type':'application/pdf','content-disposition':`${request.nextUrl.searchParams.get('download')==='1'?'attachment':'inline'}; filename="elos-${report.kind}.pdf"`}});
}
