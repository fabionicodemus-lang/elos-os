export const MAX_LOGO_FILE_BYTES:number;
export const MAX_LOGO_BASE64_CHARS:number;
export function normalizeLogo(file:FormDataEntryValue|null):Promise<string|undefined>;
export function logoDataUrl(value:unknown):string|null;
