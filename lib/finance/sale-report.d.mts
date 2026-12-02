import {titleFinancialValues} from './title-balances.mjs';
type Title = Parameters<typeof titleFinancialValues>[0] & {category:string;due_date:string};
export type SaleReportTotals = {base:number;updated:number;correction:number;received:number;remaining:number;overdue:number;cancelledReceived:number;count:number;openCount:number;paidCount:number;partialCount:number;overdueCount:number;cancelledCount:number};
export function buildSaleReport<T extends Title>(receivables:T[],today:string):{rows:{row:T;values:ReturnType<typeof titleFinancialValues>;overdue:boolean;status:string}[];total:SaleReportTotals;groups:(SaleReportTotals&{category:string})[]};
