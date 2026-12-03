import { titleFinancialTimeline, titleFinancialValues } from '../finance/title-balances.mjs';
import { REPORTS, normalize } from './catalog.mjs';

export const money = value => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dateBR = value => value ? value.slice(0, 10).split('-').reverse().join('/') : '-';
const sum = values => values.reduce((n, v) => n + Math.round(Number(v) * 100), 0) / 100;
const days = (a, b) => Math.max(0, Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000));
const category = { entry: 'Entrada', monthly: 'Mensal', reinforcement: 'Reforço', keys: 'Chaves', post_keys: 'Pós-chaves', other: 'Outra' };
const titleRow = r => ({ id:r.id, amount:r.amount ?? 0, adjusted_amount:r.adjustedAmount, paid_amount:r.paidAmount, status:r.status, due_date:r.dueDate });
export function reportDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) throw Error('Informe uma data válida no formato AAAA-MM-DD.');
  return value;
}
// Match an entity, not a substring across many customers. IDs keep homonyms apart.
export function selectParty(rows, search, incoming) {
  if (!search) return { rows, label:null };
  const wanted = normalize(search), field = incoming ? 'client' : 'supplier', idField = incoming ? 'clientId' : 'supplierId';
  const entities = new Map(rows.map(r => [r[idField] ?? r[field], r[field] ?? 'Sem identificação']));
  const exact = [...entities].filter(([id, name]) => id === search || normalize(name) === wanted);
  const matches = exact.length ? exact : [...entities].filter(([, name]) => normalize(name).includes(wanted));
  if (matches.length !== 1) throw Error(matches.length ? `Há mais de um cadastro correspondente: ${matches.slice(0, 6).map(([id, n]) => `${n} (${id})`).join('; ')}. Informe o cadastro exato.` : 'Não localizei esse cliente/fornecedor nos títulos desta seleção. Confira o nome e a obra.');
  return { rows: rows.filter(r => (r[idField] ?? r[field]) === matches[0][0]), label:matches[0][1] };
}

