# Elos OS — modelos de IA e cenários de custo

Consulta de preços: 30/11/2026. Valores Standard, USD por milhão de tokens, sem cache, impostos, câmbio real ou custos de infraestrutura. Câmbio de planejamento: R$ 5,50/US$, editável no simulador. Não é cotação cambial.

## Decisão recomendada

Usar Luna para consultas simples e avaliar GPT-6.2 Sol com raciocínio médio para documentos e análises. Reservar Astra para exceções identificadas por campos faltantes, divergências ou baixa cobertura. A revisão humana e validações de dados permanecem obrigatórias. É uma recomendação de arquitetura baseada em preços e compatibilidade, não um ranking de qualidade medido no Elos.

Não trocar toda a aplicação para o modelo mais caro. O problema observado envolve também o mapeamento: a extração do Paradise continha 3 tipologias e 10 áreas, mas a confirmação descartava as linhas sem preço/custo por m². Trocar o modelo não resolve essa perda.

## Tarifas consultadas

| Modelo | Entrada | Saída | Uso a avaliar |
|---|---:|---:|---|
| GPT-6 Luna | US$ 0.10 | US$ 0.50 | Atual; candidato para consultas simples |
| GPT-6.1 Terra | US$ 1.00 | US$ 5.00 | Candidato para leitura visual de documentos |
| GPT-6.2 Sol | US$ 2.00 | US$ 10.00 | Candidato recomendado para documentos e análises |
| GPT-6.2 Astra | US$ 8.00 | US$ 40.00 | Revisão de exceções complexas |
| Claude Haiku 5.5 | US$ 0.10 | US$ 0.50 | Alternativa econômica; tarifa até 100 mil tokens de entrada por chamada |
| Claude Sonnet 5.5 | US$ 2.00 | US$ 10.00 | Alternativa ao Sol; requer integração e avaliação |
| Claude Opus 5.5 | US$ 4.00 | US$ 20.00 | Alternativa para análise complexa |
| Gemini 4 Hydrogen | US$ 1.50 | US$ 7.50 | Alternativa intermediária; requer integração e avaliação |
| Gemini 4 Neon | US$ 3.00 | US$ 15.00 | Alternativa para análise complexa |

Haiku: acima de 100 mil tokens de entrada por chamada, entrada US$0,50 e saída US$2,50; não se aplica ao total mensal. Gemini 4 Carbon/Argon ficam fora da simulação por mudança promocional de preço em 01/12. Nenhum dado da AR foi enviado à Anthropic ou Google neste estudo.

## Premissas de consumo por tarefa completa

- Consulta: 10.000 tokens de entrada + 1.000 de saída.
- Documento: 50.000 + 5.000.
- Análise complexa: 80.000 + 8.000.

São hipóteses, não médias medidas. Incluem todas as rodadas e raciocínio cobrado; não multiplicar de novo por número de chamadas. Cada provedor tokeniza de forma diferente. PDFs podem consumir mais tokens que o texto visível. O mesmo volume normalizado permite comparar tarifas, mas não garante o mesmo custo real para a mesma tarefa.

Fórmula: (entrada × tarifa de entrada + saída × tarifa de saída) / 1.000.000. Sem desconto de cache. O simulador permite margem adicional para repetição, independente das escaladas.

Híbrido: consultas com Luna; documentos e análises com Sol; 10% de documentos e análises repetidos integralmente no Astra. A segunda passagem é adicional, não substitui o custo da primeira.

| Cenário por empresa/mês | Consultas | Documentos | Análises | Tudo Luna | Tudo Sol | Híbrido + revisão Astra |
|---|---:|---:|---:|---:|---:|---:|
| Piloto | 300 | 20 | 10 | US$ 0.72 | US$ 14.40 | US$ 8.01 |
| Operação média | 1000 | 100 | 50 | US$ 2.85 | US$ 57.00 | US$ 39.30 |
| Uso intenso | 3000 | 300 | 150 | US$ 8.55 | US$ 171.00 | US$ 117.90 |

