import { dateBR, number, plural, reportFileName } from '../format.mjs';

const PERIOD = { morning: 'Manhã', afternoon: 'Tarde', night: 'Noite' };
const WEATHER = { sunny: 'Sol', partly_cloudy: 'Parcialmente nublado', cloudy: 'Nublado', rain: 'Chuva', storm: 'Temporal', windy: 'Vento forte', fog: 'Neblina' };
const OCCURRENCE = { general: 'Ocorrência geral', delay: 'Atraso', interference: 'Interferência', inspection: 'Fiscalização', visit: 'Visita', material: 'Material', equipment: 'Equipamento', quality: 'Qualidade', incident: 'Incidente', accident: 'Acidente', stoppage: 'Paralisação' };
const STATUS = { pending: ['Pendente', 'open'], in_progress: ['Em preenchimento', 'warn'], awaiting_approval: ['Aguardando aprovação', 'accent'], approved: ['Aprovado', 'ok'], approved_with_reservations: ['Aprovado c/ ressalvas', 'ok'], reopened: ['Reaberto', 'warn'], cancelled: ['Cancelado', 'muted'] };
const SHIFT = { day: 'Diurno', night: 'Noturno', full: 'Integral' };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const hours = row => {
  if (!row.work_start || !row.work_end) return 0;
  const [a, b] = row.work_start.split(':').map(Number), [c, d] = row.work_end.split(':').map(Number);
  return Math.max(0, c + d / 60 - a - b / 60 - Number(row.break_hours || 0)) * Number(row.worker_count || 0);
};
const occurrenceChip = status => ({ text: status === 'resolved' ? 'Resolvida' : status === 'monitoring' ? 'Em acompanhamento' : 'Aberta', chip: true, tone: status === 'resolved' ? 'ok' : status === 'monitoring' ? 'accent' : 'warn' });
const chip = status => ({ text: STATUS[status]?.[0] ?? status, chip: true, tone: STATUS[status]?.[1] ?? 'open' });

