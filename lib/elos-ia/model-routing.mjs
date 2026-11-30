// Intent routing is local: no extra model call, no cost, no data sent to a classifier.
export const MODEL_PROFILES = {
  simple: { model: "gpt-6-luna", effort: "low" },
  document: { model: "gpt-6.1-terra", effort: "medium" },
  analysis: { model: "gpt-6.2-sol", effort: "medium" },
  review: { model: "gpt-6.2-astra", effort: "high" },
};

export function selectModelProfile(question, hasAttachments = false, history = []) {
  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const q = normalize(question);
  // Explicit audit/review of complex results. No automatic replay of actions.
  if (/\b(audit\w*|segunda revisao|revisao adicional|revisao profunda|revisao rigorosa|analise critica|analise detalhada de risco|revisao independente)\b/.test(q)
    || (/\b(revis\w*|valid\w*|confir\w*|verifi\w*|investig\w*)\b/.test(q)&&/\b(divergenc\w*|inconsistenc\w*|risco\w*|complex\w*)\b/.test(q))) return "review";
  if (hasAttachments) return "document";
  if (/\b(analise|analisa|analisar|compare|comparacao|comparar|simul\w*|projec\w*|previs\w*|preve\w*|viabilidade|rentabilidade|lucro|lucrar|risco\w*|atras\w*|estrateg\w*|revis\w*|concili\w*|renegoci\w*|planej\w*|explique|explica|recomend\w*|fluxo de caixa|prepare|lanc\w*|cadastr\w*|atualiz\w*|calcule|calcul\w*)\b/.test(q)) return "analysis";
  if (/^(e |entao |agora |tambem |por que|porque|como assim|detalhe|continue|e se)/.test(q)) {
    const previous = Array.isArray(history) ? history.filter(h=>h?.role==="user").at(-1)?.content : "";
    if (previous && normalize(previous)!==q) {
      const prior=selectModelProfile(previous,false,[]);
      return prior==="simple"?"simple":"analysis";
    }
    return "analysis";
  }
  // Only clearly routine retrieval stays on Luna. Ambiguous work gets Sol.
  if (/^(qual|quais|quanto|quantos|quantas|liste|listar|mostre|me mostre|quem|quando|onde|tem|existe|ha|saldo|total)\b/.test(q)) return "simple";
  return "analysis";
}
