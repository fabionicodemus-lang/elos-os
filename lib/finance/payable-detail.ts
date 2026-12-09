import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "../supabase-pagination";
import { loadTitlePaymentHistory } from "./payment-history";
import {
  titleFinancialTimeline,
  titleFinancialValues,
  type FinancialPaymentEvent,
} from "./title-balances.mjs";

type RecordRow = Record<string, unknown>;
type Field = { label: string; value: string };
export type PayableDocument = {
  id: string;
  kind: string;
  reference: string;
  date: string | null;
  total: number;
  href: string | null;
  notes: string | null;
  items: {
    description: string;
    quantity: number;
    unit: string;
    amount: number;
  }[];
};
export type PayableDetail = {
  identification: Field[];
  amounts: Field[];
  origin: Field[];
  notes: string | null;
  documents: PayableDocument[];
  allocations: { id: string; code: string; name: string; amount: number }[];
  payments: FinancialPaymentEvent[];
  paid: number;
  warnings: string[];
};
const text = (value: unknown) => (value == null ? "" : String(value));
const num = (value: unknown) => Number(value ?? 0);
const money = (value: unknown) =>
  num(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (value: unknown) =>
  text(value).slice(0, 10).split("-").reverse().join("/") || "—";
const timestamp = (value: unknown) =>
  value
    ? new Date(text(value)).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      })
    : "—";
const one = (value: unknown): RecordRow =>
  ((Array.isArray(value) ? value[0] : value) as RecordRow) ?? {};
const field = (label: string, value: unknown): Field => ({
  label,
  value: text(value) || "Não informado",
});
const sourceNames: Record<string, string> = {
  elos_os: "Elos OS",
  elos_import: "Importação para o Elos OS",
  elos_hr: "Folha de pagamento",
  koper_flow: "Koper · Flow",
  koper_alma: "Koper · Alma",
  koper_bossa: "Koper · Bossa",
  eobra: "eObra",
  manual: "Lançamento manual",
};
const originNames: Record<string, string> = {
  manual: "Lançamento manual",
  manual_invoice: "Nota manual",
  xml: "Nota fiscal eletrônica (XML)",
  measurement: "Medição de contrato",
  historical_import: "Importação histórica",
  hr_payroll: "Folha de pagamento",
  import: "Importação",
  imported: "Importação",
};

