import { REPORTS, REPORT_BUCKET, type ReportKind, type ReportCard } from '@/lib/reports/catalog.mjs';
import { buildFinancialReport, reportDate } from '@/lib/reports/financial.mjs';
import { renderFinancialPdf } from '@/lib/reports/pdf.mjs';
import { logoDataUrl } from '@/lib/branding/logo.mjs';
import { loadPayables, loadReceivables, loadForecast, resolveProject, type ElosIaToolContext } from './tools';

export const REPORT_TOOL = 'gerar_relatorio_financeiro';
export const reportInstructions = `Relatórios em PDF:
- Para pedidos de relatório financeiro, chame gerar_relatorio_financeiro. Ela consulta a base completa, calcula os valores, aplica as logos cadastradas e gera um PDF real. Não peça ao usuário para imprimir a conversa, não invente links e não prometa um anexo sem retorno pdf_gerado=true.
- Escolha o modelo adequado: inadimplencia (todos os clientes da seleção), inadimplencia_cliente, recebimentos (realizados), pagamentos (realizados), fluxo_de_caixa, contas_a_receber ou contas_a_pagar (saldos abertos).
- Preserve obra, cliente/fornecedor e período pedidos, inclusive em "gere isso em PDF". Todos os clientes de uma obra não significa todas as obras: use obra="todas" somente quando solicitado. Se houver ambiguidade de cliente ou obra, pergunte antes de gerar.
- Quando houver PDF, mantenha a conclusão e os principais números na conversa. O sistema exibe um cartão para abrir/baixar. Explique os avisos de cobertura e de histórico parcial; não afirme que uma base incompleta cobre toda a obra. O PDF contém o detalhamento integral dos filtros, mesmo quando o resumo da conversa é compacto.
- Não afirme que foi enviado por email ou WhatsApp. Pedidos fora dos modelos disponíveis devem usar as consultas e telas oficiais; não atribua um PDF financeiro a outro assunto.`;
export function reportToolSchemas(enabled:boolean) {
  if(!enabled)return [];
  return [{type:'function' as const,name:REPORT_TOOL,description:'Gera e salva um PDF financeiro completo, visual e com logos, consultando dados reais e permissões. Retorna resumo e cartão para baixar. Não altera lançamentos financeiros.',strict:true,parameters:{type:'object',additionalProperties:false,properties:{
    tipo:{type:'string',enum:Object.keys(REPORTS)},
    obra:{type:['string','null'],description:'Nome/código da obra; null usa a selecionada; "todas" consolida a empresa.'},
    pessoa:{type:['string','null'],description:'Nome exato ou ID de um cliente/fornecedor; null inclui todos. Obrigatório para inadimplencia_cliente. Para fluxo_de_caixa use null.'},
    de:{type:['string','null'],description:'Início AAAA-MM-DD; null desde o início. Fluxo sem período usa os próximos 12 meses.'},
    ate:{type:['string','null'],description:'Fim AAAA-MM-DD. Recebimentos/pagamentos sem fim incluem até hoje. Inadimplência é sempre posição atual, com datas filtrando vencimentos.'},
  },required:['tipo','obra','pessoa','de','ate']}}];
}

type Context=ElosIaToolContext & {userId:string;companyName:string};
export async function generateFinancialReport(context:Context,args:Record<string,unknown>,cards:ReportCard[]) {
  const kind=args.tipo as ReportKind;
  if(!Object.hasOwn(REPORTS,kind))throw Error('Tipo de relatório inválido.');
  if(!REPORTS[kind].permissions.every(context.can))throw Error('Você não tem permissão para consultar os dados deste relatório.');
  const from=reportDate(args.de),to=reportDate(args.ate);
  if(from&&to&&from>to)throw Error('A data inicial deve ser anterior à data final.');
  const scope=resolveProject(context,args.obra,true),projectId=scope.project?.id??null;
  const party=typeof args.pessoa==='string'?args.pessoa.trim().slice(0,200)||null:null;
  const cacheKey=`report:${JSON.stringify([kind,projectId,party,from,to])}`;
  const cached=context.cache.get(cacheKey);if(cached)return cached;
  const pending=(async()=>{
    const cash=kind==='fluxo_de_caixa',outgoing=kind==='pagamentos'||kind==='contas_a_pagar';
    const canForecast=cash&&projectId&&['schedule.view','budgets.view','payables.view','execution.contracts.view','execution.measurements.view'].every(context.can);
    const [payables,receivables,forecast,company,project]=await Promise.all([
      cash||outgoing?loadPayables(context,projectId):Promise.resolve([]),
      cash||!outgoing?loadReceivables(context,projectId):Promise.resolve([]),
      canForecast?loadForecast(context,projectId):Promise.resolve(null),
      context.supabase.from('companies').select('name,report_logo_png').eq('id',context.companyId).single(),
      projectId?context.supabase.from('projects').select('name,report_logo_png').eq('company_id',context.companyId).eq('id',projectId).single():Promise.resolve({data:null,error:null}),
    ]);
    if(company.error||project.error)throw Error('Não foi possível carregar a identificação e as logos do relatório. Tente novamente.');
    const engineering=forecast&&!forecast.errors.length?forecast.forecast:null;
    const report=buildFinancialReport({kind,today:context.today,from,to,party,payables,receivables,engineeringMonths:engineering?.months.map(m=>({key:m.key,engineeringProjected:m.engineeringProjected}))??[],engineeringNote:engineering?'Projeção da Engenharia incluída: contratos ainda não faturados e saldo a comprometer do orçamento.':!projectId?'Projeção da Engenharia não incluída na visão consolidada da empresa.':!canForecast?'Projeção da Engenharia não incluída: permissões insuficientes.':'Projeção da Engenharia indisponível: confira o cronograma, orçamento e acesso aos dados.'});
    const generatedAt=new Date().toISOString();
    const pdf=await renderFinancialPdf(report,{companyName:company.data?.name??context.companyName,scope:scope.label,companyLogo:logoDataUrl(company.data?.report_logo_png),projectLogo:projectId?logoDataUrl(project.data?.report_logo_png):null,generatedAt});
    if(pdf.bytes.length>15*1024*1024)throw Error('O PDF excede 15 MB. Divida o relatório por período ou obra.');
    const path=`${context.companyId}/${context.userId}/${crypto.randomUUID()}/report-${report.kind}-${projectId??'all'}.pdf`;
    const saved=await context.supabase.storage.from(REPORT_BUCKET).upload(path,pdf.bytes,{contentType:'application/pdf',upsert:false});
    if(saved.error)throw Error('Não foi possível salvar o PDF. Tente novamente; nenhum lançamento financeiro foi alterado.');
    const card:ReportCard={path,title:report.title,scope:scope.label,period:report.period,generatedAt,pages:pdf.pages,bytes:pdf.bytes.length};cards.push(card);
    return {pdf_gerado:true,titulo:report.title,obra:scope.label,pessoa:report.party,periodo:report.period,paginas:pdf.pages,registros:report.recordCount,indicadores:report.metrics,resumo:report.summary,avisos:report.notes,cartao:'PDF disponível no cartão abaixo da resposta.'};
  })();
  context.cache.set(cacheKey,pending);
  try{return await pending;}catch(error){context.cache.delete(cacheKey);throw error;}
}
