"use client";
import { useActionState, useMemo, useState, type ReactNode } from "react";
import {
  EXPENSE_CATEGORIES, calculateModel, normalizeModel, parseNumber,
  type FeasibilityModel, type ModelResult,
} from "@/lib/commercial/feasibility-model.mjs";
import { saveFeasibilityModel } from "./model-actions";

type Entity = { id: string; legal_name: string; trade_name: string | null };
type Rows = "typologies" | "barters" | "phases" | "areas" | "expenses";

const money = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: digits, maximumFractionDigits: digits });
const num = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? "—" : `${num(v, digits)}%`);
const short = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (a >= 999_500) return `${s}R$ ${num(a / 1e6, 2)} mi`;
  if (a >= 1000) return `${s}R$ ${num(a / 1e3, 0)} mil`;
  return money(v, 0);
};

/** Number typed the Brazilian way ("8.000,50"); shows formatted value when not editing. */
function NumberInput({ value, onChange, digits = 2, suffix, label, disabled, allowNegative = false, width }: {
  value: number | null; onChange: (v: number | null) => void; digits?: number; suffix?: string; label: string; disabled?: boolean; allowNegative?: boolean; width?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value == null ? "" : value.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: digits }));
  return <span className="fm-num" style={width ? { width } : undefined}>
    <input aria-label={label} inputMode="decimal" disabled={disabled} value={shown}
      onFocus={() => setDraft(value == null ? "" : String(value).replace(".", ","))}
      onChange={(e) => { setDraft(e.target.value); const n = parseNumber(e.target.value); onChange(n == null ? null : allowNegative ? n : Math.abs(n)); }}
      onBlur={() => setDraft(null)} />
    {suffix ? <i>{suffix}</i> : null}
  </span>;
}

function Section({ id, step, title, hint, children, aside }: { id: string; step: number; title: string; hint?: string; children: ReactNode; aside?: ReactNode }) {
  return <section className="feasibility-card fm-section" id={id}>
    <header className="fm-section-head">
      <span className="fm-step">{step}</span>
      <div><h2>{title}</h2>{hint ? <p>{hint}</p> : null}</div>
      {aside ? <div className="fm-section-aside">{aside}</div> : null}
    </header>
    {children}
  </section>;
}

const STEPS: [string, string][] = [
  ["dados", "Dados e CUB"], ["produto", "Produto"], ["permutas", "Permutas"], ["vendas", "Preço e vendas"],
  ["obra", "Custo de obra"], ["despesas", "Despesas"], ["cronograma", "Cronograma"],
];

