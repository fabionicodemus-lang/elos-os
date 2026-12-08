# Inventário de entidades — Koper

> Memória viva do projeto (Seção 15 da constituição). Reconstruído em 2026-07-31 a partir do histórico de commits de `feature/koper-connector-bootstrap` e dos logs de diagnóstico do Railway — ver `docs/koper-progress.md` para o relato completo do ciclo que gerou cada linha. Atualizar esta tabela a cada avanço, não só ao final da entidade.

---

## `stock_request` — Solicitações de estoque

| Campo | Conteúdo |
|---|---|
| módulo do Koper | Suprimentos |
| rota visual (listagem) | `https://app.koper.com.br/suprimentos/solicitacoes/` (chegada via clique: abrir menu "Suprimentos" → clicar item visível "Solicitações"; não há link/rota direta detectável no DOM) |
| rota visual (detalhe) | `https://app.koper.com.br/suprimentos/solicitacoes/{requestId}` (ex.: `.../8649`), alcançada clicando na linha (`table tbody tr`) da listagem |
| endpoint (listagem) | `GET https://api.koper.com.br/stock/v1/request` — **REST, não GraphQL** (ver `CLAUDE.md`, Seção 18) |
| endpoint (detalhe) | `GET https://api.koper.com.br/stock/v1/product_request?requestId={numero}` — **endpoint diferente do de listagem**, não é `/stock/v1/request/{id}` |
| operação | N/A (REST simples, sem `operationName`) |
| variáveis — listagem (query params confirmados) | `group=request`, `limit=25`, `offset=0`, `open=yes`, `orderFlag=desc`, `orderby=requestDate`, `typeDate=requestDate`, além de `accessToken` e `cb` (cache-buster, tratar como sensível por segurança) |
| variáveis — detalhe (query params confirmados) | `requestId={numero}` (obrigatório, ex. `8649`), `group=request`, `appVersion`, `visited-page` (caminho da tela atual), além de `accessToken` e `cb` |
| paginação | **Confirmada ponta a ponta.** Rolagem infinita na interface; `limit=25`, primeira página `offset=0`, segunda página `offset=25`, ambas com 25 registros e `itemsAmount=73` no conjunto ativo. Avançar o offset em passos de 25 até acumular `itemsAmount` ou a página retornar menos que o limite. |
| campos principais — listagem (confirmados na resposta) | `itemsAmount`; por item em `requests[]`: `requestId`, `requestAuxId`, `stockPlaceId`, `stockPlaceName`, `productAmount`, `requestDate`, `deadline`, `status`, `userName`, `userId`, `isUrgent`, `userAbbreviation`, `notApprovedAmount`, `isDraft`, `deadlinePeriod` |
| campos principais — detalhe (confirmados na resposta) | `itemsAmount`, `stockPlaceName`, `requestDate`, `userName`, `userId`, `deadline`, `showDeadline`, `stockPlaceId`, `techAssistId`, `buildMonitoringId`, `isDraft`, `requestId`, `status`, `requestAuxId`, `notApprovedAmount`, `commentRequest`, `filename`, `fileId`, e **itens** em `products[]`: `productId`, `productName`, `productFullName`, `mainProductId`, `genericProdSeq`, `prodReference`, `productAmount`, `prodFinished`, `prodCanceled`, `prodCancelRequest`, `approvedTransf`, `approvedPurchase`, `productRequestId`, `approvedAmount`, `approvedDate`, `approvedUserName`, `historyId`, `historyMessage`, `unitMeasureId`, `symbol`, `inputId`, `inputUnit`, `specialMeasure`, `comments`, `totalComments`, `enabledToCancel`, `measures`, e serviços em `products[].services[]`: `itemMonitInputId`, `monitInputPchId`, `inputAmount` |
| campos visíveis na tela (não necessariamente 1:1 com a API) | Solicitação (nº, ex. `#10531`), Local De Consumo, Quantidade, Solicitado Em, Entregar Até, Status |
| identificador | **Confirmado para leitura e futura staging:** `requestId` é o número público usado na rota visual e no endpoint de detalhe, variando por solicitação. `requestAuxId` apresentou valor `2` em toda a amostra do Flow e não identifica o registro. Usar `requestId` como `koper_id`, sempre junto do `enterpriseId` de origem no isolamento multiempresa. |
| relacionamentos | `stockPlaceId` → local de estoque/obra (nome em `stockPlaceName`; amostra observada inclui "Escritório Central" e "Soul Residence" — indica que `stockPlaceId` pode misturar centros administrativos e empreendimentos, não só obras); `userId` → usuário solicitante (nome em `userName`, abreviação em `userAbbreviation`); `products[].productId` → produto/material; `techAssistId`, `buildMonitoringId` → possíveis vínculos com assistência técnica e monitoramento de obra, ainda não investigados |
| volume encontrado | Flow: **902 solicitações**, sendo 73 com `open=yes` e 829 com `open=no`. Páginas 1 e 2 do conjunto ativo confirmadas (25 registros cada); histórico observado até pelo menos 27/09/2024. |
| endpoint relacionado observado | `GET https://api.koper.com.br/stock/v1/stock_place` (`accessToken`, `cb`) — provável listagem de locais de estoque para filtro; não investigado a fundo ainda |
| tabela staging | Não criada. |
| tabela final Elos OS | Não definida. |
| status | **descoberta fechada para revisão:** listagem, detalhe, filtros ativo/finalizado, volumes, identificador e paginação confirmados. Nenhuma staging ou gravação no Elos OS iniciada. |

