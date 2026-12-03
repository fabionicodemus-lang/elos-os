import type { ReportCard } from '@/lib/reports/catalog.mjs';

export function ElosIaReportCard({report}:{report:ReportCard}) {
  const url=`/api/elos-ia/reports?${new URLSearchParams({path:report.path})}`;
  return <section className="elos-ia-report" aria-label={`PDF: ${report.title}`}>
    <div className="elos-ia-report-icon" aria-hidden="true">PDF</div>
    <div className="elos-ia-report-info"><strong>{report.title}</strong><span>{report.scope}</span><span>{report.period}</span><small>{report.pages} {report.pages===1?'página':'páginas'} · Gerado em {new Date(report.generatedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})}</small></div>
    <div className="elos-ia-report-actions"><a className="elos-button primary" href={`${url}&download=1`}>Baixar PDF</a><a className="elos-button" href={url} target="_blank" rel="noopener noreferrer">Abrir relatório</a></div>
  </section>;
}
