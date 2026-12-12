# Previsão financeira — Fase 7: previsão de saídas para o Financeiro

Decisões de Fábio em 11/12/2026:

1. Pedido de compra sem nota sai na **data do pedido + 30 dias**.
2. Valor com data já passada (título vencido, pedido com prazo vencido) vai para o **mês atual, com alerta**.
3. Os pedidos vêm dos **pedidos já importados no Elos** (`procurement_purchase_orders`).

## Nova tela

`Financeiro → Previsão de Saídas` (`/financeiro/previsao-saidas`, permissão `cashflow.view`).

Responde a uma pergunta: **quanto vai sair em cada mês e quanto disso já é certo**. As saídas futuras
são separadas em quatro camadas, da mais certa para a menos certa:

| Camada | Origem | Data |
| --- | --- | --- |
| Já lançado | títulos em aberto no contas a pagar | vencimento |
| Sem nota | pedidos de compra emitidos sem nota + saldo de contratos ainda não medido + retenções | pedido + 30 dias; contrato pelo cronograma + prazo do contrato |
| Falta comprar | parte material do “a comprometer” | 30 dias após o uso no cronograma |
| Falta contratar | parte mão de obra/empreitada do “a comprometer” | execução no cronograma + prazo padrão da obra |

A tela tem: obra selecionada ou todas as obras; período de 6, 12, 24 meses ou até o fim; cartões
(este mês, próximos 3 meses, até o fim, custo final × orçamento); pontos de atenção; gráfico empilhado;
mês a mês com detalhamento por serviço e pedidos de compra; quadro por serviço.

## Motor

### Pedidos de compra (`lib/forecast/purchase-orders.mjs`)

- Entram pedidos com status `issued`, `confirmed`, `partially_received` ou `received`.
- Pendente = total − máximo(`invoiced_amount`, NF-e vinculadas ao pedido).
- Pedido importado do Koper continua “emitido” depois que a nota é lançada, sem vínculo pedido → título
  (conferido no Flow: PC-1482 e PC-1488 já tinham os títulos lançados). Para não contar duas vezes,
  títulos do mesmo fornecedor lançados a partir da data do pedido, fora de medições, abatem os pedidos
  em aberto do mais antigo ao mais novo; cada título abate uma vez só.
- Rateio pelos serviços (`cost_center_service_id`) dos itens, descontada a parte cancelada; centros de
  incorporação ficam fora.

### Falta comprar × falta contratar (`splitToCommit` em `engine.mjs`)

- O orçamento de cada serviço é dividido pelo item: material + equipamento = compra; mão de obra +
  “outros” (empreitadas, fornecimento com instalação) = contratação.
- O que já foi gasto ou comprometido é classificado pela origem: pedido de compra e NF-e = material;
  medição, contrato e nota de serviço = contratação; recibos e títulos avulsos = sem classificação,
  divididos pela proporção do orçamento.
- `falta comprar + falta contratar = a comprometer`, sempre. A divisão só muda o rótulo e a data.
- Serviço em prazo fixo é todo “falta contratar”; serviço pelas parcelas continua sem a comprometer.
- Material que falta comprar: `materialPaymentDays = 30` — pago 30 dias após o uso no cronograma (decisão de Fábio, 11/12/2026; antes estava 0, no mês do uso).

### Saídas (`lib/forecast/outflow.mjs`)

Função pura que reorganiza o resultado do motor de uma ou mais obras. Não recalcula nada.
Valores de meses anteriores ao atual vão para o mês atual e são somados como atrasados.

## Efeito nas telas existentes

- O Fluxo de Caixa (série Projetado Engenharia) e a Previsão por serviço passam a ver os pedidos de
  compra sem nota no comprometido. O material a comprar continua 30 dias após o uso, como antes da Fase 7.
- Totais e custo final projetado não mudam: a soma das camadas é a mesma.

## Testes

- `lib/forecast/engine.test.mjs`: divisão material × contratação, estouro, prazo fixo, cronograma vencido.
- `lib/forecast/purchase-orders.test.mjs`: data + 30, rateio, nota vinculada, abatimento por título do fornecedor.
- `lib/forecast/outflow.test.mjs`: fechamento com o motor, atrasados no mês atual, horizonte, várias obras.

## Pendências

- Usar as datas do Planejamento de Suprimentos e do Plano de Contratações quando a obra tiver os planos
  (hoje Flow e Alma não têm; os planos são por insumo e exigem rateio insumo → serviço).
- Exportação para Excel.
- Pedidos importados com total zero (ex.: PC-1478, PC-1489 no Flow) não entram: falta preço no Koper.
- Usuário só com `cashflow.view` depende das permissões de leitura de engenharia/suprimentos (RLS) para
  ver a previsão completa — mesmo comportamento do Fluxo de Caixa.
