export type EobraSaleDetails = {
  number: string;
  capturedAt: string;
  fields: Array<{ label: string; value: string }>;
  tables: Array<{ title: string; headers: string[]; rows: string[][] }>;
};
export function readEobraSaleDetails(raw: unknown): EobraSaleDetails | null;
