// Elos OS — Cronograma: recálculo em cascata ao arrastar uma atividade no tempo.
//
// Ao mover uma atividade (novo início), as sucessoras são reposicionadas para
// respeitar as amarrações (FS, SS, FF, SF) com defasagem em dias úteis, como no
// prevision. A atividade movida é uma âncora (o usuário a posicionou de
// propósito); as demais nunca recuam antes de onde já estavam (piso), apenas são
// empurradas para frente pelas amarrações. Sem cascata, só a movida muda.

function parseDate(value) {
  return new Date(String(value).slice(0, 10) + "T12:00:00Z");
}

function toIso(date) {
  return date.toISOString().slice(0, 10);
}

// As exceções da obra prevalecem sobre a semana padrão, inclusive no domingo.
function workCalendar(saturday, exceptions = []) {
  const days = new Map(exceptions.map(row => [row.exception_date, row.exception_type === "working"]));
  return date => days.get(toIso(date)) ?? (date.getUTCDay() !== 0 && (saturday || date.getUTCDay() !== 6));
}

function shiftWorkdays(date, n, working) {
  const current = new Date(date);
  const step = n >= 0 ? 1 : -1;
  while (!working(current)) current.setUTCDate(current.getUTCDate() + step);
  let remaining = Math.abs(Math.trunc(n));
  while (remaining > 0) {
    current.setUTCDate(current.getUTCDate() + step);
    if (working(current)) remaining -= 1;
  }
  return current;
}

export function finishFromStart(start, duration, saturday, exceptions) {
  return shiftWorkdays(start, Math.max(1, Math.trunc(duration)) - 1, workCalendar(saturday, exceptions));
}

export function workdayCount(start, finish, saturday, exceptions) {
  const working = workCalendar(saturday, exceptions);
  let count = 0;
  const end = parseDate(finish);
  for (const day = parseDate(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    if (working(day)) count++;
  }
  return Math.max(1, count);
}

function maxDate(a, b) {
  return a.getTime() >= b.getTime() ? a : b;
}

// Início mínimo exigido a uma sucessora por uma amarração com sua predecessora.
function constraintStart(relation, predStart, predFinish, lag, duration, working) {
  const safeLag = Math.trunc(Number(lag) || 0);
  const dur = Math.max(1, Math.trunc(duration));
  switch (relation) {
    case "SS": // início-início: sucessora começa após o início da predecessora + defasagem
      return shiftWorkdays(predStart, safeLag, working);
    case "FF": { // término-término: término da sucessora após término da predecessora + defasagem
      const finish = shiftWorkdays(predFinish, safeLag, working);
      return shiftWorkdays(finish, -(dur - 1), working);
    }
    case "SF": { // início-término: término da sucessora após início da predecessora + defasagem
      const finish = shiftWorkdays(predStart, safeLag, working);
      return shiftWorkdays(finish, -(dur - 1), working);
    }
    case "FS": // término-início (padrão): sucessora começa no dia útil seguinte ao término + defasagem
    default:
      return shiftWorkdays(predFinish, safeLag + 1, working);
  }
}

function topoOrder(nodes, edges) {
  const indegree = new Map(nodes.map((id) => [id, 0]));
  const adjacency = new Map(nodes.map((id) => [id, []]));
  edges.forEach((edge) => {
    if (!indegree.has(edge.predecessor_id) || !indegree.has(edge.successor_id)) return;
    adjacency.get(edge.predecessor_id).push(edge.successor_id);
    indegree.set(edge.successor_id, indegree.get(edge.successor_id) + 1);
  });
  const queue = nodes.filter((id) => indegree.get(id) === 0);
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    (adjacency.get(id) ?? []).forEach((next) => {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    });
  }
  // Em caso de ciclo, anexa os restantes numa ordem estável para não perder atividades.
  if (order.length < nodes.length) {
    nodes.forEach((id) => { if (!order.includes(id)) order.push(id); });
  }
  return order;
}

// Espelha o vínculo de datas CER/PPO do banco. Não transfere custo ou medição.
function linkedPairs(activities) {
  const codes = new Map(activities.filter(a => a.code).map(a => [a.code, a]));
  const pairs = new Map();
  for (const a of activities) {
    if (!/^(CER|PPO)-/.test(a.code)) continue;
    const other = codes.get("MO-" + a.code);
    if (other && other.location_id === a.location_id) {
      pairs.set(a.id, other.id);
      pairs.set(other.id, a.id);
    }
  }
  return pairs;
}

export function rescheduleFromMove({
  activities, dependencies = [], movedId, memberIds, newStart, newDuration, workOnSaturday = false,
  exceptions = [], cascade = true,
}) {
  const working = workCalendar(Boolean(workOnSaturday), exceptions);
  const state = new Map(activities.map(a => [a.id, {
    start: parseDate(a.planned_start), finish: parseDate(a.planned_finish),
    duration: Math.max(1, Math.trunc(Number(a.duration_days) || 1)),
  }]));
  const moved = state.get(movedId);
  if (!moved) return { activities: [], changed: [] };

  const pairs = linkedPairs(activities);
  const affected = new Set();
  function place(id, start, duration) {
    const next = { start, finish: shiftWorkdays(start, duration - 1, working), duration };
    state.set(id, next);
    affected.add(id);
    const peer = pairs.get(id);
    if (peer) {
      state.set(peer, next);
      affected.add(peer);
    }
  }
  // Instale todas as âncoras antes de visitar a rede. Uma sucessora compartilhada
  // enxerga o novo período de todas as predecessoras na mesma passagem.
  const start = shiftWorkdays(parseDate(newStart), 0, working);
  for (const id of memberIds ?? [movedId]) place(id, start, newDuration ?? moved.duration);
  const anchors = new Set(affected);

  if (cascade) {
    const nodes = [...state.keys()];
    const incoming = new Map(nodes.map(id => [id, []]));
    for (const dep of dependencies) {
      if (state.has(dep.predecessor_id)) incoming.get(dep.successor_id)?.push(dep);
    }
    for (const id of topoOrder(nodes, dependencies)) {
      if (anchors.has(id)) continue;
      const node = state.get(id);
      const deps = incoming.get(id);
      // Não recalcular datas históricas de ramos independentes ou sem deslocamento.
      if (!deps.some(dep => affected.has(dep.predecessor_id))) continue;
      let start = node.start;
      for (const dep of deps) {
        const pred = state.get(dep.predecessor_id);
        const required = constraintStart(dep.relation_type, pred.start, pred.finish, dep.lag_days, node.duration, working);
        start = maxDate(start, required);
      }
      if (start > node.start) place(id, start, node.duration);
    }
  }

  const changed = [];
  const result = activities.map(a => {
    const node = state.get(a.id);
    const plannedStart = toIso(node.start);
    const plannedFinish = toIso(node.finish);
    if (affected.has(a.id) && (plannedStart !== a.planned_start || plannedFinish !== a.planned_finish ||
        node.duration !== Number(a.duration_days))) changed.push(a.id);
    return { id: a.id, plannedStart, plannedFinish, durationDays: node.duration };
  });
  return { activities: result, changed };
}
