export type BudgetGroup = {code:string;name:string;parent_code:string;notes:string};
export type BudgetRow = {code:string;description:string;unit:string;group_code:string;quantity:number|null;material_unit_cost:number|null;labor_unit_cost:number|null;equipment_unit_cost:number|null;other_unit_cost:number|null;unit_price:number|null;document_total:number|null;notes:string;source:string};
export type BudgetDraft = {code:string;name:string;version:string;reference_date:string;area_m2:number|null;bdi_percentage:number|null;notes:string;groups:BudgetGroup[];items:BudgetRow[]};
export function normalizeBudgetDraft(raw?:unknown):BudgetDraft;
export function budgetItemUnitCost(row:BudgetRow):number|null;
export function budgetDraftIssues(data:BudgetDraft):{errors:string[];warnings:string[]};
