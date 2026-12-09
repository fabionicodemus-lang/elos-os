export function nextSefazSync(statusCode: string, lastNsu: string, maxNsu: string, now = Date.now()) {
  const exhausted = statusCode === "137" || statusCode === "656" || lastNsu === maxNsu;
  return new Date(now + (exhausted ? 65 : 5) * 60_000).toISOString();
}
export function sefazStatusMessage(statusCode: string, documents: number, full: number) {
  if (statusCode === "656") return "SEFAZ solicitou uma pausa por consumo indevido. Nova consulta em pelo menos 1 hora; não repita a consulta em outro sistema.";
  if (statusCode === "137") return "Consulta concluída: nenhuma nova nota disponível. A próxima consulta respeitará o intervalo da SEFAZ.";
  return `${documents} documento(s) recebido(s); ${full} XML(s) completo(s).`;
}