export function buildFinancialReport({ kind, today, from=null, to=null, party=null, payables=[], receivables=[], engineeringMonths=[], engineeringNote=null }) {
  if (!Object.hasOwn(REPORTS, kind)) throw Error('Tipo de relatório inválido.');
  from = reportDate(from); to = reportDate(to);
  if (from && to && from > to) throw Error('A data inicial deve ser anterior à data final.');
  const overdue = kind.startsWith('inadimplencia');
  const cash = kind === 'fluxo_de_caixa';
  const realized = kind === 'recebimentos' || kind === 'pagamentos';
  const incoming = !['pagamentos', 'contas_a_pagar'].includes(kind);
  if (kind === 'inadimplencia_cliente' && !party) throw Error('Informe o cliente do relatório individual.');
  if (kind === 'inadimplencia' && party) kind = 'inadimplencia_cliente';
  if (cash && party) throw Error('O fluxo de caixa usa a obra ou a empresa; para um cliente/fornecedor, solicite recebimentos ou pagamentos.');
  if (realized) to = to && to < today ? to : today;
  if (cash && !from && !to) { from = today.slice(0, 7) + '-01'; const end=new Date(`${from}T12:00:00Z`); end.setUTCMonth(end.getUTCMonth()+12); end.setUTCDate(0); to=end.toISOString().slice(0,10); }
  if (from && to && from > to) throw Error('O período solicitado não contém movimentos realizados até hoje.');
  const within = date => Boolean(date) && (!from || date >= from) && (!to || date <= to);
  const selected = selectParty(incoming ? receivables : payables, party, incoming);
  const report = { kind, ...REPORTS[kind], party:selected.label, period: `${from ? dateBR(from) : 'Desde o início'} até ${to ? dateBR(to) : 'último vencimento cadastrado'}`, metrics:[], chart:{title:'',series:[]}, sections:[], notes:[], summary:{}, recordCount:0 };
  const section = (title, columns, rows, widths, aligns=[]) => ({ title, columns, rows, widths, aligns });
  const metric = (label, value) => ({label,value:String(value)});
  const partyLabel=incoming?'Cliente':'Fornecedor';
  const filterNote = party ? `Filtro: ${selected.label}.` : incoming?'Todos os clientes da seleção.':'Todos os fornecedores da seleção.';

  if (overdue || (!realized && !cash)) {
    const rows = selected.rows.map(r => ({...r, ...titleFinancialValues(titleRow(r))})).filter(r => r.remaining > 0 && within(r.dueDate) && (!overdue || r.dueDate < today)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.id.localeCompare(b.id));
    const balance = sum(rows.map(r=>r.remaining)), late = rows.filter(r=>r.dueDate < today), lateTotal = sum(late.map(r=>r.remaining));
    const groups = new Map();
    for (const r of rows) { const name = (incoming ? r.client : r.supplier) || 'Sem identificação', id = (incoming ? r.clientId : r.supplierId) || name;
      const g = groups.get(id) ?? {name,units:new Set(),projects:new Set(),count:0,amounts:[],delay:0};
      if (r.unit) g.units.add(r.unit); if (r.projectName) g.projects.add(r.projectName); g.count++; g.amounts.push(r.remaining); g.delay=Math.max(g.delay,days(today,r.dueDate)); groups.set(id,g);
    }
    const ranked = [...groups.values()].map(g=>({...g,total:sum(g.amounts)})).sort((a,b)=>b.total-a.total);
    const aging = [{label:'1 a 30 dias',min:1,max:30},{label:'31 a 60 dias',min:31,max:60},{label:'61 a 90 dias',min:61,max:90},{label:'Mais de 90 dias',min:91,max:Infinity}].map(g=>({label:g.label,values:[sum(late.filter(r=>{const d=days(today,r.dueDate);return d>=g.min&&d<=g.max;}).map(r=>r.remaining))]}));
    report.period = `Posição em ${dateBR(today)}${from || to ? ` | Vencimentos: ${from?dateBR(from):'início'} a ${to?dateBR(to):'fim'}`:''}`;
    report.metrics=[metric(overdue?'Saldo vencido':'Saldo em aberto',money(balance)),metric('Parcelas',rows.length),metric(incoming?'Clientes':'Fornecedores',ranked.length),metric(overdue?'Maior atraso':'Total vencido',overdue?`${Math.max(0,...ranked.map(g=>g.delay))} dias`:money(lateTotal))];
    report.chart={title:'Envelhecimento dos saldos vencidos',series:['Saldo vencido'],rows:aging};
    if (kind !== 'inadimplencia_cliente') report.sections.push(section(incoming?'Resumo por cliente':'Resumo por fornecedor',[partyLabel,'Obras / unidades','Parcelas','Saldo aberto','Atraso máx.'],ranked.map(g=>[g.name,[...g.projects,...g.units].join(' · '),String(g.count),money(g.total),`${g.delay} dias`]),[.27,.27,.10,.22,.14],['left','left','right','right','right']));
    report.sections.push(section(overdue?'Detalhamento de todas as parcelas vencidas':'Agenda completa de parcelas em aberto',[`${partyLabel} e obra`,incoming?'Parcela / unidade':'Documento / parcela','Vencimento','Atualizado','Pago','Saldo'],rows.map(r=>[[(incoming?r.client:r.supplier)||'Sem identificação',r.projectName].filter(Boolean).join(' · '),incoming?`${category[r.category]??r.category} ${r.sequenceNumber??''}/${r.sequenceTotal??''} · ${r.unit??'-'}`:[r.document,r.installment].filter(Boolean).join(' · ')||'-',dateBR(r.dueDate),money(r.updated),money(r.paid),money(r.remaining)]),[.25,.19,.12,.15,.14,.15],['left','left','left','right','right','right']));
    report.notes=[filterNote,'Saldos atuais: valor atualizado cadastrado (inclui a correção já registrada) menos recebimentos/pagamentos líquidos. Títulos cancelados ou quitados não compõem o saldo aberto.','Os filtros de datas se aplicam ao vencimento. A posição de inadimplência é a de hoje; não é uma reconstrução do saldo em uma data histórica.'];
    report.summary={saldo_em_aberto:balance,saldo_vencido:lateTotal,parcelas:rows.length,pessoas:ranked.length,maiores_saldos:ranked.slice(0,5).map(g=>({nome:g.name,saldo:g.total}))}; report.recordCount=rows.length;
  } else {
    let incomplete=0, missingDates=0; const entries=[];
    for (const [source, direction] of (cash?[[receivables,'in'],[payables,'out']]:[[selected.rows,incoming?'in':'out']])) for(const r of source) {
      const timeline=titleFinancialTimeline(titleRow(r),r.paymentEvents??[]);
      if (!timeline.history_complete) incomplete++;
      else if (!timeline.history_dates_complete) missingDates++;
      for(const e of timeline.entries) {
        if(e.situation==='realized'&&e.date>today)continue;
        if(realized&&e.situation!=='realized')continue;
        entries.push({...e,direction,party:(direction==='in'?r.client:r.supplier)||'Sem identificação',project:r.projectName||'-',reference:direction==='in'?`${r.unit??'-'} · ${category[r.category]??r.category} ${r.sequenceNumber??''}/${r.sequenceTotal??''}`:[r.document,r.installment].filter(Boolean).join(' · ')||'-'});
      }
    }
    if(incomplete)report.notes.push(`${incomplete} título(s) com histórico por data divergente do líquido pago: os movimentos desses títulos não foram somados. O relatório é parcial para realizado; confira os históricos no sistema.`);
    if(missingDates)report.notes.push(`${missingDates} título(s) com data de baixa/estorno incompleta. A distribuição mensal desses títulos exige conferência.`);
    const filtered=entries.filter(e=>within(e.date)).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    const buckets=new Map();
    const bucket=key=>{if(!buckets.has(key))buckets.set(key,{key,received:[],paid:[],receivable:[],payable:[],engineering:[]});return buckets.get(key);};
    for(const e of filtered)bucket(e.date.slice(0,7))[e.direction==='in'?(e.situation==='realized'?'received':'receivable'):(e.situation==='realized'?'paid':'payable')].push(e.amount);
    if(cash)for(const m of engineeringMonths){const end=new Date(`${m.key}-01T12:00:00Z`);end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);const date=end.toISOString().slice(0,10);if(within(date))bucket(m.key).engineering.push(m.engineeringProjected);}
    const months=[...buckets.values()].sort((a,b)=>a.key.localeCompare(b.key)).map(b=>({key:b.key,received:sum(b.received),paid:sum(b.paid),receivable:sum(b.receivable),payable:sum(b.payable),engineering:sum(b.engineering)}));
    const total=key=>sum(months.map(m=>m[key]));
    if(cash){
      const opening=sum(entries.filter(e=>from&&e.date<from).map(e=>e.direction==='in'?e.amount:-e.amount))-sum(engineeringMonths.filter(m=>from&&m.key<from.slice(0,7)).map(m=>m.engineeringProjected));
      let accumulated=opening; for(const m of months){m.balance=sum([m.received,m.receivable,-m.paid,-m.payable,-m.engineering]);accumulated=sum([accumulated,m.balance]);m.accumulated=accumulated;}
      report.metrics=[metric('Entradas realizadas',money(total('received'))),metric('Saídas realizadas',money(total('paid'))),metric('Saldo inicial do fluxo',money(opening)),metric('Saldo final projetado',money(accumulated))];
      report.chart={title:'Entradas e saídas realizadas por mês',series:['Recebido','Pago'],rows:months.map(m=>({label:m.key.slice(5)+'/'+m.key.slice(0,4),values:[m.received,m.paid]}))};
      report.sections.push(section('Fluxo mensal completo',['Mês','Recebido','Pago','A receber','A pagar','Engenharia','Acumulado'],months.map(m=>[m.key.slice(5)+'/'+m.key.slice(0,4),...['received','paid','receivable','payable','engineering','accumulated'].map(k=>money(m[k]))]),[.10,.15,.15,.15,.15,.15,.15],['left','right','right','right','right','right','right']));
      report.summary={recebido:total('received'),pago:total('paid'),a_receber:total('receivable'),a_pagar:total('payable'),projecao_engenharia:total('engineering'),saldo_inicial:opening,saldo_final:accumulated};
      report.notes.push(engineeringNote||'Projeção da Engenharia não incluída.','Saldo do fluxo não é saldo bancário. O acumulado inclui o histórico anterior ao período, os títulos em aberto no vencimento original e a projeção da Engenharia indicada. A projeção mensal da Engenharia é posicionada no último dia do mês.');
    }else{
      const totalNet=sum(filtered.map(e=>e.amount)), gross=sum(filtered.filter(e=>e.amount>0).map(e=>e.amount)), reversals=Math.abs(sum(filtered.filter(e=>e.amount<0).map(e=>e.amount)));
      report.metrics=[metric(incoming?'Recebido líquido':'Pago líquido',money(totalNet)),metric('Baixas registradas',money(gross)),metric('Estornos',money(reversals)),metric('Movimentos',filtered.length)];
      report.chart={title:incoming?'Recebimentos líquidos por mês':'Pagamentos líquidos por mês',series:[incoming?'Recebido':'Pago'],rows:months.map(m=>({label:m.key.slice(5)+'/'+m.key.slice(0,4),values:[incoming?m.received:m.paid]}))};
      report.sections.push(section('Evolução mensal completa',['Mês',incoming?'Recebido líquido':'Pago líquido'],months.map(m=>[m.key.slice(5)+'/'+m.key.slice(0,4),money(incoming?m.received:m.paid)]),[.45,.55],['left','right']));
      report.summary={liquido:totalNet,baixas:gross,estornos:reversals,movimentos:filtered.length,primeiro_movimento:filtered[0]?.date??null,ultimo_movimento:filtered.at(-1)?.date??null};
      report.notes.push(filterNote,'Regime de caixa: baixas parciais e estornos são distribuídos pelas datas do histórico financeiro, sem lançar todo o valor na última baixa. Só são considerados movimentos registrados no Elos OS.');
    }
    report.sections.push(section(cash?'Movimentos e vencimentos do período':'Detalhamento de todos os movimentos',['Data',cash?'Cliente / fornecedor e obra':`${partyLabel} e obra`,'Referência','Situação / conta','Valor'],filtered.map(e=>[dateBR(e.date),`${e.party} · ${e.project}`,e.reference,`${e.situation==='forecast'?'Previsto':e.kind==='reversal'?'Estorno':'Realizado'} · ${e.account_name||'Conta não informada'}`,`${cash?(e.direction==='in'?'Entrada ':'Saída '):''}${money(e.amount)}`]),[.12,.28,.18,.22,.20],['left','left','left','left','right']));
    report.recordCount=filtered.length;
    report.summary.meses=months.slice(0,72).map(m=>({mes:m.key,recebido:m.received,pago:m.paid,...(cash?{saldo_acumulado:m.accumulated}:{})}));
    if(months.length>72)report.summary.aviso='Resumo da conversa limitado a 72 meses; PDF contém todo o período.';
    const coverage=filtered.filter(e=>e.situation==='realized');
    if(coverage.length)report.notes.push(`Histórico por data disponível nesta seleção: ${dateBR(coverage[0].date)} a ${dateBR(coverage.at(-1).date)}. Isto não comprova cobertura desde o início da obra.`);
  }
  if(report.recordCount>20000)throw Error('O relatório excede 20.000 registros. Divida por obra ou período para gerar o detalhamento completo.');
  if(!report.recordCount)report.notes.unshift('Nenhum registro encontrado para os filtros informados.');
  return report;
}
