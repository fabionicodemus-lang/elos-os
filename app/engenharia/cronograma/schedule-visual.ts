import type { ScheduleServiceOption } from "./schedule-dialogs";

type ServiceVisualReference = {
  abbreviation: string;
  color: string;
  textColor: "#111827" | "#ffffff";
  codes: string[];
  terms: string[];
};

const serviceVisualReferences: ServiceVisualReference[] = [
  { abbreviation: "ALV", color: "#e0e0e0", textColor: "#111827", codes: ["ALV"], terms: ["alvenaria interna", "alvenaria"] },
  { abbreviation: "ELE", color: "#ffd54f", textColor: "#111827", codes: ["ELE"], terms: ["inst eletricas", "instalacoes eletricas", "instalacao eletrica", "acabamento eletrico", "acabamento eletrica"] },
  { abbreviation: "HID", color: "#4fc3f7", textColor: "#111827", codes: ["HID"], terms: ["hidrossanit", "inst hidraul", "instalacoes hidraul"] },
  { abbreviation: "CPI", color: "#bcaaa4", textColor: "#111827", codes: ["CPI"], terms: ["contrapiso"] },
  { abbreviation: "RBI", color: "#ffb74d", textColor: "#111827", codes: ["RBI"], terms: ["reboco interno"] },
  { abbreviation: "CER", color: "#d7bc8a", textColor: "#111827", codes: ["CER"], terms: ["revestimento ceramico"] },
  { abbreviation: "FRG", color: "#ce93d8", textColor: "#111827", codes: ["FRG"], terms: ["forro de gesso", "forro gesso"] },
  { abbreviation: "PPO", color: "#595959", textColor: "#ffffff", codes: ["PPO"], terms: ["piso porcelanato", "porcelanato"] },
  { abbreviation: "PII", color: "#aed581", textColor: "#111827", codes: ["PII"], terms: ["pintura interna"] },
  { abbreviation: "ESQ", color: "#80deea", textColor: "#111827", codes: ["ESQ"], terms: ["esquadrias", "esquadria"] },
  { abbreviation: "POR", color: "#f48fb1", textColor: "#111827", codes: ["POR"], terms: ["portas e rodapes", "portas rodapes", "porta e rodape"] },
  { abbreviation: "UDP", color: "#a5d6a7", textColor: "#111827", codes: ["UDP"], terms: ["ultima demao de pintura", "ultima demao", "demao final"] },
  { abbreviation: "LMP", color: "#bdbdbd", textColor: "#111827", codes: ["LMP"], terms: ["limpeza final"] },
  { abbreviation: "RBE", color: "#bf360c", textColor: "#ffffff", codes: ["RBE"], terms: ["reboco externo"] },
  { abbreviation: "PIE", color: "#1b5e20", textColor: "#ffffff", codes: ["PIE"], terms: ["pintura externa"] },
];

export function normalizeServiceText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function fallbackServiceColor(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  return `hsl(${Math.abs(hash) % 300 + 20} 52% 43%)`;
}

export function serviceVisual(service: ScheduleServiceOption | null | undefined, fallbackValue = "") {
  const code = normalizeServiceText(service?.code ?? "").replace(/\s/g, "").toUpperCase();
  const description = normalizeServiceText(`${service?.description ?? ""} ${fallbackValue}`);
  const reference = serviceVisualReferences.find((item) => item.codes.includes(code) || item.terms.some((term) => description.includes(term)));
  const fallbackLabel = service?.code || normalizeServiceText(service?.description || fallbackValue)
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 3)
    .toUpperCase() || "SRV";

  return {
    abbreviation: reference?.abbreviation ?? fallbackLabel,
    color: reference?.color ?? fallbackServiceColor(service?.id || fallbackValue || fallbackLabel),
    textColor: reference?.textColor ?? "#ffffff",
  };
}
