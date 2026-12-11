export const BILLING_KINDS = { monthly: "Mensalidade", setup: "Implantação", service: "Serviço avulso" } as const;
export function billingMonth(value?: string) {
  const current = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date());
  return value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ? value : current;
}
export function billingPeriod(value: string) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) throw new Error("Competência inválida.");
  return `${value}-01`;
}
export function billingDate(value: string) {
  const parsed = new Date(`${value}T12:00:00Z`);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value) throw new Error("Data inválida.");
  return value;
}
export function billingAmount(value: string, allowZero=false) {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) throw new Error("Informe um valor com até duas casas decimais.");
  const amount = Number(normalized);
  if (amount < 0 || (!allowZero && amount === 0)) throw new Error("Informe um valor maior que zero.");
  return amount;
}
export function billingStatus(row: {status:string;due_date:string;paid_amount:number;amount:number}, today:string) {
  if (row.status==='registered' && Number(row.paid_amount)>0 && Number(row.paid_amount)<Number(row.amount)) return 'Parcial';
  if (row.status==='registered' && row.due_date<today) return 'Vencido';
  return ({draft:'Preparada',registering:'Em registro',registered:'A receber',review:'Em conferência',paid:'Recebida',cancelled:'Cancelada'} as Record<string,string>)[row.status] ?? 'Em conferência';
}