/** Read-only detail, always scoped to the authenticated company and selected project. */
export async function loadPayableDetail(
  supabase: SupabaseClient,
  companyId: string,
  projectId: string | null,
  payableId: string,
): Promise<PayableDetail> {
  let query = supabase
    .from("payables")
    .select(
      "id,project_id,document,fiscal_class,payment_method,due_date,amount,adjusted_amount,status,installment_label,notes,paid_at,paid_amount,paid_account_name,origin,source_system,source_id,source_category,beneficiary_name,beneficiary_tax_id,installment_interest_amount,correction_amount,late_fee_amount,other_accrual_amount,discount_amount,created_at,updated_at,suppliers(legal_name,trade_name,tax_id),projects(name,code)",
    )
    .eq("company_id", companyId)
    .eq("id", payableId);
  if (projectId) query = query.eq("project_id", projectId);
  const found = await query.maybeSingle();
  if (found.error)
    throw new Error(
      "Não foi possível carregar este lançamento. Tente novamente.",
    );
  if (!found.data)
    throw new Error(
      "Lançamento não encontrado na empresa e obra selecionadas.",
    );
  const p = found.data;
  const warnings: string[] = [];
  const base = (table: string, columns: string) => {
    const q = supabase.from(table).select(columns).eq("company_id", companyId);
    return p.project_id
      ? q.eq("project_id", p.project_id)
      : q.is("project_id", null);
  };
  const read = async (
    table: string,
    columns: string,
    key: string,
    ids: string[],
    label: string,
  ): Promise<RecordRow[]> => {
    if (!ids.length) return [];
    const result = await fetchAllRows<RecordRow>(async (from, to) => {
      const { data, error } = await base(table, columns)
        .in(key, [...new Set(ids)])
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as unknown as RecordRow[], error };
    });
    if (result.error) {
      warnings.push(
        `Não foi possível carregar ${label}. Atualize os detalhes para tentar novamente.`,
      );
      return [];
    }
    return result.data;
  };
  const [
    manualLinks,
    electronicLinks,
    directMeasurements,
    taxes,
    allocations,
    history,
  ] = await Promise.all([
    read(
      "finance_manual_invoice_installments",
      "id,invoice_id",
      "payable_id",
      [payableId],
      "o vínculo com notas manuais",
    ),
    read(
      "finance_electronic_invoice_installments",
      "id,invoice_id",
      "payable_id",
      [payableId],
      "o vínculo com notas eletrônicas",
    ),
    read(
      "execution_contract_measurements",
      "id,contract_id,measurement_number,period_end,gross_amount,notes",
      "payable_id",
      [payableId],
      "as medições",
    ),
    read(
      "finance_tax_obligations",
      "id,manual_invoice_id,reference,document_number,competence_date,total_amount,notes",
      "payable_id",
      [payableId],
      "os impostos",
    ),
    read(
      "payable_cost_allocations",
      "id,allocation_amount,wbs_code_snapshot,service_name_snapshot,engineering_services(code,description)",
      "payable_id",
      [payableId],
      "os centros de custo",
    ),
    loadTitlePaymentHistory({
      supabase,
      companyId,
      projectId: p.project_id,
      titleKind: "payable",
      titleIds: [payableId],
    }).catch(() => {
      warnings.push(
        "Não foi possível carregar o histórico de pagamentos. Atualize os detalhes para tentar novamente.",
      );
      return new Map<string, FinancialPaymentEvent[]>();
    }),
  ]);
  const ids = (rows: RecordRow[], key: string) =>
    rows.map((row) => text(row[key])).filter(Boolean);
  const [manual, electronic] = await Promise.all([
    read(
      "finance_manual_invoices",
      "id,registry_number,document_number,issue_date,gross_amount,notes,measurement_id,contract_id,material_receipt_id",
      "id",
      [...ids(manualLinks, "invoice_id"), ...ids(taxes, "manual_invoice_id")],
      "as notas manuais",
    ),
    read(
      "finance_electronic_invoices",
      "id,registry_number,invoice_number,issue_date,invoice_total,operation_nature,order_id,receipt_id",
      "id",
      ids(electronicLinks, "invoice_id"),
      "as notas eletrônicas",
    ),
  ]);
  const [manualItems, electronicItems, linkedMeasurements, receipts] =
    await Promise.all([
      read(
        "finance_manual_invoice_items",
        "id,invoice_id,description,service_code,service_name,quantity,unit_snapshot,total_amount",
        "invoice_id",
        ids(manual, "id"),
        "os itens das notas manuais",
      ),
      read(
        "finance_electronic_invoice_items",
        "id,invoice_id,description,quantity,unit_snapshot,total_amount",
        "invoice_id",
        ids(electronic, "id"),
        "os itens das notas eletrônicas",
      ),
      read(
        "execution_contract_measurements",
        "id,contract_id,measurement_number,period_end,gross_amount,notes",
        "id",
        ids(manual, "measurement_id"),
        "as medições vinculadas às notas",
      ),
      read(
        "procurement_material_receipts",
        "id,order_id,receipt_number,receipt_date,invoice_amount,notes",
        "id",
        [
          ...ids(manual, "material_receipt_id"),
          ...ids(electronic, "receipt_id"),
        ],
        "os recebimentos de materiais",
      ),
    ]);
  const measurements = [
    ...new Map(
      [...directMeasurements, ...linkedMeasurements].map((row) => [
        row.id,
        row,
      ]),
    ).values(),
  ];
  const [orders, contracts] = await Promise.all([
    read(
      "procurement_purchase_orders",
      "id,order_number,issue_date,total_amount,notes",
      "id",
      [...ids(electronic, "order_id"), ...ids(receipts, "order_id")],
      "os pedidos",
    ),
    read(
      "execution_service_contracts",
      "id,contract_number,title,signed_date,current_value,notes",
      "id",
      [...ids(manual, "contract_id"), ...ids(measurements, "contract_id")],
      "os contratos",
    ),
  ]);
  const href = (path: string, key: string, id: unknown) =>
    projectId ? `${path}?${key}=${encodeURIComponent(text(id))}` : null;
  const documents: PayableDocument[] = [];
  const add = (
    rows: RecordRow[],
    kind: string,
    reference: string,
    dateKey: string,
    amountKey: string,
    path?: string,
    param?: string,
    items: RecordRow[] = [],
  ) => {
    for (const row of rows)
      documents.push({
        id: `${kind}:${row.id}`,
        kind,
        reference:
          [row.registry_number, row[reference]]
            .filter(Boolean)
            .map(text)
            .join(" · ") || text(row.id),
        date: text(row[dateKey]) || null,
        total: num(row[amountKey]),
        href: path && param ? href(path, param, row.id) : null,
        notes: text(row.notes || row.operation_nature || row.title) || null,
        items: items
          .filter((item) => item.invoice_id === row.id)
          .map((item) => ({
            description: text(item.description || item.service_name),
            quantity: num(item.quantity),
            unit: text(item.unit_snapshot),
            amount: num(item.total_amount),
          })),
      });
  };
  add(
    manual,
    "Nota manual",
    "document_number",
    "issue_date",
    "gross_amount",
    "/financeiro/notas-manuais",
    "invoice",
    manualItems,
  );
  add(
    electronic,
    "Nota eletrônica",
    "invoice_number",
    "issue_date",
    "invoice_total",
    "/financeiro/notas-eletronicas",
    "invoice",
    electronicItems,
  );
  add(
    measurements,
    "Medição",
    "measurement_number",
    "period_end",
    "gross_amount",
  );
  add(
    contracts,
    "Contrato",
    "contract_number",
    "signed_date",
    "current_value",
    "/execucao/contratos-servicos",
    "contract",
  );
  add(
    orders,
    "Pedido de compra",
    "order_number",
    "issue_date",
    "total_amount",
    "/suprimentos/pedidos-compras",
    "order",
  );
  add(
    receipts,
    "Recebimento de materiais",
    "receipt_number",
    "receipt_date",
    "invoice_amount",
  );
  add(taxes, "Imposto", "reference", "competence_date", "total_amount");
  const payments = (history.get(`payable:${payableId}`) ?? []).sort(
    (a, b) =>
      a.occurred_on.localeCompare(b.occurred_on) ||
      a.event_id.localeCompare(b.event_id),
  );
  const timeline = titleFinancialTimeline(p, payments);
  if (!timeline.history_complete)
    warnings.push(
      "O histórico detalhado não confere integralmente com o total pago do título. O valor pago abaixo segue o financeiro; as ocorrências disponíveis são exibidas para conferência.",
    );
  if (!timeline.history_dates_complete)
    warnings.push(
      "Parte do histórico importado não tem todas as datas de baixa confirmadas.",
    );
  const values = titleFinancialValues(p),
    supplier = one(p.suppliers),
    project = one(p.projects);
  return {
    identification: [
      field(
        "Favorecido",
        p.beneficiary_name || supplier.trade_name || supplier.legal_name,
      ),
      field("Razão social", supplier.legal_name),
      field("CPF / CNPJ", p.beneficiary_tax_id || supplier.tax_id),
      field(
        "Empreendimento",
        [project.code, project.name].filter(Boolean).join(" · "),
      ),
      field("Documento", p.document),
      field("Parcela", p.installment_label),
      field("Vencimento", date(p.due_date)),
      field(
        "Situação",
        p.status === "paid"
          ? "Pago"
          : p.status === "cancelled"
            ? "Cancelado"
            : values.partial
              ? "Parcialmente pago"
              : "Em aberto",
      ),
      field("Classe fiscal", p.fiscal_class),
      field("Forma de pagamento", p.payment_method),
    ],
    amounts: [
      field("Valor original", money(values.original)),
      field("Juros da parcela", money(p.installment_interest_amount)),
      field("Correção", money(p.correction_amount)),
      field("Multa", money(p.late_fee_amount)),
      field("Outros acréscimos", money(p.other_accrual_amount)),
      field("Desconto", money(p.discount_amount)),
      field("Valor atualizado", money(values.updated)),
      field("Pago", money(values.paid)),
      field("Saldo exigível", money(values.remaining)),
      ...(p.status === "cancelled"
        ? [field("Saldo histórico", money(values.historical_balance))]
        : []),
      field(
        "Data de pagamento registrada",
        p.paid_at ? date(p.paid_at) : "Não informado",
      ),
      field("Conta de pagamento", p.paid_account_name),
    ],
    origin: [
      field(
        "Sistema de origem",
        sourceNames[p.source_system] || p.source_system,
      ),
      field("Origem do lançamento", originNames[p.origin] || p.origin),
      field("Categoria na origem", p.source_category),
      field("Referência na origem", p.source_id),
      field("Criado em", timestamp(p.created_at)),
      field("Atualizado em", timestamp(p.updated_at)),
      field("Identificador do lançamento", p.id),
    ],
    notes: p.notes,
    documents,
    allocations: allocations.map((row) => ({
      id: text(row.id),
      code: text(one(row.engineering_services).code || row.wbs_code_snapshot),
      name:
        text(
          one(row.engineering_services).description ||
            row.service_name_snapshot,
        ) || "Sem serviço identificado",
      amount: num(row.allocation_amount),
    })),
    payments,
    paid: values.paid,
    warnings,
  };
}
