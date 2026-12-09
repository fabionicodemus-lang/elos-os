import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as physicalCurve from '../../lib/dashboard-physical-curve.mjs';
import * as stages from '../../lib/dashboard-stages.mjs';
import * as balances from '../../lib/finance/title-balances.mjs';
const require = createRequire(import.meta.url);

function load(path, mocks) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const loadedModule = {exports:{}};
  new Function('require','module','exports',code)(name => name in mocks ? mocks[name] : require(name),loadedModule,loadedModule.exports);
  return loadedModule.exports;
}

async function dashboard(fail) {
  const calls = [];
  const rows = {
    company_memberships:[{company_id:'company',companies:{id:'company',name:'AR'},roles:{id:'role',key:'admin'}}],
    projects:[{id:'project',company_id:'company',name:'Paradise'}],
    units:[{id:'unit',status:'available',list_price:100}],
  };
  const supabase = {
    auth:{getClaims:async()=>({data:{claims:{sub:'user'}}})},
    from(table) {
      const q = { then(resolve){return Promise.resolve({data:rows[table]??[],error:null}).then(resolve);} };
      for (const method of ['select','eq','neq','in','order','limit','lte','range','is']) q[method]=()=>q;
      return q;
    },
    rpc:async()=>({data:{},error:null}),
  };
  const history = new Map([['receivable:title',[{title_kind:'receivable',title_id:'title',occurred_on:'2026-12-01',amount:123,kind:'payment'}]]]);
  const finance = {
    loadCompleteFinanceRows:async()=>({data:[],error:null}),
    async loadTitlePaymentHistory(input) { calls.push(input); if(fail) throw new Error('canceling statement due to statement timeout'); return history; },
  };
  const loader = load('../../app/dashboard/payment-history.ts',{'@/lib/finance/payment-history':finance});
  const components = Object.fromEntries(['BudgetSummary','CashFlowChart','CommercialSummary','CriticalPoints','ModelCard','ModelKpi','PhysicalCurve','StageProgress'].map(name=>[name,name]));
  components.compactDashboardMoney = String;
  const page = load('../../app/dashboard/model-dashboard.tsx',{
    '@/lib/finance/title-balances.mjs':balances,
    '@/lib/dashboard-physical-curve.mjs':physicalCurve,
    '@/lib/dashboard-stages.mjs':stages,
    '@/lib/finance/payment-history':finance,
    './payment-history':loader,
    './budget-data':{loadDashboardBudget:async()=>({data:null,unavailable:false})},
    'next/link':{default:'Link',__esModule:true},
    'next/headers':{cookies:async()=>({get:()=>null})},
    'next/navigation':{redirect:()=>{throw new Error('unexpected redirect');}},
    '@/components/app-shell':{AppShell:'AppShell'},
    '@/lib/supabase-pagination':{fetchAllRows:async read=>read(0,999)},
    '@/lib/supabase/server':{createClient:async()=>supabase},
    './actions':{}, './dashboard-model-components':components,
    '@/components/report/report-print-button':{ReportPrintButton:'ReportPrintButton'},
    './dashboard-report':{DashboardReport:'DashboardReport'},
    '@/lib/reports/branding':{loadReportBranding:async()=>({})},
    '@/lib/reports/format.mjs':{reportFileName:()=> 'dashboard'},
    '../dashboard-model.css':{},
  });
  const tree=await page.default({searchParams:Promise.resolve({})});
  const nodes=[];
  function visit(node) {
    if(Array.isArray(node)) return node.forEach(visit);
    if(!node || typeof node!=='object') return;
    nodes.push(node); visit(node.props?.children);
  }
  visit(tree);
  return {nodes,calls,history};
}

test('timeout do histórico mantém dashboard, avisa indisponibilidade e omite gráfico/PDF em vez de fabricar zeros',async t=>{
  t.mock.method(console,'error',()=>{});
  const {nodes,calls}=await dashboard(true);
  assert.ok(nodes.some(n=>n.type==='AppShell'));
  assert.ok(nodes.some(n=>n.type==='CommercialSummary'));
  assert.ok(nodes.some(n=>n.props?.role==='status' && String(n.props.children).includes('temporariamente indisponível')));
  assert.equal(nodes.some(n=>n.type==='CashFlowChart'),false);
  const report=nodes.find(n=>n.type==='DashboardReport').props.input;
  assert.equal(report.cashMonths,null);
  assert.ok(report.risks.some(r=>r.id==='financial-history-unavailable'));
  assert.equal(calls.length,1);
  assert.equal(calls[0].companyId,'company'); assert.equal(calls[0].projectId,'project');
});

test('histórico disponível mantém gráfico e relatório, sem aviso de indisponibilidade',async()=>{
  const {nodes}=await dashboard(false);
  assert.ok(nodes.some(n=>n.type==='CashFlowChart'));
  const report=nodes.find(n=>n.type==='DashboardReport').props.input;
  assert.equal(report.cashMonths.length,9);
  assert.equal(report.risks.some(r=>r.id==='financial-history-unavailable'),false);
});