---

## `engineering_work` — Obras (módulo Engenharia)

> Mapeado manualmente pelo Fábio via prints em 2026-07-31, não por diagnóstico automatizado. Ver `docs/koper-progress.md`, ciclo "Mapeamento manual — módulo Engenharia e seletor de empresa".

| Campo | Conteúdo |
|---|---|
| módulo do Koper | Engenharia |
| rota visual | `https://app.koper.com.br/engenharia/obras` (caminho: ícone "Engenharia" na barra vertical esquerda → "Obras" no submenu) |
| endpoint | não descoberto |
| empresa observada | Bossa Empreendimentos |
| obras observadas | ESCRITÓRIO CENTRAL (Itapema-SC, Edifício Comercial, sem data de conclusão); SOUL RESIDENCE (Itapema-SC, Edifício Residencial, conclusão 28/10/2023) |
| campos visíveis na tela | nome da obra, localização, tipo, data de conclusão; card com botão "VER MAIS DETALHES"; controles: "ORDENAR POR" (padrão "Nome da obra A-Z"), "Pesquisar em obras", "+ OBRA", "VER FINALIZADAS", contador "Número de registros" |
| menu lateral do módulo (não explorado ainda) | Obras, Orçamentos de obra, Planejamento de obra, Acompanhamento de obra, Diário de obra, Ordens de produção, Contratos e medições (com submenu), Cadastros (com submenu) |
| status | **rota visual confirmada; API ainda não descoberta** |

## Entidade transversal — Empresas do Koper (escopo multi-empresa)

> **Achado crítico, mapeado manualmente em 2026-07-31.** Cada empreendimento da Bossa é tratado no Koper como uma **empresa separada**, não como uma obra dentro de uma única empresa. Isso afeta todo o desenho do conector — ver `CLAUDE.md`, Seção 18, e `docs/koper-progress.md` para a implicação completa.

| Campo | Conteúdo |
|---|---|
| comportamento | seletor de empresa ativa no canto superior direito da interface; a empresa selecionada define o escopo de todos os dados carregados nas telas e (presumivelmente) nas chamadas de API |
| escopo confirmado via `GET /administrative/v1/multi_company` | **Bossa Empreendimentos** — `enterpriseId=1645acb2-de18-11ed-bf03-8af8dfac4eab`, `branchId=804490ce-c492-4b11-8524-eaf8ee448d61`; **Flow Aptos - Bossa** — `enterpriseId=6d3b4724-5880-11ee-827d-1219c832db49`, `branchId=1c527099-2e63-465f-b97a-772e36a93d8c`; **Alma Seahouses - Bossa** — `enterpriseId=ec9ed276-742a-11ef-8533-1219c832db49`, `branchId=055e4192-07b9-46e7-a95f-4d0fd0130c98` |
| endpoints confirmados | `GET https://api.koper.com.br/administrative/v1/enterprise` retorna a empresa ativa e seus dados; `GET https://api.koper.com.br/administrative/v1/multi_company` retorna a lista das três empresas autorizadas |
| identificador | `enterpriseId` confirmado como ID de empresa exposto por ambos os endpoints; `branchId` também deve ser preservado como identificador de filial/contexto. Nunca usar posição no menu ou nome como chave. |
| mecanismo de troca confirmado | caminho visual: empresa ativa → **Acessar outra empresa** → cartão `data-testid="multiCompaniesModal"` → **Acessar esta empresa**. Endpoint: `POST https://api.koper.com.br/login/change_company`; corpo JSON com `accessToken`, `toEnterpriseId`, `changeCompany`. Allowlist valida `toEnterpriseId`; token nunca é registrado. Troca Bossa → Flow confirmada por `activeCompanyAfter="Flow Aptos - Bossa"`. |
| status | **descoberto e confirmado para Flow: lista, IDs, caminho visual, endpoint, corpo e confirmação pós-troca** |

