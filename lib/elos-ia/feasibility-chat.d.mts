import type {AgentUsage,AgentToolTrace,ResponsesApiResult} from './agent-loop.mjs';
export const FEASIBILITY_TOOL:'preparar_estudo_viabilidade';
export const FEASIBILITY_TIMEOUT_MS:number;
export function isFeasibilityChecklistQuestion(question:unknown,hasContext?:boolean):boolean;
export function isFeasibilityDocumentFollowup(question:unknown,hasContext?:boolean):boolean;
export function feasibilityChecklist(input:unknown):string;
export function extractFeasibilityOnce(callModel:()=>Promise<ResponsesApiResult>,runTool:(name:string,args:Record<string,unknown>)=>Promise<unknown>):Promise<{text:string;status:'ok';usage:AgentUsage;toolTrace:AgentToolTrace[]}>;
