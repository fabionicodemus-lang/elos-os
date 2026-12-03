import type {FinancialReport} from './financial.mjs';
export function renderFinancialPdf(report:FinancialReport,branding:{companyName:string;scope:string;companyLogo:string|null;projectLogo:string|null;generatedAt:string}):Promise<{bytes:Uint8Array;pages:number}>;
