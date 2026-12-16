// Fases consecutivas de uma disciplina (por exemplo ELE e CAB) têm identidades
// diferentes, mesmo quando o orçamento aponta para o mesmo serviço.
const stages = {
  PRE: ["Preparação", "#b3ccd1"], FUN: ["Fundações", "#8daac9"], EST: ["Estrutura", "#9ab7ec"],
  ALV: ["Vedações", "#d5dbe0"], INS: ["Instalações", "#76d6cc"], TES: ["Ensaios", "#e3c4f0"],
  REV: ["Revestimentos", "#ffc989"], IMP: ["Impermeabilização", "#99d8e7"],
  ESQ: ["Esquadrias", "#8dcdc7"], ACA: ["Acabamentos", "#bcd99a"],
  EXT: ["Áreas externas", "#a9cdad"], APO: ["Apoio à obra", "#d1c7e7"], ENT: ["Entrega", "#f2bece"],
};
const fronts = {
  ESTACAS: ["Estacas","FUN"], ESC: ["Escavação","FUN"], BLOCOS: ["Blocos de fundação","FUN"], SUB: ["Redes subterrâneas","FUN"],
  EST: ["Estrutura","EST","#8cafec"], DESFORMA: ["Desforma","EST"], ALV: ["Alvenaria","ALV","#dbdfe2"],
  HID: ["Hidráulica","INS","#76d3f6"], ELE: ["Elétrica","INS","#ffda62"], CAB: ["Cabeamento","INS","#f0ba48"],
  AC: ["Ar-condicionado","INS","#abcf8f"], GAS: ["Gás","INS","#c4adeb"], TEST: ["Ensaios de instalações","TES"],
  SHAFT: ["Fechamento de shafts","ALV"], REB: ["Reboco","REV","#fbbb72"], RBI: ["Reboco interno","REV","#fbbb72"],
  PED: ["Peitoris","REV"], IMP: ["Impermeabilização","IMP"], ESTANQ: ["Estanqueidade","TES"],
  CON: ["Contrapiso","REV","#c6aea5"], CPI: ["Contrapiso","REV","#c6aea5"], CER: ["Cerâmica","REV","#d9c38e"],
  ESQ: ["Esquadrias","ESQ","#89d6d0"], FOR: ["Forro","ACA","#d3abe4"], FRG: ["Forro de gesso","ACA","#d3abe4"],
  PISO: ["Pisos","REV","#b2c6cd"], PPO: ["Porcelanato","REV","#b2c6cd"], PINT: ["Pintura","ACA","#b2da7b"],
  PII: ["Pintura interna","ACA","#b2da7b"], FIX: ["Instalações finais","ACA","#9acbdb"], VIN: ["Piso vinílico","ACA"],
  PORT: ["Portas","ACA","#dcba9b"], POR: ["Portas","ACA","#dcba9b"], ROD: ["Rodapés","ACA"],
  VIST: ["Vistoria e limpeza","ENT"], LAZER: ["Lazer","EXT"], DEC: ["Decoração","ACA"], TELHADO: ["Cobertura","EST"],
  FACH: ["Fachadas","EXT"], CALCADA: ["Calçadas","EXT"], PAISAG: ["Paisagismo","EXT"], DEM: ["Demolição","PRE"],
  MOB: ["Mobilização","PRE"], ADMIN: ["Administração","APO"], SEG: ["Segurança","APO"], LIM: ["Limpeza","APO"],
  PROJ: ["Projetos","PRE"], LOG: ["Logística","APO"], COMP: ["Contratações","APO"], FAB: ["Fabricação","APO"],
  PRUM: ["Prumadas","INS"], SPDA: ["SPDA","INS"], SIST: ["Sistemas","INS"], EXAUST: ["Exaustão","INS"],
  ENERGIA: ["Energia","INS"], ELEV: ["Elevadores","INS"], INCENDIO: ["Incêndio","INS"], CENTRAIS: ["Centrais","INS"],
  TELECOM: ["Telecomunicações","INS"], RETIRADA: ["Desmobilização","ENT"], COM: ["Comissionamento","ENT"],
  DOC: ["Documentação","ENT"], CORR: ["Correções","ENT"], RESERVA: ["Reserva","ENT"], ENTREGA: ["Entrega","ENT"],
};

