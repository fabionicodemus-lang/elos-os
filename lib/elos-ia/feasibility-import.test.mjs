import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeFeasibilityImport,feasibilityImportWarnings,isFeasibilityImportRequest,resolveFeasibilityImport,feasibilityImportCoverage} from './feasibility-import.mjs';
test('missing values are null and declared totals are not derived from operational data',()=>{
 const p=normalizeFeasibilityImport({study:{name:'Estudo 2023',land_cash_amount:'1.234.567,89',company_id:'attacker',status:'converted'},reported:{vgv:10000000,profit:2000000,total_cost:7000000},unit_types:[{name:'Tipo A',quantity:20}]});
 assert.equal(p.study.land_cash_amount,1234567.89);assert.equal(p.study.tax_rate_pct,null);assert.equal(p.study.status,undefined);assert.equal(p.study.company_id,undefined);assert.equal(p.unit_types[0].barter_units,null);
 assert.ok(feasibilityImportWarnings(p).some(x=>x.includes('difere do lucro')));assert.ok(feasibilityImportWarnings(p).some(x=>x.includes('Tipologias incompletas')));
});
test('explicit zero is preserved; malformed dates and financial values are rejected',()=>{
 assert.equal(normalizeFeasibilityImport({study:{land_cash_amount:0}}).study.land_cash_amount,0);
 for(const input of [{study:{construction_start_date:'2026-02-31'}},{study:{tax_rate_pct:999}},{study:{land_cash_amount:-1}},{unit_types:[{quantity:1.5}]},{study:{land_cash_amount:'não sei'}}])assert.throws(()=>normalizeFeasibilityImport(input));
});
test('document import intent avoids consulting profitability before preparing review',()=>{
 assert.equal(isFeasibilityImportRequest('Esse é o estudo da obra. Lance pra mim',['Viabilidade Econômica.pdf']),true);
 assert.equal(isFeasibilityImportRequest('Importe a viabilidade do empreendimento',['estudo.xlsx']),true);
 assert.equal(isFeasibilityImportRequest('Qual o lucro atual?',['Viabilidade.pdf']),false);
 assert.equal(isFeasibilityImportRequest('Lance a nota fiscal',['nota.pdf']),false);
});

test('unit prices and row totals are usable without inventing absent amounts',()=>{
 const p=resolveFeasibilityImport({unit_types:[{name:'Tipo',quantity:2,private_area_m2:70,sale_price_unit:700000,barter_units:0},{name:'Studio',quantity:72}],construction_areas:[{name:'Garagem',area_m2:200,total_cost:500000},{name:'Cobertura',area_m2:100}]});
 assert.equal(p.unit_types[0].sale_price_m2,10000);assert.equal(p.construction_areas[0].cost_m2,2500);
 assert.equal(p.unit_types[1].sale_price_m2,null);assert.equal(p.construction_areas[1].cost_m2,null);
 assert.deepEqual(feasibilityImportCoverage(p),{unitRows:2,areaRows:2,completeUnits:1,completeAreas:1,pendingUnits:1,pendingAreas:1});
 assert.throws(()=>normalizeFeasibilityImport({unit_types:[{sale_price_unit:-1}]}));
});

import {calculateFeasibility} from '../commercial/feasibility.mjs';
test('unknown prices cannot generate zero-revenue or zero-cost projections',()=>{
 assert.throws(()=>calculateFeasibility({},[{quantity:3,private_area_m2:70,sale_price_m2:null,barter_units:0}]),/Complete/);
 assert.throws(()=>calculateFeasibility({},[],{constructionAreas:[{area_m2:200,cost_m2:null}]}),/Complete/);
});