---


## `quotation` — Orçamentos/cotações de compra

| Campo | Conteúdo |
|---|---|
| módulo do Koper | Compras |
| rota visual ativa | `/compras/orcamentos` — título “Orçamentos Recebidos”; visualizações por produtos, fornecedores e conjunto de orçamento |
| rota visual finalizada | `/compras/orcamentos/finalizados` — título “Orçamentos” |
| endpoint de listagem | `GET https://api.koper.com.br/purchase/v1/budget` — REST |
| endpoints relacionados | `GET /purchase/v1/budget_negotiation`; `GET /purchase/v1/supplier` |
| query finalizada observada | chaves `budgetId`, `initialDate`, `finalDate`, `limit`, `offset`, `orderFlag`, `orderby`, `typeDate`; valores ainda não capturados |
| campos visíveis na listagem | Código, Fornecedor, Data Orçamento, Data Resposta, Qtd. Produtos, Valor Total |
| detalhe visual observado | orçamento 3268; informações gerais; etapas Produtos, Frete e Pagamento; código do fornecedor, datas, validade, itens, quantidades, preços, descontos, prazo e total |
| endpoint de detalhe | `GET https://api.koper.com.br/purchase/v1/budget?budgetId={id}&group=request` — **confirmado via HAR 2026-07-31.** Não depende de clicar na linha virtualizada; basta listar (`budgetId=all`) e chamar por `budgetId`. Corpo do detalhe ainda não capturado. |
| identificador | `budgetId` (usado tanto na listagem `budgetId=all` quanto no detalhe `budgetId={id}`) |
| paginação | listagem: `limit=25`/`offset` em passos de 25, `budgetAmount=440` no Flow (confirmado antes) |
| volume | 440 orçamentos históricos no Flow |
| tabela staging | não criada |
| status | **rota, endpoints (listagem + detalhe) e paginação confirmados via HAR.** Bloqueio do crawl visual da 3268 resolvido — ver `docs/koper-api-map.md`. Falta capturar o corpo do detalhe. |


## Todas as demais entidades do fluxo prioritário

Ainda **não iniciado**: cotação, participantes/preços, pedido de compra, recebimento, nota fiscal, conta a pagar, pagamento — e toda a Fase 2 (cadastros-base: empresas, empreendimentos, obras, centros de custo, etapas, fornecedores, clientes, unidades imobiliárias, usuários).

| entidade | status |
|---|---|
| cadastros-base (Fase 2) | **rotas mapeadas via HAR** (`enterprise`, `multi_company`, `user`, `supplier`, `stock_place`, `sector`, `item_chart_account`, `account`, `tags`) — ver `docs/koper-api-map.md`; corpos de vários já capturados |
| quotation (cotação) | **rota listagem + detalhe confirmadas** (`purchase/v1/budget`) — falta corpo do detalhe |
| purchase_order (pedido de compra) | **rota mapeada** (`purchase/v1/purchase_order`, `purchase`, `service_order`, `supply/v2/purchases/details/{id}`) — falta corpo |
| receipt (recebimento/entrada) | **rota mapeada** (`stock/v1/entry`, `pending_entry`, `product_entry`, `temp_entry`) — falta corpo |
| invoice (nota fiscal) | **rota + corpo capturados** (`financial/v1/xml_invoice?invoiceId=` — inclui XML, produtos, impostos, fornecedor, duplicatas) — ver api-map |
| accounts_payable (conta a pagar) | **rota + corpo capturados** (`financial/v1/bills_to_pay` + `/events`) — ver api-map |
| payment (pagamento) | dados de pagamento aparecem embutidos em `bills_to_pay.bills[]` (`paymentDate`, `paymentValue`, `paymentType`, `isPaid`) e em `xml_invoice.bill.duplicates[]`; entidade própria não confirmada |
| comercial / contas a receber (Fase 5) | não iniciado — **lembrete:** antes de desenhar qualquer estrutura de recebíveis/CUB, rodar grep por `CUB`, `receb`, `correc`, `INCC`, `IPCA` no repositório (Seção 11 da constituição); já existem migrations `supabase/migrations/20260723_0007_koper_receivable_details.sql` e `20260723_0007_koper_receivables_audit.sql` que precisam ser revisadas antes de duplicar trabalho. |


