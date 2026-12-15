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

## Saldo por contrato e serviço

O cálculo reconhece os títulos ligados diretamente à medição e os vinculados por nota manual aprovada. A medição direta tem prioridade. O vínculo pela nota exige o mesmo fornecedor, contrato da obra e apropriação no serviço contratado. Coincidência de nome, valor ou fornecedor isoladamente não permite abater um contrato.

Em cada serviço, a cobertura soma o realizado líquido de estornos e o saldo dos títulos em aberto. O valor medido sem cobertura segue o vencimento contratual. A parte ainda não medida e sem cobertura segue o cronograma. Assim, um adiantamento acima da medição reduz também o saldo a medir, sem compensar outro serviço. Títulos já utilizados no contrato ficam fora do abatimento de pedidos por fornecedor.

## Pedidos de compra e saídas

- `purchase-orders.mjs`: pedidos emitidos e ainda sem nota entram no comprometido (`kind: purchase_order`) na data do pedido + 30 dias.
- `engine.mjs` divide o a comprometer em `toBuy` (falta comprar) e `toHire` (falta contratar); a soma é sempre o a comprometer.
- `outflow.mjs`: visão do Financeiro (Previsão de Saídas) por grau de certeza. Detalhes em `docs/previsao-financeira/07-fase-7.md`.

## Saldos a conferir

Na previsão por cronograma, o saldo positivo do orçamento após realizado, contas em aberto e demais compromissos fica em `reviewBalance` quando há ao menos uma atividade vinculada e todas atingiram 100% na data de corte. Ele fica fora das saídas mensais, do custo projetado e das estimativas de compra ou contratação. A medição não dá baixa em títulos. Um novo compromisso consome o saldo e a reabertura de qualquer atividade recoloca a estimativa no cronograma. Uma consulta incompleta impede a separação dos saldos. Se o histórico de um título divergir, o aviso continua visível e o bloqueio afeta os serviços ligados a ele. Títulos cancelados sem eventos financeiros não geram saídas nem bloqueiam a conferência.

A regra preserva a previsão por parcelas, por prazo fixo e o tratamento de serviços sem cronograma. A conferência de documentos de previsão importados com número e fornecedor iguais aos de uma nota cancelada é apenas informativa. Essas parcelas permanecem nas contas em aberto.
