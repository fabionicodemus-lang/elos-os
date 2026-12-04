import test from 'node:test';import assert from 'node:assert/strict';
import {automaticNativeForm,nativeFormHref} from './native-form-routes.mjs';
const id='e19ce27b-d116-48aa-99b9-65011d510d52';
const action=actionType=>({id,actionType,status:'pending_review',canExecute:true});
test('documents open their native module forms; multiple drafts stay available for selection',()=>{
 for(const [type,path] of Object.entries({commercial_feasibility_import:'/comercial/incorporacao/viabilidade/novo',execution_contract_measurement:'/execucao/medicoes-contratos',commercial_sale_create:'/comercial/vendas/nova',engineering_budget_create:'/engenharia/orcamentos/nova',procurement_supplier_offer:'/suprimentos/orcamentos-materiais'}))assert.equal(automaticNativeForm([action(type)]),`${path}?proposta_ia=${id}`);
 assert.equal(automaticNativeForm([action('commercial_sale_create'),action('commercial_feasibility_import')]),null);
 assert.equal(automaticNativeForm([{...action('commercial_sale_create'),status:'executed'}]),null);
 assert.equal(automaticNativeForm([{...action('commercial_sale_create'),canExecute:false}]),null);
 assert.equal(nativeFormHref({...action('commercial_sale_create'),id:'https://foreign.test'}),null);
 assert.equal(nativeFormHref(action('finance_receivable_receipt')),null);
});
