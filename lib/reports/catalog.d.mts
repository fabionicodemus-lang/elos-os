export type ReportKind = 'inadimplencia'|'inadimplencia_cliente'|'recebimentos'|'pagamentos'|'fluxo_de_caixa'|'contas_a_receber'|'contas_a_pagar';
export type ReportCard = {path:string;title:string;scope:string;period:string;generatedAt:string;pages:number;bytes:number};
export const REPORTS:Record<ReportKind,{title:string;subtitle:string;permissions:string[]}>;
export const REPORT_BUCKET:string;
export function normalize(value:unknown):string;
export function parseReportPath(path:unknown):null|{companyId:string;userId:string;id:string;kind:ReportKind;projectId:string|null};
export function sanitizeReports(value:unknown):ReportCard[];
export function isFinancialReportRequest(question:unknown,history?:unknown):boolean;