export function FeasibilityModelEditor({ initial, studyId, updatedAt, entities = [], legalEntityId, canEdit = true }: {
  initial: FeasibilityModel; studyId?: string; updatedAt?: string; entities?: Entity[]; legalEntityId?: string | null; canEdit?: boolean;
}) {
  const [model, setModel] = useState<FeasibilityModel>(() => normalizeModel(initial));
  const [entity, setEntity] = useState(legalEntityId ?? "");
  const [state, action, pending] = useActionState(saveFeasibilityModel, { error: null });
  const result: ModelResult = useMemo(() => calculateModel(model), [model]);
  const t = result.totals, mt = result.metrics;
  const ro = !canEdit || pending;

  const set = <K extends keyof FeasibilityModel>(key: K, patch: Partial<FeasibilityModel[K]>) =>
    setModel((m) => ({ ...m, [key]: { ...(m[key] as object), ...patch } }));
  const setRow = (key: Rows, i: number, patch: Record<string, unknown>) =>
    setModel((m) => ({ ...m, [key]: (m[key] as Record<string, unknown>[]).map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const addRow = (key: Rows, row: Record<string, unknown>) => setModel((m) => ({ ...m, [key]: [...(m[key] as unknown[]), row] }));
  const delRow = (key: Rows, i: number) => setModel((m) => ({ ...m, [key]: (m[key] as unknown[]).filter((_, j) => j !== i) }));
  const move = (key: Rows, i: number, d: -1 | 1) => setModel((m) => {
    const list = [...(m[key] as unknown[])]; const j = i + d; if (j < 0 || j >= list.length) return m;
    [list[i], list[j]] = [list[j], list[i]]; return { ...m, [key]: list };
  });
  const rowActions = (key: Rows, i: number, total: number) => ro ? null : <td className="fm-row-actions">
    <button type="button" title="Subir" disabled={i === 0} onClick={() => move(key, i, -1)}>↑</button>
    <button type="button" title="Descer" disabled={i === total - 1} onClick={() => move(key, i, 1)}>↓</button>
    <button type="button" title="Remover linha" className="danger" onClick={() => delRow(key, i)}>×</button>
  </td>;
  const text = (value: string, onChange: (v: string) => void, label: string, placeholder?: string) =>
    <input aria-label={label} placeholder={placeholder} disabled={ro} value={value} onChange={(e) => onChange(e.target.value)} />;
  const done: Record<string, boolean> = {
    dados: Boolean(model.info.name && t.cub),
    produto: t.total_units > 0 && t.private_area_m2 > 0,
    permutas: true,
    vendas: t.available_vgv > 0 && Math.abs(t.weight_total_pct - 100) < 0.001,
    obra: t.construction_only > 0,
    despesas: model.expenses.length > 0,
    cronograma: Boolean(model.schedule.construction_start_date),
  };
  const payTotal = model.payment.entry_pct + model.payment.monthly_pct + model.payment.annual_pct + model.payment.keys_pct + model.payment.post_keys_pct;

  return <form action={action} className="fm-layout">
    <input type="hidden" name="study_id" value={studyId ?? ""} />
    <input type="hidden" name="updated_at" value={updatedAt ?? ""} />
    <input type="hidden" name="legal_entity_id" value={entity} />
    <input type="hidden" name="model" value={JSON.stringify(model)} />

    <div className="fm-main">
      <nav className="fm-steps" aria-label="Etapas do estudo">
        {STEPS.map(([id, label], i) => <a key={id} href={`#${id}`} className={done[id] ? "done" : ""}><b>{done[id] ? "✓" : i + 1}</b>{label}</a>)}
      </nav>
      {state.error ? <div className="auth-message error" role="alert">{state.error}</div> : null}

      <Section id="dados" step={1} title="Dados do estudo e CUB" hint="Identificação, revisão e o CUB do mês em que o estudo foi feito — ele multiplica área × fator no custo de construção.">
        <div className="fm-grid">
          <label className="wide">Nome do estudo *{text(model.info.name, (v) => set("info", { name: v }), "Nome do estudo", "Ex.: Paradise Beach Home")}</label>
          <label>Código{text(model.info.code, (v) => set("info", { code: v.toUpperCase() }), "Código", "PAR")}</label>
          <label>Revisão{text(model.info.revision, (v) => set("info", { revision: v.toUpperCase() }), "Revisão", "R01")}</label>
          <label>Cidade{text(model.info.city, (v) => set("info", { city: v }), "Cidade")}</label>
          <label>UF<input aria-label="UF" maxLength={2} disabled={ro} value={model.info.state} onChange={(e) => set("info", { state: e.target.value.toUpperCase() })} /></label>
          <label>Tipo<select disabled={ro} value={model.info.project_type} onChange={(e) => set("info", { project_type: e.target.value })}>
            {[["residential", "Residencial"], ["commercial", "Comercial"], ["mixed", "Misto"], ["land", "Loteamento"], ["industrial", "Industrial"], ["other", "Outro"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></label>
          <label>Incorporadora / SPE<select disabled={ro} value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">Não informada</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.trade_name || e.legal_name}</option>)}
          </select></label>
          <label>Data-base econômica<input type="date" disabled={ro} value={model.info.base_date ?? ""} onChange={(e) => set("info", { base_date: e.target.value || null })} /></label>
        </div>
        <div className="fm-cub">
          <label>Índice{text(model.cub.index_name, (v) => set("cub", { index_name: v }), "Índice do CUB", "CUB-SC R8-N")}</label>
          <label>Mês do CUB<input type="month" disabled={ro} value={model.cub.reference_month?.slice(0, 7) ?? ""} onChange={(e) => set("cub", { reference_month: e.target.value ? `${e.target.value}-01` : null })} /></label>
          <label>Valor do CUB<NumberInput label="Valor do CUB" disabled={ro} value={model.cub.value} onChange={(v) => set("cub", { value: v })} suffix="R$/m²" /></label>
        </div>
      </Section>

      <Section id="produto" step={2} title="Produto" hint="Tipologias com quantidade e área privativa média por unidade."
        aside={<div className="fm-chips"><span><small>Unidades</small><b>{num(t.total_units, 0)}</b></span><span><small>Área privativa</small><b>{num(t.private_area_m2)} m²</b></span></div>}>
        <div className="fm-table-wrap"><table className="fm-table">
          <thead><tr><th>Tipologia</th><th className="r">Unidades</th><th className="r">Área média</th><th>Obs.</th><th className="r">Área privativa total</th>{ro ? null : <th />}</tr></thead>
          <tbody>{result.typologies.map((r, i) => <tr key={i}>
            <td>{text(r.name, (v) => setRow("typologies", i, { name: v }), `Tipologia ${i + 1}`, "Ex.: Studio")}</td>
            <td className="r"><NumberInput label="Unidades" digits={0} disabled={ro} value={r.quantity} onChange={(v) => setRow("typologies", i, { quantity: v == null ? null : Math.round(v) })} width="80px" /></td>
            <td className="r"><NumberInput label="Área média" disabled={ro} value={r.area_m2} onChange={(v) => setRow("typologies", i, { area_m2: v })} suffix="m²" /></td>
            <td>{text(r.note ?? "", (v) => setRow("typologies", i, { note: v }), "Observação", "média, estimada…")}</td>
            <td className="r calc">{num(r.total_area_m2)} m²</td>{rowActions("typologies", i, result.typologies.length)}
          </tr>)}</tbody>
          <tfoot><tr><td>Total</td><td className="r">{num(t.total_units, 0)}</td><td /><td /><td className="r">{num(t.private_area_m2)} m²</td>{ro ? null : <td />}</tr></tfoot>
        </table></div>
        {ro ? null : <button type="button" className="fm-add" onClick={() => addRow("typologies", { name: "", quantity: null, area_m2: null, note: "" })}>+ Adicionar tipologia</button>}
      </Section>

      <Section id="permutas" step={3} title="Permutas do terreno" hint="Unidades, área e valor entregues a cada permutante. Saem do VGV disponível e entram no VGV bruto."
        aside={<div className="fm-chips"><span><small>Área comercializável</small><b>{num(t.commercial_area_m2)} m²</b></span><span><small>Unid. comercializáveis</small><b>{num(t.available_units, 0)}</b></span></div>}>
        <div className="fm-table-wrap"><table className="fm-table">
          <thead><tr><th>Permutante</th><th className="r">Unidades</th><th className="r">Área</th><th className="r">Valor</th><th className="r">R$/m²</th>{ro ? null : <th />}</tr></thead>
          <tbody>{model.barters.map((r, i) => <tr key={i}>
            <td>{text(r.name, (v) => setRow("barters", i, { name: v }), `Permutante ${i + 1}`, "Nome")}</td>
            <td className="r"><NumberInput label="Unidades" digits={0} disabled={ro} value={r.units} onChange={(v) => setRow("barters", i, { units: v == null ? null : Math.round(v) })} width="80px" /></td>
            <td className="r"><NumberInput label="Área permutada" disabled={ro} value={r.area_m2} onChange={(v) => setRow("barters", i, { area_m2: v })} suffix="m²" /></td>
            <td className="r"><NumberInput label="Valor da permuta" disabled={ro} value={r.value} onChange={(v) => setRow("barters", i, { value: v })} suffix="R$" /></td>
            <td className="r calc">{r.area_m2 ? money((r.value ?? 0) / r.area_m2) : "—"}</td>{rowActions("barters", i, model.barters.length)}
          </tr>)}{!model.barters.length ? <tr><td colSpan={6} className="fm-empty">Sem permutas. Adicione se o terreno for pago com unidades.</td></tr> : null}</tbody>
          {model.barters.length ? <tfoot><tr><td>Total</td><td className="r">{num(t.barter_units, 0)}</td><td className="r">{num(t.barter_area_m2)} m²</td><td className="r">{money(t.barter_vgv)}</td><td />{ro ? null : <td />}</tr></tfoot> : null}
        </table></div>
        {ro ? null : <button type="button" className="fm-add" onClick={() => addRow("barters", { name: "", units: null, area_m2: null, value: null })}>+ Adicionar permutante</button>}
        <div className="fm-equation"><span>Área privativa <b>{num(t.private_area_m2)} m²</b></span><i>−</i><span>Área permutada <b>{num(t.barter_area_m2)} m²</b></span><i>=</i><span className="hl">Área comercializável <b>{num(t.commercial_area_m2)} m²</b></span></div>
      </Section>

      <Section id="vendas" step={4} title="Preço de venda e plano de vendas" hint="Preço por m² e peso de cada fase sobre a área comercializável; início em meses contados do início da obra (negativo = antes) e ritmo de vendas.">
        <div className="fm-table-wrap"><table className="fm-table">
          <thead><tr><th>Fase</th><th className="r">Preço</th><th className="r">Peso</th><th className="r">Receita ponderada</th><th className="r">Início (mês da obra)</th><th className="r">Unidades/mês</th>{ro ? null : <th />}</tr></thead>
          <tbody>{result.phases.map((r, i) => <tr key={i}>
            <td>{text(r.name, (v) => setRow("phases", i, { name: v }), `Fase ${i + 1}`, "Ex.: Lançamento")}</td>
            <td className="r"><NumberInput label="Preço por m²" disabled={ro} value={r.price_m2} onChange={(v) => setRow("phases", i, { price_m2: v })} suffix="R$/m²" /></td>
            <td className="r"><NumberInput label="Peso" disabled={ro} value={r.weight_pct} onChange={(v) => setRow("phases", i, { weight_pct: v })} suffix="%" width="88px" /></td>
            <td className="r calc">{money(r.revenue)}</td>
            <td className="r"><NumberInput label="Início em meses" digits={0} allowNegative disabled={ro} value={r.start_month} onChange={(v) => setRow("phases", i, { start_month: v == null ? null : Math.round(v) })} width="80px" /></td>
            <td className="r"><NumberInput label="Unidades por mês" digits={1} disabled={ro} value={r.units_per_month} onChange={(v) => setRow("phases", i, { units_per_month: v })} width="80px" /></td>
            {rowActions("phases", i, result.phases.length)}
          </tr>)}</tbody>
          <tfoot><tr><td>Total / média</td><td className="r">{money(t.average_price_m2)}/m²</td><td className={`r ${Math.abs(t.weight_total_pct - 100) > 0.001 ? "bad" : ""}`}>{pct(t.weight_total_pct, 0)}</td><td className="r">{money(t.available_vgv)}</td><td /><td />{ro ? null : <td />}</tr></tfoot>
        </table></div>
        {ro ? null : <button type="button" className="fm-add" onClick={() => addRow("phases", { name: "", price_m2: null, weight_pct: null, start_month: null, units_per_month: null })}>+ Adicionar fase</button>}
        <div className="fm-equation"><span>Área comercializável <b>{num(t.commercial_area_m2)} m²</b></span><i>×</i><span>Preço médio <b>{money(t.average_price_m2)}</b></span><i>=</i><span className="hl">VGV disponível <b>{money(t.available_vgv)}</b></span><i>+ permutas</i><span>VGV bruto <b>{money(t.gross_vgv)}</b></span></div>
        <h3 className="fm-sub">Forma de pagamento das vendas</h3>
        <div className="fm-pay">
          <label>Entrada<NumberInput label="Entrada" disabled={ro} value={model.payment.entry_pct} onChange={(v) => set("payment", { entry_pct: v ?? 0 })} suffix="%" /></label>
          <label>Mensais<NumberInput label="Mensais" disabled={ro} value={model.payment.monthly_pct} onChange={(v) => set("payment", { monthly_pct: v ?? 0 })} suffix="%" /></label>
          <label>Nº de mensais<NumberInput label="Número de mensais" digits={0} disabled={ro} value={model.payment.monthly_installments} onChange={(v) => set("payment", { monthly_installments: Math.max(1, Math.round(v ?? 1)) })} suffix="x" /></label>
          <label>Reforços anuais<NumberInput label="Reforços anuais" disabled={ro} value={model.payment.annual_pct} onChange={(v) => set("payment", { annual_pct: v ?? 0 })} suffix="%" /></label>
          <label>Nº de reforços<NumberInput label="Número de reforços anuais" digits={0} disabled={ro} value={model.payment.annual_installments} onChange={(v) => set("payment", { annual_installments: Math.max(1, Math.round(v ?? 1)) })} suffix="x" /></label>
          <label>Primeiro reforço após a venda<NumberInput label="Primeiro reforço em meses" digits={0} disabled={ro} value={model.payment.annual_first_month} onChange={(v) => set("payment", { annual_first_month: Math.max(1, Math.round(v ?? 1)) })} suffix="meses" /></label>
          <label>Chaves<NumberInput label="Chaves" disabled={ro} value={model.payment.keys_pct} onChange={(v) => set("payment", { keys_pct: v ?? 0 })} suffix="%" /></label>
          <label>Pós-chaves<NumberInput label="Pós-chaves" disabled={ro} value={model.payment.post_keys_pct} onChange={(v) => set("payment", { post_keys_pct: v ?? 0 })} suffix="%" /></label>
          <label>Meses pós-chaves<NumberInput label="Meses pós-chaves" digits={0} disabled={ro} value={model.payment.post_keys_months} onChange={(v) => set("payment", { post_keys_months: Math.max(1, Math.round(v ?? 1)) })} suffix="x" /></label>
          <p className={Math.abs(payTotal - 100) > 0.001 ? "bad" : "ok"}>Soma {pct(payTotal, 0)}</p>
        </div>
        {model.payment.annual_pct > 0 ? <p className="fm-when">Reforços iguais de {pct(model.payment.annual_pct / model.payment.annual_installments)} do valor da venda, a cada 12 meses. Primeira mensal um mês após a venda.</p> : null}
      </Section>

      <Section id="obra" step={5} title="Custo de obra" hint={`Construção = área × fator × CUB (${t.cub ? money(t.cub) + "/m²" : "informe o CUB na etapa 1"}). Acabamentos e decoração em R$ por área.`}
        aside={<div className="fm-chips"><span><small>Área construída</small><b>{num(t.built_area_m2)} m²</b></span><span><small>Custo médio</small><b>{money(t.works_cost_m2)}/m²</b></span></div>}>
        <div className="fm-table-wrap"><table className="fm-table">
          <thead><tr><th>Pavimento / área</th><th className="r">Área</th><th className="r">Fator CUB</th><th className="r">Construção</th><th className="r">Acabamentos</th><th className="r">Total</th>{ro ? null : <th />}</tr></thead>
          <tbody>{result.areas.map((r, i) => <tr key={i}>
            <td>{text(r.name, (v) => setRow("areas", i, { name: v }), `Área ${i + 1}`, "Ex.: 8º ao 30º / tipos")}</td>
            <td className="r"><NumberInput label="Área construída" allowNegative disabled={ro} value={r.area_m2} onChange={(v) => setRow("areas", i, { area_m2: v })} suffix="m²" /></td>
            <td className="r"><NumberInput label="Fator CUB" digits={10} disabled={ro} value={r.factor} onChange={(v) => setRow("areas", i, { factor: v })} width="104px" /></td>
            <td className="r calc">{money(r.construction)}</td>
            <td className="r"><NumberInput label="Acabamentos" disabled={ro} value={r.finishes} onChange={(v) => setRow("areas", i, { finishes: v })} suffix="R$" /></td>
            <td className="r calc strong">{money(r.total)}</td>{rowActions("areas", i, result.areas.length)}
          </tr>)}</tbody>
          <tfoot><tr><td>Total</td><td className="r">{num(t.built_area_m2)} m²</td><td /><td className="r">{money(t.construction_only)}</td><td className="r">{money(t.finishes)}</td><td className="r">{money(t.works)}</td>{ro ? null : <td />}</tr></tfoot>
        </table></div>
        {ro ? null : <button type="button" className="fm-add" onClick={() => addRow("areas", { name: "", area_m2: null, factor: null, finishes: null })}>+ Adicionar área</button>}
      </Section>

      <Section id="despesas" step={6} title="Despesas" hint="Em % do VGV disponível ou valor fixo. A categoria define quando a despesa entra no fluxo de caixa.">
        <div className="fm-table-wrap"><table className="fm-table">
          <thead><tr><th>Despesa</th><th>Como calcula</th><th className="r">Valor</th><th>Categoria · quando entra no fluxo</th><th className="r">Resultado</th>{ro ? null : <th />}</tr></thead>
          <tbody>{result.expenses.map((r, i) => <tr key={i}>
            <td>{text(r.name, (v) => setRow("expenses", i, { name: v }), `Despesa ${i + 1}`, "Ex.: Marketing")}</td>
            <td><select aria-label="Como calcula" disabled={ro} value={r.kind} onChange={(e) => setRow("expenses", i, { kind: e.target.value })}><option value="pct">% do VGV</option><option value="fixed">Valor fixo</option></select></td>
            <td className="r"><NumberInput label="Valor da despesa" disabled={ro} value={r.value} onChange={(v) => setRow("expenses", i, { value: v })} suffix={r.kind === "pct" ? "%" : "R$"} /></td>
            <td><select aria-label="Categoria" disabled={ro} value={r.category} onChange={(e) => setRow("expenses", i, { category: e.target.value })}>{EXPENSE_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><small className="fm-when">{EXPENSE_CATEGORIES.find(([k]) => k === r.category)?.[2]}</small></td>
            <td className="r calc strong">{money(r.amount)}<small>{t.available_vgv ? pct(r.amount / t.available_vgv * 100) : ""}</small></td>{rowActions("expenses", i, result.expenses.length)}
          </tr>)}</tbody>
          <tfoot><tr><td>Total de despesas</td><td /><td /><td /><td className="r">{money(t.expenses_total)}<small>{pct(t.expenses_pct)}</small></td>{ro ? null : <td />}</tr></tfoot>
        </table></div>
        {ro ? null : <button type="button" className="fm-add" onClick={() => addRow("expenses", { name: "", kind: "fixed", value: null, category: "other" })}>+ Adicionar despesa</button>}
      </Section>

      <Section id="cronograma" step={7} title="Cronograma, retorno e premissas" hint="Datas da obra para o fluxo de caixa mensal, TIR, VPL e exposição.">
        <div className="fm-grid">
          <label>Início da obra<input type="date" disabled={ro} value={model.schedule.construction_start_date ?? ""} onChange={(e) => set("schedule", { construction_start_date: e.target.value || null })} /></label>
          <label>Pré-obra<NumberInput label="Meses de pré-obra" digits={0} disabled={ro} value={model.schedule.preconstruction_months} onChange={(v) => set("schedule", { preconstruction_months: Math.max(0, Math.round(v ?? 0)) })} suffix="meses" /></label>
          <label>Duração da obra<NumberInput label="Duração da obra" digits={0} disabled={ro} value={model.schedule.construction_months} onChange={(v) => set("schedule", { construction_months: Math.max(1, Math.round(v ?? 1)) })} suffix="meses" /></label>
          <label>Taxa de desconto<NumberInput label="Taxa de desconto" disabled={ro} value={model.schedule.discount_rate_annual_pct} onChange={(v) => set("schedule", { discount_rate_annual_pct: v ?? 0 })} suffix="% a.a." /></label>
        </div>
        <label className="fm-text">Premissas a validar <small>uma por linha · saem destacadas no relatório</small>
          <textarea disabled={ro} rows={4} value={model.assumptions.join("\n")} onChange={(e) => setModel((m) => ({ ...m, assumptions: e.target.value.split("\n") }))} />
        </label>
        <label className="fm-text">Observações
          <textarea disabled={ro} rows={3} value={model.info.notes} onChange={(e) => set("info", { notes: e.target.value })} />
        </label>
      </Section>
    </div>

    <aside className="fm-panel" aria-label="Resultado do estudo">
      <span className="fm-panel-kicker">Resultado do estudo</span>
      <dl>
        <div><dt>VGV disponível</dt><dd>{short(t.available_vgv)}</dd></div>
        <div><dt>VGV bruto</dt><dd>{short(t.gross_vgv)}</dd></div>
        <div><dt>Obra</dt><dd>{short(t.works)}<small>{pct(t.works_pct, 1)}</small></dd></div>
        <div><dt>Despesas</dt><dd>{short(t.expenses_total)}<small>{pct(t.expenses_pct, 1)}</small></dd></div>
        <div className="total"><dt>Custo total</dt><dd>{short(t.total_cost)}</dd></div>
        <div className={`profit ${t.profit < 0 ? "neg" : ""}`}><dt>Lucro</dt><dd>{short(t.profit)}</dd></div>
        <div className={`margin ${t.margin_pct < 0 ? "neg" : ""}`}><dt>Margem líquida</dt><dd>{pct(t.margin_pct)}</dd></div>
      </dl>
      <div className="fm-panel-bar" aria-hidden="true">
        <i style={{ width: `${Math.max(0, Math.min(100, t.works_pct))}%` }} className="works" />
        <i style={{ width: `${Math.max(0, Math.min(100, t.expenses_pct))}%` }} className="exp" />
        <i style={{ width: `${Math.max(0, Math.min(100, t.margin_pct))}%` }} className="profit" />
      </div>
      <dl className="fm-panel-flow">
        <div><dt>TIR</dt><dd>{mt.irr_annual_pct == null ? "—" : `${num(mt.irr_annual_pct, 1)}% a.a.`}</dd></div>
        <div><dt>Exposição máx.</dt><dd>{short(mt.exposure_max)}</dd></div>
        <div><dt>VPL</dt><dd>{short(mt.npv)}</dd></div>
      </dl>
      {result.warnings.length ? <ul className="fm-warnings">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : <p className="fm-ok">Tudo fechando: pesos e pagamento em 100%.</p>}
      {canEdit ? <button className="feasibility-primary fm-save" disabled={pending || !model.info.name.trim()} type="submit">{pending ? "Salvando…" : studyId ? "Salvar estudo" : "Criar estudo"}</button> : null}
      {canEdit && !model.info.name.trim() ? <small className="fm-hint">Informe o nome do estudo para salvar.</small> : null}
    </aside>
  </form>;
}