/** Diário de obra de um dia (todas as seções e fotos). */
export function buildDailyLogSpec({ scopeLabel, today, log, weather, workforce, services, occurrences, photos }) {
  const totalWorkers = workforce.reduce((t, w) => t + Number(w.worker_count || 0), 0);
  const blocks = [
    { type: 'fields', title: 'Identificação', items: [
      { label: 'Diário', value: `nº ${log.log_number}${log.version > 1 ? ` · versão ${log.version}` : ''}` },
      { label: 'Data', value: dateBR(log.log_date) },
      { label: 'Turno', value: SHIFT[log.shift] ?? log.shift },
      { label: 'Horário', value: log.work_start && log.work_end ? `${log.work_start.slice(0, 5)} às ${log.work_end.slice(0, 5)}` : '—' },
      { label: 'Responsável', value: log.responsible_name || '—', span: 2 },
      { label: 'Situação', value: STATUS[log.status]?.[0] ?? log.status },
      { label: 'Aprovado em', value: log.approved_at ? dateBR(log.approved_at) : '—' },
    ] },
    { type: 'kpis', items: [
      { label: 'Efetivo', value: plural(totalWorkers, 'pessoa', 'pessoas'), note: plural(workforce.length, 'equipe', 'equipes') },
      { label: 'Horas trabalhadas', value: `${number(workforce.reduce((t, w) => t + hours(w), 0), 1)} h`, note: 'homem-hora no dia' },
      { label: 'Serviços', value: number(services.length), note: 'executados ou em andamento' },
      { label: 'Ocorrências', value: number(occurrences.length), tone: occurrences.some(o => o.is_critical || o.is_safety_event) ? 'late' : undefined, note: occurrences.some(o => o.is_safety_event) ? 'há evento de segurança' : log.no_safety_events ? 'sem eventos de segurança' : '' },
    ] },
    { type: 'table', title: 'Clima', columns: [{ label: 'Período', width: .14 }, { label: 'Condição', width: .2 }, { label: 'Temperatura', align: 'right', width: .12 }, { label: 'Chuva', align: 'right', width: .1 }, { label: 'Paralisação', align: 'right', width: .12 }, { label: 'Observação', width: .32 }],
      rows: weather.map((w, i) => ({ key: String(i), tone: Number(w.stopped_hours) > 0 ? 'late' : undefined, cells: [{ text: PERIOD[w.period] ?? w.period, strong: true }, WEATHER[w.condition] ?? (w.condition || '—'), w.temperature_c == null ? '—' : `${number(w.temperature_c, 1)} °C`, `${number(w.rain_mm, 1)} mm`, `${number(w.stopped_hours, 2)} h`, { text: w.notes || '—', tone: 'muted' }] })),
      empty: 'Clima não informado.' },
    { type: 'table', title: 'Equipes', hint: plural(totalWorkers, 'pessoa', 'pessoas'), columns: [{ label: 'Empresa', width: .3 }, { label: 'Função', width: .24 }, { label: 'Qtd.', align: 'center', width: .08 }, { label: 'Horário', align: 'center', width: .16 }, { label: 'H·h', align: 'right', width: .1 }, { label: 'Obs.', width: .12 }],
      rows: workforce.map((w, i) => ({ key: String(i), cells: [{ text: w.company_name || '—', strong: true }, w.role_name || '—', number(w.worker_count), w.work_start && w.work_end ? `${w.work_start.slice(0, 5)}–${w.work_end.slice(0, 5)}` : '—', number(hours(w), 1), { text: w.notes || '', tone: 'muted' }] })),
      empty: 'Nenhuma equipe registrada.', total: ['Total', '', number(totalWorkers), '', number(workforce.reduce((t, w) => t + hours(w), 0), 1), ''] },
    { type: 'table', title: 'Serviços executados', columns: [{ label: 'Serviço', width: .38 }, { label: 'Local', width: .18 }, { label: 'Previsto', align: 'right', width: .12 }, { label: 'Executado', align: 'right', width: .12 }, { label: 'Avanço', align: 'right', width: .08 }, { label: 'Obs.', width: .12 }],
      rows: services.map((s, i) => ({ key: String(i), cells: [{ text: `${s.service_code ? `${s.service_code} · ` : ''}${s.service_name}`, strong: true }, s.location_name || '—', s.planned_quantity == null ? '—' : `${number(s.planned_quantity, 2)} ${s.unit_snapshot ?? ''}`, s.executed_quantity == null ? '—' : `${number(s.executed_quantity, 2)} ${s.unit_snapshot ?? ''}`, s.progress_percent == null ? '—' : `${number(s.progress_percent, 1)}%`, { text: s.notes || '', tone: 'muted' }] })),
      empty: 'Nenhum serviço registrado.' },
    { type: 'table', title: 'Ocorrências', columns: [{ label: 'Tipo', width: .14 }, { label: 'Ocorrência', width: .4 }, { label: 'Ação tomada', width: .28 }, { label: 'Situação', align: 'center', width: .18 }],
      rows: occurrences.map((o, i) => ({ key: String(i), tone: o.is_critical || o.is_safety_event ? 'late' : undefined, cells: [{ text: OCCURRENCE[o.occurrence_type] ?? o.occurrence_type, strong: true, sub: o.affects_schedule ? 'afeta o cronograma' : undefined }, { text: o.title, strong: true, sub: o.description }, { text: o.action_taken || '—', tone: o.action_taken ? undefined : 'muted' }, occurrenceChip(o.status)] })),
      empty: log.no_occurrences ? 'Sem ocorrências no dia (confirmado pelo responsável).' : 'Nenhuma ocorrência registrada.' },
  ];
  if (log.general_notes) blocks.push({ type: 'notes', title: 'Observações gerais', items: [log.general_notes] });
  if (photos.length) blocks.push({ type: 'photos', title: 'Registro fotográfico', hint: plural(photos.length, 'foto', 'fotos'), items: photos.filter(p => p.signed_url).map(p => ({ url: p.signed_url, caption: p.caption || p.file_name })) });
  if (log.approval_notes) blocks.push({ type: 'notes', title: 'Aprovação', items: [log.approval_notes] });
  return { kicker: 'Execução · Diário de obras', title: `Diário de obra nº ${log.log_number}`, subtitle: `${scopeLabel} · ${dateBR(log.log_date)}`, position: `Emitido em ${dateBR(today)}`,
    tag: { label: STATUS[log.status]?.[0] ?? log.status, tone: STATUS[log.status]?.[1] ?? 'open' },
    orientation: 'portrait', fileName: reportFileName(`Diário de obra ${log.log_number}`, scopeLabel, log.log_date), blocks };
}