// O código antes de "__" identifica o pacote original. Sem esse vínculo, só
// consolide famílias inequívocas. Nunca misture locais pelo nome ou pela data.
function infer(name) {
  const text = String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(agua fria|agua quente|esgoto|hidraulica|hidrossanitaria)\b/.test(text)) return "HID";
  if (/\b(cabeamento|passagem de (fios|cabos))\b/.test(text)) return "CAB";
  if (/\b(eletrica|eletricas|eletrodutos?)\b/.test(text)) return "ELE";
  if (/\b(alvenaria)\b/.test(text)) return "ALV";
  if (/\b(esquadrias?)\b/.test(text)) return "ESQ";
  return "";
}

export function packageVisual(name) {
  const tag = name.trim().split(/[ .-]/)[0].toUpperCase();
  const known = Object.hasOwn(fronts, tag) ? tag : infer(name);
  const stage = fronts[known]?.[1] || (Object.hasOwn(stages, tag) ? tag : "");
  return { tag, stage, color: fronts[known]?.[2] || stages[stage]?.[1] || "#087f79" };
}

export function frontOf(a) {
  if (a.packageName) {
    const visual = packageVisual(a.packageName);
    return { ...visual, key: "code:" + a.code.split("__")[0], label: a.packageName, color: a.packageColor || visual.color };
  }
  const code = String(a.code ?? "").trim().toUpperCase();
  const root = code.split("__")[0];
  const token = root.split("-")[0];
  const known = Object.hasOwn(fronts, token);
  const tag = known ? token : infer(a.name);
  const [label, stage, color] = fronts[tag] ?? [a.name || code, "", ""];
  const explicit = root && (code.includes("__") || (known && root !== token));
  const key = explicit ? "code:" + root : tag && a.location_id ? "family:" + tag : "single:" + a.id;
  return { key, tag, label, stage, color: color || stages[stage]?.[1] || "" };
}
export function frontKey(a) {
  return JSON.stringify([a.baseline_id, a.location_id, frontOf(a).key, a.planned_start, a.planned_finish]);
}

export function groupBars(tasks, level) {
  const buckets = new Map();
  for (const a of tasks) {
    const f = frontOf(a);
    const key = level === "service" ? a.id : level === "stage" && f.stage
      ? JSON.stringify([a.baseline_id, a.location_id, f.stage]) : frontKey(a);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(a);
  }
  const out = [];
  function collect(members, finish) {
    const a = members[0], f = frontOf(a);
    const stage = level === "stage" && f.stage;
    const grouped = members.length > 1;
    const label = stage ? stages[stage][0] : f.label;
    const code = stage || f.tag || String(a.code ?? "").split("__")[0];
    const color = stage ? stages[stage][1] : f.color;
    const series = level === "service" ? a.service_id : stage || f.tag || a.service_id;
    // O progresso de cada serviço continua acessível no painel. A faixa
    // agrupada mostra a quantidade de concluídos, sem inventar pesos físicos.
    const done = members.filter(m => Number(m.progress) >= 100).length;
    const baseStart = members.reduce((v,m) => [v, m.baseStart ?? m.planned_start].sort()[0], a.baseStart ?? a.planned_start);
    const baseFinish = members.reduce((v,m) => [v, m.baseFinish ?? m.planned_finish].sort()[1], a.baseFinish ?? a.planned_finish);
    const total = members.reduce((sum,m) => sum + Math.round(Number(m.planned_cost || 0)*100),0)/100;
    out.push({
      ...a, members, series, color, tag: code, label, done, level,
      name: grouped || stage ? label : a.name, planned_finish: finish, planned_cost: total,
      baseStart, baseFinish, progress: grouped ? 100 * done / members.length : a.progress,
      locked: members.find(m=>m.locked)?.locked ?? null,
    });
  }
  for (const bucket of buckets.values()) {
    bucket.sort((a,b)=>a.planned_start.localeCompare(b.planned_start) || a.sort_order-b.sort_order);
    let batch = [], end = "";
    for (const a of bucket) {
      // Na visão gerencial, uma pausa real entre pacotes deve continuar visível.
      if (batch.length && a.planned_start > end) {
        collect(batch, end);
        batch = [];
        end = "";
      }
      batch.push(a);
      if (a.planned_finish > end) end = a.planned_finish;
    }
    collect(batch, end);
  }
  return out.sort((a,b)=>a.planned_start.localeCompare(b.planned_start) || a.sort_order-b.sort_order);
}