No cenário médio: híbrido US$39,30 (~R$216,15) por empresa; 10 empresas US$393 (~R$2.161,50); 50 empresas US$1.965 (~R$10.807,50). Uma margem extra de 20% leva o híbrido médio a US$47,16 por empresa. O teto padrão do código, US$20/empresa/mês, seria insuficiente para esse cenário; conferir também o limite de 300 mil tokens/usuário/dia antes de ativar modelos mais caros.

## Exemplo do estudo de viabilidade

A tentativa registrada teve 45.864 tokens de entrada e 2.134 de saída, somados em duas chamadas. Sem cache, o mesmo volume custaria: Luna US$0,00565; Terra US$0,05653; Sol US$0,11307; Astra US$0,45227. São simulações sobre o volume observado; outros modelos podem consumir mais tokens de raciocínio ou mais rodadas. Não são execuções reais desses modelos.

## Qualidade e critério de escolha

O melhor modelo será o de menor custo por documento correto e revisável, não necessariamente por token. Comparar Luna, Terra, Sol e Astra primeiro evita desenvolver três integrações antes de medir benefício. Sonnet, Opus e Gemini são alternativas de segunda rodada.

Protocolo proposto: 30 documentos representativos e autorizados (10 viabilidades, 10 contratos de venda, 5 cotações e 5 contratos de serviço), com tabela de referência conferida por pessoa. Executar cada candidato três vezes, mesmas páginas e instruções; medir cobertura de linhas, acerto numérico, campos inventados, JSON válido, tempo p50/p95, erros, tokens e custo. Separar 10 documentos para avaliação final sem ajustar o prompt sobre eles.

Critérios mínimos propostos: nenhuma linha descartada silenciosamente; nenhuma invenção em campo financeiro crítico; erro numérico crítico sempre sinalizado para revisão; pelo menos 98% dos campos legíveis extraídos corretamente e 100% das divergências críticas encaminhadas para conferência. Atingir esses critérios exige medição; não há resultado prometido.

Exemplo de custo da comparação inicial: 4 modelos OpenAI × 30 documentos × 3 repetições, assumindo 50 mil tokens de entrada e 5 mil de saída em cada execução: US$74,93, aproximadamente R$412,09, antes de repetições adicionais. Não foi consumido esse orçamento.

## Implementação e limites desta entrega

Correção preparada com linhas parciais preservadas, edição do mesmo estudo, histórico de revisões e proteção contra sobrescrita concorrente. Preço por unidade e custo total por linha podem ser convertidos em valores por m² quando a área da própria linha é conhecida. Totais declarados permanecem separados de resultados calculados. Custos agregados que incluem apartamentos não devem ser somados novamente às áreas privativas.

O editor de documento apresenta o estudo importado sem os indicadores automáticos do simulador legado. Esses indicadores dependem de composição de custos e fluxo completos. Não foi criada integração automática entre dados incompletos e baseline aprovado.

Foi preparado perfil opcional ELOS_IA_DOCUMENT_MODEL/ELOS_IA_DOCUMENT_REASONING_EFFORT; sem configurar essas variáveis, o modelo atual é mantido. Tarifas internas atualizadas para Standard, com testes. O código anterior usava metade da tarifa Standard do Luna. Overrides de tarifas do ambiente, se houver, prevalecem e precisam ser conferidos antes da ativação.

Não houve benchmark entre modelos nem nova extração do PDF original nesta execução: as chaves de API não estão disponíveis neste ambiente de avaliação. A regressão usa o formato e as falhas observadas na extração já registrada. A habilitação do perfil depende da validação de acesso ao modelo, qualidade, latência e cotas; não foi feita troca global do modelo de produção.

## Fontes oficiais

- https://developers.openai.com/api/docs/pricing
- https://developers.openai.com/api/docs/models/gpt-6-luna
- https://developers.openai.com/api/docs/models/gpt-6.1-terra
- https://developers.openai.com/api/docs/models
- https://claude.com/pricing
- https://aistudio.google.com/docs/pricing
