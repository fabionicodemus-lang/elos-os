import type {PayableSummaryRow,ReceivableSummaryRow} from '../elos-ia/summaries.mjs';
import type {ReportKind} from './catalog.mjs';
export type FinancialReport = {kind:ReportKind;title:string;subtitle:string;party:string|null;period:string;metrics:{label:string;value:string}[];chart:{title:string;series:string[];rows?:{label:string;values:number[]}[]};sections:{title:string;columns:string[];rows:string[][];widths:number[];aligns:string[]}[];notes:string[];summary:Record<string,unknown>;recordCount:number};
export function money(value:number):string;
export function dateBR(value:string|null):string;
export function reportDate(value:unknown):string|null;
export function selectParty<T extends PayableSummaryRow|ReceivableSummaryRow>(rows:T[],search:string|null,incoming:boolean):{rows:T[];label:string|null};
export function buildFinancialReport(args:{kind:ReportKind;today:string;from?:string|null;to?:string|null;party?:string|null;payables?:PayableSummaryRow[];receivables?:ReceivableSummaryRow[];engineeringMonths?:{key:string;engineeringProjected:number}[];engineeringNote?:string|null}):FinancialReport;
