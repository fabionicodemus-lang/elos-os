export function invoiceUnitKey(unit: unknown): string;
export function invoiceConversionValues(quantity: number, unitPrice: number, factor: unknown): { quantity: number; unitPrice: number };
export function rememberedInvoiceConversion(mapping: { source_unit_snapshot?: string | null; input_unit_snapshot?: string | null; input_conversion_factor?: number | string | null } | null | undefined, sourceUnit: string, targetUnit: string): number | null;
