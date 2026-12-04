export const PRINT_PARAM: string;
export function isPrintMode(params: Record<string, unknown> | null | undefined): boolean;
export function reportHref(path: string, params: Record<string, unknown> | null | undefined, print?: boolean): string;
