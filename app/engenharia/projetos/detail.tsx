import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import { path,rev,type Report } from "./common";
import { Badge,Form,FileLink,Pages,dateBR,timeBR,urlFor,type Scope } from "./controls";
import { PrintLabel } from "./print";

type Props={report:Report;scope:Scope;token:string;copy?:string;page:number;rp:number;person:string};
export async function DrawingDetail({report,scope,token,copy,page,rp,person}:Props){
  const {sheet:s,manage,approve,history,receipts,people}=report;
  const fields={sheet:s.id};
  const key={prancha:token};
  const permanent="https://elosos.com.br"+urlFor({prancha:s.id});
  const issued=s.current ? permanent+"."+s.current : null;
  const png=(url:string)=>QRCode.toDataURL(url,{margin:4,width:480,errorCorrectionLevel:"M"});
  const permanentQR=await png(permanent);
  const printQR=issued?await png(issued):null;
  const old=Boolean(copy && copy!==s.current);
  return <>
    <div className="ed-tools"><Link href={path}>Projetos</Link><span>Projetista · {s.designer}</span><span>Liberação prevista · {dateBR(s.due)}</span></div>
    {copy&&<div role="alert" className={"ed-notice "+(old?"ed-stop":"")}>
      {old ? (s.scanSeq===null?"Etiqueta inválida para esta prancha. Não use esta cópia.":"Cópia "+rev(s.scanSeq)+" sem validade. Não execute com esta impressão.") :
        "Cópia conferida. Esta é a revisão vigente."}
    </div>}
    <div className="ed-detail">
      <section className="registry-table-panel ed-release">
        <div className="ed-overline">Liberada para execução</div>
        <h2>{s.seq===null?"Aguardando aprovação":rev(s.seq)+" · "+s.code}</h2>
        <p>{s.approvedAt?"Aprovada em "+timeBR(s.approvedAt)+". Confira se a revisão impressa coincide com a vigente.":"Nenhuma revisão desta prancha foi liberada para a obra."}</p>
        <div className="ed-tools">
          <FileLink href={s.link} primary label="Abrir vigente"/>
          {s.current&&s.mustAck&&<Form scope={scope} op="ack" fields={{...fields,issue:s.current}}>
            <button className="elos-button">Confirmar recebimento de {rev(s.seq!)}</button>
          </Form>}
        </div>
      </section>
      <section className="registry-table-panel ed-qr">
        <Image alt="QR permanente da prancha" src={permanentQR} width={110} height={110} unoptimized/>
        <div><h3>QR da prancha</h3><p>Abre a revisão vigente após o login.</p>
          <a download={s.code+"-vigente.png"} href={permanentQR}>Baixar QR permanente</a>
        </div>
      </section>
    </div>
    {s.current&&s.seq!==null&&printQR&&<section className="registry-table-panel ed-head">
      <div><h3>Etiqueta para a cópia {rev(s.seq)}</h3><p>Use esta etiqueta na impressão. Ela avisa quando a revisão for substituída.</p></div>
      <div className="ed-tools"><a href={printQR} download={s.code+"-"+rev(s.seq)+".png"}>Baixar QR da revisão</a><PrintLabel/></div>
      <div className="ed-print">
        <Image src={printQR} alt="QR para conferir a impressão" width={180} height={180} unoptimized/>
        <div><strong>{report.project}</strong><h2>{s.code} · {rev(s.seq)}</h2><p>{s.title}</p>
          <p>Leia o QR antes de executar e confira se esta cópia está vigente.</p></div>
      </div>
    </section>}
    {s.pending&&s.pendingSeq!==null?<section className="registry-table-panel">
      <div className="ed-head"><h2>{rev(s.pendingSeq)} · Em análise</h2><FileLink href={s.pendingLink} label="Analisar arquivo"/></div>
      <p>{s.pendingChanges}</p><p>Esta revisão ainda não está liberada para execução.</p>
      {approve&&<div className="ed-grid">
        <Form scope={scope} op="approve" fields={{...fields,issue:s.pending}}>
          <label className="ed-check"><input type="checkbox" required/> Conferi o arquivo e autorizo a execução desta revisão. Os destinatários da anterior serão avisados no Elos.</label>
          <button className="elos-button primary">Liberar {rev(s.pendingSeq)} para a obra</button>
        </Form>
        <Form scope={scope} op="return" fields={{...fields,issue:s.pending}}>
          <label>Motivo da devolução<input name="reason" required maxLength={1000} placeholder="Indique o ajuste necessário"/></label>
          <button className="elos-button">Devolver para correção</button>
        </Form>
      </div>}
    </section>:manage&&<details className="registry-create" open={s.next===null || history[0]?.state==="returned"}>
      <summary>{s.next===null?"+ Registrar primeira revisão":"+ Registrar "+rev(s.next)}</summary>
      <Form scope={scope} op="submit" fields={fields}>
        <div className="registry-form-grid">
          {s.next===null&&<label>Revisão inicial (0 para R00)<input name="initial" type="number" required min={0} max={9999} defaultValue={0}/></label>}
          <label className="registry-wide">Link do arquivo desta revisão<input type="url" name="link" placeholder="https://" required maxLength={2048}/></label>
          <label className="registry-wide">O que mudou?<textarea name="changes" required minLength={2} maxLength={1500} placeholder="Ex. Ajuste da viga V5 e das passagens da laje"/></label>
        </div>
        <p>Salve cada emissão em um arquivo separado e restrinja a edição na nuvem. O Elos guarda o link e não detecta alterações feitas dentro do arquivo.</p>
        <button className="elos-button primary">Enviar para análise</button>
      </Form>
    </details>}
    <section className="registry-table-panel">
      <h2>Histórico de revisões</h2>
      {history.length?<div className="registry-table-wrap"><table className="registry-table">
        <thead><tr><th>Revisão</th><th>Emissão</th><th>Alterações</th><th>Decisão</th><th>Recebimentos</th><th>Arquivo</th></tr></thead>
        <tbody>{history.slice(0,20).map(i=><tr key={i.id}>
          <td><strong>{rev(i.seq)}</strong> <Badge state={i.state}/></td>
          <td>{i.author}<small>{timeBR(i.created_at)}</small></td>
          <td>{i.changes}</td><td>{i.decider||"Aguardando"}<small>{timeBR(i.decided_at)}</small>{i.reason}</td>
          <td>{i.sent?i.confirmed+" de "+i.sent:"—"}</td>
          <td>{i.link?<FileLink href={i.link} label={i.state==="superseded"?"Arquivo obsoleto":"Abrir"}/>:"—"}</td>
        </tr>)}</tbody>
      </table></div>:<p>A primeira emissão aparecerá aqui.</p>}
      <Pages page={page} more={history.length>20} make={n=>urlFor({...key,page:n})}/>
    </section>
    {s.current&&(manage||approve)&&<section className="registry-table-panel">
      <div className="ed-head"><h2>Distribuição e confirmações</h2>
        {manage&&<form className="ed-tools" action={path}><input type="hidden" name="prancha" value={s.id}/>
          <input aria-label="Filtrar destinatários" name="person" type="search" defaultValue={person} placeholder="Buscar na equipe"/>
          <button className="elos-button">Buscar</button></form>}
      </div>
      {manage&&<><p>O aviso aparece no Elos. Garanta que os destinatários também tenham acesso ao arquivo na nuvem.</p>
        {people.length>0?<Form scope={scope} op="send" fields={{...fields,issue:s.current}}>
          <div className="ed-recipients">{people.map(u=><label className="ed-check" key={u.id}><input type="checkbox" name="recipients" value={u.id}/>{u.name}</label>)}</div>
          {people.length===100&&<p>Use a busca para localizar outros destinatários.</p>}
          <button className="elos-button primary">Distribuir {rev(s.seq!)} aos selecionados</button>
        </Form>:<p>Não há novos destinatários com acesso para esta seleção.</p>}</>}
      {receipts.length>0&&<div className="registry-table-wrap"><table className="registry-table">
        <thead><tr><th>Revisão</th><th>Destinatário</th><th>Distribuído por</th><th>Envio</th><th>Confirmação</th></tr></thead>
        <tbody>{receipts.slice(0,20).map((r,i)=><tr key={i}><td>{rev(r.seq)}</td><td>{r.recipient}</td><td>{r.sender}</td><td>{timeBR(r.created_at)}</td><td>{r.acknowledged_at?timeBR(r.acknowledged_at):r.seq===s.seq?"Aguardando":"Substituída sem confirmação"}</td></tr>)}</tbody>
      </table></div>}
      <Pages page={rp} more={receipts.length>20} make={n=>urlFor({...key,rp:n})}/>
    </section>}
  </>;
}