## Confirmação multiempresa — Flow (2026-07-31)

A entidade `stock_request` foi confirmada dentro do contexto `Flow Aptos - Bossa`. Após a troca controlada de empresa, a interface chegou a `/suprimentos/solicitacoes/` e executou `GET https://api.koper.com.br/stock/v1/request` com as mesmas chaves de paginação, filtro e ordenação observadas no contexto Bossa. Portanto, a descoberta do contrato de listagem pode ser reutilizada, mas toda extração e staging deve guardar o `enterpriseId` de origem e executar uma empresa por vez. Volume e amostra de IDs do Flow ainda precisam ser medidos.


## Solicitações do Flow — contrato de listagem fechado em 2026-07-31

| conjunto | filtro | total | página observada | status observados |
|---|---:|---:|---:|---|
| não finalizadas | `open=yes` | 73 | `limit=25&offset=0` e `offset=25` | Aberto; Aprovado totalmente; Aprovado parcialmente; Rascunho (`isDraft=true`) |
| finalizadas/canceladas | `open=no` | 829 | `limit=25&offset=0` | Finalizado; Cancelado |

Total conhecido: **902 solicitações** no contexto `Flow Aptos - Bossa`.

A rota de finalizadas é `/suprimentos/solicitacoes/finalizadas`, mas o endpoint permanece `GET /stock/v1/request`. O seletor entre os conjuntos é o parâmetro `open`.

Mapeamento de identidade confirmado:
- `requestId`: identificador/número público da solicitação e candidato a `koper_id`;
- `requestAuxId`: valor 2 em toda a amostra; não identifica a solicitação;
- `stockPlaceId=169`: local `Flow Aptos`;
- cada registro migrado também deve carregar o `enterpriseId` do Flow para isolamento multiempresa.

A paginação foi validada ponta a ponta pela rolagem infinita da interface: `limit=25`, `offset=0` e depois `offset=25`, com 25 registros distintos em cada resposta e `itemsAmount=73`. O extrator deve incrementar o offset em 25 até acumular `itemsAmount` ou receber página menor que o limite.


## Orçamentos finalizados — estrutura do filtro de período

Rota visual confirmada: `/compras/orcamentos/finalizados`.

A inspeção sanitizada do DOM distinguiu dois componentes que antes eram confundidos:

| Função | Estrutura observada | Texto atual |
|---|---|---|
| Fornecedor | `div.dropdown.custom-select > a.dropdown-toggle` | `Todos` |
| Período | `div.dropdown > div.input-default.dropdown-toggle` | `01/07/2026 - 31/07/2026` |
| Pesquisa | `input.form-control[type=search]` | vazio |

Consequência para o extrator: o filtro de período é um dropdown customizado e não deve ser tratado como `<select>`. A opção `Todos` vista no topo sem abrir o calendário pertence ao filtro de fornecedor.

Consulta histórica observada antes da alteração do período:

- endpoint: `GET /purchase/v1/budget`;
- `budgetId=all`;
- `initialDate=2026-07-01 00:00:00`;
- `finalDate=2026-07-31 23:59:59`;
- `limit=25`, `offset=0`;
- `orderFlag=desc`, `orderby=budgetId`;
- `typeDate=budgetDate`;
- resposta: 404 no período, sem `itemsAmount`.

