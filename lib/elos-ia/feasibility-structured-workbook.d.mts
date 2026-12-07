import type {WorkBook} from 'xlsx';
export function readStructuredFeasibilityWorkbook(book:WorkBook):null|{data:Record<string,unknown>|null;error:string|null};
export function structuredFeasibilityTarget(question:unknown,studyName:unknown,projects:{id:string;name:string;code:string|null}[],activeProjectId:string|null):{obra:string}|null;
