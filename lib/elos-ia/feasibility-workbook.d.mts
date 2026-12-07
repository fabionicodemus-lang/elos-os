export const MAX_FEASIBILITY_WORKBOOK_CHARS: number;
export function isFeasibilitySpreadsheet(name:unknown):boolean;
export type FeasibilityWorkbook = {structuredStudy:null|{data:Record<string,unknown>|null;error:string|null};fileName:string;sheets:{name:string;hidden:boolean;rows:number;cells:number}[];cellCount:number;missingFormulas:number;tooLarge:boolean;looksLikeStudy:boolean;multipleScenarios:boolean;text:string;candidates:{section:string;key:string;value:number;label:string;source:string}[][]};
export function readFeasibilityWorkbook(bytes:Uint8Array,fileName:string):FeasibilityWorkbook;
export function enrichFeasibilityFromWorkbook(args:Record<string,unknown>,workbook:FeasibilityWorkbook):Record<string,unknown>;
