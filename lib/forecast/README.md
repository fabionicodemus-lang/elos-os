# Motor unificado de previsão

Este diretório contém o único motor de previsão financeira do Elos OS.

## Regra de arquitetura

- `engine.mjs`: funções puras, sem Supabase, React ou efeitos colaterais.
- `server.ts`: carrega e normaliza orçamento, cronograma, contratos, medições e payables.
- páginas de Engenharia e Financeiro apenas apresentam o resultado retornado pelo motor.

## Fronteira anti-dupla-contagem

```text
Realizado = payables pagas
Comprometido = payables abertas + compromissos ainda não faturados
A comprometer = máximo(0, orçamento − realizado − comprometido)
Projetado Engenharia no Fluxo = comprometido ainda não faturado + a comprometer
```

Payables abertas nunca entram na série `Projetado Engenharia`, pois já estão na série financeira `A realizar`.

## Pedidos de compra e saídas

- `purchase-orders.mjs`: pedidos emitidos e ainda sem nota entram no comprometido (`kind: purchase_order`) na data do pedido + 30 dias.
- `engine.mjs` divide o a comprometer em `toBuy` (falta comprar) e `toHire` (falta contratar); a soma é sempre o a comprometer.
- `outflow.mjs`: visão do Financeiro (Previsão de Saídas) por grau de certeza. Detalhes em `docs/previsao-financeira/07-fase-7.md`.
