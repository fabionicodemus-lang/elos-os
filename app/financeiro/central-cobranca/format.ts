// Textos e formatos compartilhados entre a página (servidor) e o painel de detalhes (cliente).
export const statusLabels: Record<string, string> = { prepared: "Preparada", registration_requested: "Registro solicitado", registered: "Registrada", failed: "Falha", cancellation_requested: "Cancelamento solicitado", cancelled: "Cancelada", open: "Em aberto", paid: "Quitada", pending: "Agendada", dispatching: "Envio em conferência", sent: "Enviada", delivered: "Entregue", opened: "Abertura detectada", read: "Leitura confirmada", initial: "Boleto", "d-1": "D−1", d0: "D0" };
export const statusLabel = (s: string | null | undefined) => s ? statusLabels[s] ?? s : "Sem cobrança";
export const money = (n: unknown) => Number(n ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const dateBR = (s: string | null | undefined) => s ? s.slice(0, 10).split("-").reverse().join("/") : "—";
export const instant = (s: string) => new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
export const isImported = (source: unknown) => source === "eobra" || source === "eobra_snapshot";
export const channelLabels: Record<string, string> = { default: "Padrão do empreendimento", both: "E-mail e WhatsApp", email: "Somente e-mail", whatsapp: "Somente WhatsApp", none: "Não enviar" };