/** Diário de obras do mês: situação de cada dia, efetivo, clima e ocorrências. */
export function buildDailyLogMonthSpec({ scopeLabel, today, month, logs, weatherMap, workforceMap, servicesMap, occurrencesMap, photosMap }) {
  const [year, m] = month.split('-').map(Number);
  const late = l => ['pending', 'in_progress', 'reopened'].includes(l.status) && l.log_date < today;
  const filled = logs.filter(l => ['awaiting_approval', 'approved', 'approved_with_reservations'].includes(l.status)).length;
  const workers = l => (workforceMap.get(l.id) ?? []).reduce((t, w) => t + Number(w.worker_count || 0), 0);
  const avg = logs.length ? logs.reduce((t, l) => t + workers(l), 0) / logs.length : 0;
  const rainy = logs.filter(l => (weatherMap.get(l.id) ?? []).some(w => ['rain', 'storm'].includes(w.condition))).length;
  const stopped = logs.reduce((t, l) => t + (weatherMap.get(l.id) ?? []).reduce((a, w) => a + Number(w.stopped_hours || 0), 0), 0);
  const sorted = [...logs].sort((a, b) => a.log_date.localeCompare(b.log_date));
  const occ = sorted.flatMap(l => (occurrencesMap.get(l.id) ?? []).map(o => ({ ...o, log: l })));
  return { kicker: 'Execução · Diário de obras', title: 'Diário de obras', subtitle: `${scopeLabel} · ${MONTHS[m - 1]} de ${year}`, position: `Posição em ${dateBR(today)}`,
    tag: logs.some(late) ? { label: plural(logs.filter(late).length, 'diário atrasado', 'diários atrasados'), tone: 'late' } : { label: 'Em dia', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Diário de obras', scopeLabel, month), blocks: [
      { type: 'kpis', title: 'Resumo do mês', items: [
        { label: 'Diários previstos', value: number(logs.length), note: 'registros principais' },
        { label: 'Preenchidos', value: number(filled), tone: 'ok', note: 'enviados ou aprovados' },
        { label: 'Atrasados', value: number(logs.filter(late).length), tone: logs.some(late) ? 'late' : undefined, note: 'pendentes com data passada' },
        { label: 'Efetivo médio', value: `${number(avg, 1)} pessoas`, note: 'por diário' },
      ] },
      { type: 'progress', pct: logs.length ? filled / logs.length * 100 : 0, left: `${number(logs.length ? filled / logs.length * 100 : 0, 1)}% dos diários preenchidos`, right: `${plural(rainy, 'dia com chuva', 'dias com chuva')} · ${number(stopped, 1)} h de paralisação` },
      { type: 'table', title: 'Diários do mês', dense: true, legend: [{ label: 'Atrasado', tone: 'late' }],
        columns: [{ label: 'Data', width: .1 }, { label: 'Nº', width: .07 }, { label: 'Clima', width: .2 }, { label: 'Efetivo', align: 'center', width: .08 }, { label: 'Serviços', align: 'center', width: .08 }, { label: 'Ocorr.', align: 'center', width: .07 }, { label: 'Fotos', align: 'center', width: .06 }, { label: 'Responsável', width: .16 }, { label: 'Situação', align: 'center', width: .18 }],
        rows: sorted.map(l => ({ key: l.id, tone: late(l) ? 'late' : undefined, cells: [{ text: dateBR(l.log_date), strong: true }, l.log_number, (weatherMap.get(l.id) ?? []).map(w => WEATHER[w.condition] ?? '').filter(Boolean).join(' / ') || '—', number(workers(l)), number((servicesMap.get(l.id) ?? []).length), number((occurrencesMap.get(l.id) ?? []).length), number((photosMap.get(l.id) ?? []).length), l.responsible_name || '—', chip(l.status)] })),
        empty: 'Nenhum diário no mês.' },
      { type: 'table', title: 'Ocorrências do mês', columns: [{ label: 'Data', width: .1 }, { label: 'Tipo', width: .16 }, { label: 'Ocorrência', width: .5 }, { label: 'Situação', align: 'center', width: .24 }],
        rows: occ.map((o, i) => ({ key: String(i), tone: o.is_critical || o.is_safety_event ? 'late' : undefined, cells: [dateBR(o.log.log_date), { text: OCCURRENCE[o.occurrence_type] ?? o.occurrence_type, strong: true }, { text: o.title, strong: true, sub: o.action_taken ? `Ação: ${o.action_taken}` : o.description }, occurrenceChip(o.status)] })),
        empty: 'Nenhuma ocorrência registrada no mês.' },
    ] };
}
