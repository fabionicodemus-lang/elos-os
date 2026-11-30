import Link from "next/link";
import styles from "../ambientes/platform-admin.module.css";

type Values = {
  requests:number; calls:number; tokens:number; input_tokens:number; cached_tokens:number;
  output_tokens:number; failures:number; usd:number; reconstructed:number;
};
type Company = Values & {id:string;name:string;usd_limit:number;models:(Values & {model:string})[]};
export type UsageReport = {count:number;totals:Pick<Values,"usd"|"tokens"|"requests"|"calls"|"reconstructed">;companies:Company[]};
export function usageMonth(input?:string) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit"}).formatToParts(new Date());
  const today = parts.find(p=>p.type==="year")!.value+"-"+parts.find(p=>p.type==="month")!.value;
  return input && /^20\d\d-(0[1-9]|1[0-2])$/.test(input) && input>="2020-01" && input<=today ? input : today;
}
const int = (x:number)=>Number(x).toLocaleString("pt-BR");
const usd = (x:number)=>Number(x).toLocaleString("pt-BR",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:4});
const modelLabel:Record<string,string>={"gpt-6-luna":"Luna","gpt-6.1-terra":"Terra","gpt-6.2-sol":"Sol","gpt-6.2-astra":"Astra"};

export function UsagePanel({report,month,offset,path,tokenLimit,error}:{report:UsageReport|null;month:string;offset:number;path:string;tokenLimit:number;error:boolean}) {
  const totals=report?.totals;
  const link=(next:number)=>`${path}?month=${month}&page=${Math.floor(next/25)+1}`;
  return <>
    <form className={styles.filter} action={path} method="get">
      <label>Competência <input type="month" name="month" defaultValue={month} min="2020-01" max={usageMonth()} required/></label>
      <button type="submit">Consultar consumo</button>
    </form>
    {error||!report?<div className={`${styles.message} ${styles.error}`} role="alert">Não foi possível consultar os registros de consumo. Tente novamente.</div>:<>
      <section className={styles.summary} aria-label="Resumo do período">
        <article><span>Custo estimado</span><strong>{usd(totals!.usd)}</strong></article>
        <article><span>Tokens utilizados</span><strong>{int(totals!.tokens)}</strong></article>
        <article><span>Perguntas registradas</span><strong>{int(totals!.requests)}</strong></article>
        <article><span>Chamadas aos modelos</span><strong>{int(totals!.calls)}</strong></article>
      </section>
      <section className={styles.card}>
        <div className={styles.cardHeader}><h2>Consumo por construtora</h2><p>Limite financeiro atual de cada empresa. O custo exibido é uma estimativa, não uma fatura da OpenAI.</p></div>
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Construtora</th><th>Perguntas</th><th>Tokens</th><th>Custo estimado</th><th>Limite mensal (USD)</th><th>Uso do limite</th></tr></thead>
          <tbody>{report.companies.map(c=>{
            const pct=c.usd_limit>0?100*c.usd/c.usd_limit:0;
            return <tr key={c.id}><td><strong>{c.name}</strong></td><td>{int(c.requests)}</td><td>{int(c.tokens)}</td><td>{usd(c.usd)}</td><td>{c.usd_limit>0?usd(c.usd_limit):"Sem teto USD"}</td><td>{c.usd_limit>0?<><progress max={100} value={Math.min(100,pct)} aria-label={`Uso do limite de ${c.name}`} style={{accentColor:pct>=80?"#b45309":"#008780",width:95}}/> {pct.toFixed(1).replace(".",",")}%</>:"—"}</td></tr>;
          })}{!report.companies.length?<tr><td colSpan={6} className={styles.empty}>Nenhuma construtora nesta página.</td></tr>:null}</tbody>
        </table></div>
        <p className={styles.note}>Limite de tokens por empresa: {tokenLimit>0?int(tokenLimit)+" por mês":"desativado"}. Registros históricos sem custo armazenado são estimados pela tarifa padrão do modelo: {int(totals!.reconstructed)} no período. As cotas são renovadas no fuso de Brasília; o quadro inclui respostas incompletas e falhas registradas.</p>
        {report.count>25?<div className={styles.pagination}>{offset>0?<Link href={link(Math.max(0,offset-25))}>Anterior</Link>:null}<span>{int(offset+1)}–{int(Math.min(offset+25,report.count))} de {int(report.count)}</span>{offset+25<report.count?<Link href={link(offset+25)}>Próxima</Link>:null}</div>:null}
      </section>
      {report.companies.map(c=><section className={styles.card} key={c.id}>
        <div className={styles.cardHeader}><h2>{c.name} · consumo por modelo</h2><p>Quantidade de perguntas, entrada, cache, saída e custo. A saída inclui tokens de raciocínio cobrados pelo provedor.</p></div>
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Modelo</th><th>Perguntas</th><th>Chamadas</th><th>Entrada</th><th>Cache (parte da entrada)</th><th>Saída</th><th>Não concluídas</th><th>Custo</th><th>Participação no custo</th></tr></thead>
          <tbody>{c.models.map(m=><tr key={m.model}><td><strong>{modelLabel[m.model]??m.model}</strong><small className={styles.muted}>{m.model}</small></td><td>{int(m.requests)}</td><td>{int(m.calls)}</td><td>{int(m.input_tokens)}</td><td>{int(m.cached_tokens)}</td><td>{int(m.output_tokens)}</td><td>{int(m.failures)}</td><td>{usd(m.usd)}</td><td><progress max={100} value={c.usd>0?100*m.usd/c.usd:0} style={{accentColor:"#008780",width:80}} aria-label={`Participação de ${m.model}`}/> {c.usd>0?(100*m.usd/c.usd).toFixed(1).replace(".",",")+"%":"—"}</td></tr>)}{!c.models.length?<tr><td colSpan={9} className={styles.empty}>Sem consumo neste período.</td></tr>:null}</tbody>
        </table></div>
      </section>)}
    </>}
  </>;
}