Ainda pendente: abrir o dropdown de período, inventariar suas opções/estrutura e confirmar a query produzida pela opção `Todos`, inclusive paginação e total histórico.


### Bloqueio na opção “Todos” do período

O botão do período é localizável e pode ser aberto por `div.input-default.dropdown-toggle` contendo um intervalo de datas. Entretanto, a opção `Todos` do popover não foi encontrada:

- como descendente do dropdown;
- como texto visível alinhado abaixo do botão;
- nem por seleção textual global sem risco de confusão com o filtro de fornecedor.

Nenhuma nova chamada a `GET /purchase/v1/budget` foi disparada. As leituras observadas continuaram restritas a julho de 2026 e retornaram 404. Ainda não está confirmado se selecionar `Todos` remove `initialDate`/`finalDate`, envia valores vazios ou utiliza outro parâmetro.


### Opções confirmadas do filtro de período

Abertura manual do dropdown de `Data orçamento` confirmou a ordem visual:

1. `Todos`;
2. `Hoje`;
3. `Semana atual`;
4. `Mês atual`;
5. `Últimos 7 dias`;
6. `Últimos 30 dias`;
7. `Período específico`.

A primeira opção começa imediatamente abaixo do controle que exibe o intervalo. A estratégia de clique relativo foi implementada, mas a sessão Browserless encerrou antes do resultado; a alteração dos parâmetros da API continua pendente de confirmação.


## Orçamentos finalizados do Flow — contrato de listagem confirmado

Empresa: `Flow Aptos - Bossa`.

Endpoint:

`GET https://api.koper.com.br/purchase/v1/budget`

Consulta para o filtro `Todos`:

| Parâmetro | Valor |
|---|---|
| `budgetId` | `all` |
| `limit` | `25` |
| `offset` | `0`, depois `25` |
| `orderFlag` | `desc` |
| `orderby` | `budgetId` |
| `initialDate` | ausente |
| `finalDate` | ausente |
| `typeDate` | ausente |

Estrutura de resposta confirmada:

- `budgetAmount`: total histórico, **440**;
- `budgets`: página de registros;
- 25 registros por página;
- campos observados: `budgetId`, `supplierId`, `buildMonitoringId`, `budgetDate`, `responseDate`, `productAmount`, `totalValue`;
- `responseDate` e `totalValue` podem ser nulos;
- `buildMonitoringId` pode ser nulo.

Paginação visual confirmada: a rolagem infinita incrementa `offset` em 25. As duas primeiras páginas retornaram 25 IDs distintos cada. O extrator deve continuar em `offset += 25` até acumular `budgetAmount` ou receber página menor que `limit`.


### Alvo visual do detalhe da cotação

Estrutura confirmada para o código 3268 na primeira página:

- célula: `td.ng-binding`;
- linha: `tr.ng-scope`;
- sem link ou atributo declarativo de navegação;
- abertura provavelmente controlada por listener JavaScript da linha.

Para o próximo diagnóstico, o detalhe deve ser aberto clicando no `tr` pai enquanto a primeira página ainda está visível, antes da rolagem que carrega `offset=25`.


## 2026-12-08 — Entradas de estoque no espelho diário

- Listagem: GET `/stock/v1/entry`, `orderFlag=asc`, `orderby=stockMovementId`, páginas de 1.000 via `limit/offset`; array `entries`, total `amountEntry`, chave `stockMovementId`.
- Detalhe: GET `/stock/v1/product_entry`, `entryId=<stockMovementId>`, `pending=false`; produtos em `products`, vínculos a NF-e e recibos, local de destino, data e usuário do movimento.
- Entidades de destino: `mirror.stock_entry` e `mirror.stock_entry_detail`, com prefixo de empresa. O coletor apenas atualiza staging.
- Coleta real: Bossa 1.075, Flow 1.739, Alma 146; todos os detalhes presentes, zero falhas e zero listas incompletas. Código `0c1f023e2f3c4341937b50e1a0f60714cd32806b`; execução `e5368f88-6c6f-4de4-ae5c-c846a6f4c00e`.
- Flow: 206 entradas ausentes na fonte antiga; 91 entradas conciliadas originaram 93 recebimentos históricos e 167 itens. 115 entradas deste conjunto permanecem pendentes. Saldo físico atual depende também de saídas, consumos e transferências e ainda não foi conciliado.
