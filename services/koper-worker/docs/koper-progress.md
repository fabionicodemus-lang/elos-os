# Progresso — conector Koper

> **Nota sobre este documento.** Ele não existia até 2026-07-31, apesar da Seção 4 da constituição exigir seu preenchimento a cada ciclo desde o início do trabalho. Esta primeira versão foi **reconstruída retroativamente** a partir do histórico de commits da branch `feature/koper-connector-bootstrap` (42 commits, todos em 2026-07-30) e dos logs de deploy do Railway (projeto `powerful-joy`, serviço `koper-worker`). A partir de agora, todo ciclo novo é registrado aqui em tempo real, como a constituição exige.

---

## 2026-07-30 — Fundação do worker (PR #152)

Commits `d8a2dfe3` … `32cb8776` (11:18–11:22).

Criado o serviço `services/koper-worker` isolado da aplicação principal: pacote TypeScript estrito, validação de variáveis de ambiente com `zod`, conexão Playwright `connectOverCDP` ao Browserless, `GET /health`, `POST /diagnostics/browserless` protegido por Bearer token, Dockerfile para Railway, guia de deploy e Codespaces. Nenhuma leitura de dado do Koper ainda — só validação de que a infraestrutura (Browserless + Railway) funciona. PR #152 aberto para `main`, ainda não mesclado.

## 2026-07-30 — Login visual assistido, depois substituído

Commits `158df17e` … `ac562d99` (16:23–16:25).

Primeira tentativa: sessão visual temporária via Browserless (`liveUrl`) para login manual do Fábio, com timeout configurável. Funcionou, mas foi descartada horas depois.

Commits `63dded18` … `3fa21b61` (16:45–16:51).

**Hipótese:** dá para logar automaticamente com `KOPER_USERNAME`/`KOPER_PASSWORD` sem sessão visual, o que é mais rápido para o ciclo de diagnóstico. **Resultado:** confirmada — login automático implementado (`src/auth/koper-auto-login.ts`), validado, exposto num endpoint de teste. O fluxo visual manual foi removido (`3fa21b61 refactor(koper): remover fluxo visual não suportado`) por não ser mais necessário.

## 2026-07-30 — Reaproveitamento do login e detecção de sessão

Commits `caa7ad0d`, `f7f946e7`, `96d8706e` (16:57–16:58).

Login automático extraído para reuso por qualquer diagnóstico (`performKoperLogin`). Primeiro diagnóstico de navegação pós-login exposto.

Commit `e49dc72f` (17:01).

**Hipótese:** o diagnóstico está classificando sessões como não autenticadas mesmo após login bem-sucedido, porque a detecção depende de evento de navegação que nem sempre dispara a tempo. **Resultado:** confirmada — trocada a detecção para "ausência do campo de senha na tela renderizada", que é mais robusta. **Aprendizado registrado em `CLAUDE.md`, Seção 18.**

## 2026-07-30 — Descoberta da tela de Solicitações de estoque

Commit `0e45f2ae` (17:05).

**Hipótese:** a listagem de solicitações de estoque usa GraphQL, como o resto do Koper aparenta usar. **Ação:** instrumentado captura de operações GraphQL (`parseGraphQlOperation`) na página de solicitações. **Resultado:** diagnóstico exposto (`9d606ff4`), mas a primeira rodada não encontrou o card de "Solicitações" clicável de forma confiável.

Commit `b9724602` (17:09).

**Hipótese:** o seletor usado para clicar no card de solicitações não bate com o DOM real. **Resultado:** corrigido para clicar no card **visível** (havia elementos duplicados/ocultos com o mesmo texto).

Commits `7d229c01`, `906b83e9` (17:12–17:13).

**Hipótese:** existe uma rota direta (ex.: um `<a href>` ou atributo de rota) para "Solicitações" que evita precisar clicar em qualquer coisa. **Ação:** novo diagnóstico `discover-stock-route` que primeiro procura um `routeCandidate` por texto/atributo antes de tentar clique. **Resultado:** parcialmente confirmada — o diagnóstico roda, mas nas primeiras execuções `routeCandidate` veio `null` (nenhum link direto óbvio).

Commits `3b9665b4`, `479ac23a` (17:19).

**Ação paralela:** mapeamento do menu principal inteiro (`inspect-koper-menu-map`) para entender a estrutura de navegação por fora da hipótese de rota direta.

Commits `a418c697`, `aa9cc7a1` (18:10–18:11).

Ambos os diagnósticos (`menu-map` e `stock-route`) passam a poder rodar na inicialização do container via `KOPER_STARTUP_DIAGNOSTIC` (Caminho A da Seção 4.2), evitando precisar do Console do Railway a cada ciclo.

Commits `87fd0a88`, `b730dc9d` (18:13–18:15).

**Hipótese:** "Solicitações" não é um item de topo do menu — é preciso abrir o módulo **Suprimentos** primeiro, e só então o item "Solicitações" aparece dentro dele. **Resultado:** confirmada. Estratégia registrada como `"open-menu-and-click-visible-item"`: abre o menu de Suprimentos, localiza o item visível "Solicitações", clica.

Commit `0a1627f9` (18:17).

**Hipótese:** agora que a navegação até a tela funciona, a listagem deve disparar uma operação GraphQL que ainda não foi capturada por timing. **Ação:** captura de operações GraphQL ampliada. **Resultado:** descartada — `graphql: []` em todas as execuções seguintes. Nenhuma operação GraphQL observada na tela de solicitações.

Commit `f25ca307` (18:19).

**Hipótese revisada:** se não é GraphQL, o transporte real deve aparecer mapeando **todas** as respostas XHR/fetch da página, não só as que parecem GraphQL. **Ação:** novo campo `network[]` no diagnóstico, registrando método, endpoint, tipo de conteúdo e chaves do corpo de toda requisição XHR/fetch. **Resultado:** confirmada — apareceu `GET https://api.koper.com.br/stock/v1/request` com parâmetros de paginação e filtro.

Commit `e7d01c45` (18:22) — **diagnóstico mais recente.**

**Hipótese:** `GET /stock/v1/request` é de fato o endpoint de listagem, e sua resposta contém os campos da tabela mostrada em tela. **Ação:** captura e parseia especificamente a resposta desse endpoint (`apiReads[]`), com `queryParams` (mascarando `accessToken` e `cb`), `dataKeys` e `fieldPaths` completos.

### Execução: `POST /diagnostics/koper/stock-route` — Caminho A

`KOPER_STARTUP_DIAGNOSTIC=stock-route`, deploy `9efa0027` (commit `e7d01c45`), log lido em `2026-07-30T21:23:36Z`, variável removida do Railway em `2026-07-31` (nesta sessão, ver abaixo).

**Resultado (trechos relevantes, `accessToken`/`cb` mascarados na origem):**

```json
{
  "authenticated": true,
  "strategy": "open-menu-and-click-visible-item",
  "menuOpened": true,
  "routeCandidate": null,
  "finalUrl": "https://app.koper.com.br/suprimentos/solicitacoes/",
  "title": "KOPER - Solicitações",
  "headings": ["Solicitações"],
  "tableHeaders": ["Solicitação", "Local De Consumo", "Quantidade", "Solicitado Em", "Entregar Até", "Status"],
  "graphql": [],
  "apiReads": [
    {
      "method": "GET",
      "status": 200,
      "endpoint": "https://api.koper.com.br/stock/v1/request",
      "queryParams": {
        "accessToken": "[REDACTED]",
        "cb": "[REDACTED]",
        "group": "request",
        "limit": "25",
        "offset": "0",
        "open": "yes",
        "orderFlag": "desc",
        "orderby": "requestDate",
        "typeDate": "requestDate"
      },
      "dataKeys": ["itemsAmount", "requests"],
      "fieldPaths": [
        "itemsAmount", "requests",
        "requests.requestId", "requests.requestAuxId",
        "requests.stockPlaceId", "requests.stockPlaceName",
        "requests.productAmount", "requests.requestDate", "requests.deadline",
        "requests.status", "requests.userName", "requests.userId",
        "requests.isUrgent", "requests.userAbbreviation",
        "requests.notApprovedAmount", "requests.isDraft", "requests.deadlinePeriod"
      ]
    }
  ]
}
```

Também observado no mapa de rede (não confirmado como relevante ainda): `GET https://api.koper.com.br/stock/v1/stock_place` (provável lista de locais de estoque, usada como filtro na tela).

**Hipótese confirmada.** Rota real, forma de navegação e endpoint de listagem da entidade `stock_request` estão identificados. **Transporte é REST, não GraphQL** — desvio registrado em `CLAUDE.md`, Seção 18, e no item 3 do Marco Técnico. Ver `docs/koper-inventory.md` para a tabela completa da entidade.

**Itens do Marco Técnico (Seção 16) fechados por este ciclo:** 1 (rota), 2 (navegação), 3 (endpoint, adaptado para REST), 6 (parte de variáveis de listagem: paginação `limit`/`offset`, filtro `open`, ordenação `orderby`/`orderFlag`, filtro de data `typeDate`).

**Itens ainda em aberto:** 4 (não se aplica em REST — mas falta confirmar se há paginação além da primeira página, isto é, se `itemsAmount` reflete o total real e como o offset avança), 7 (endpoint de **detalhe** de uma solicitação individual — ainda não observado), 8 (confirmar se `requestId` é de fato o identificador imutável, ou se `requestAuxId` — visível como `#10531` na tela — é o número público e `requestId` o interno), 9–14 (cliente de produção, staging, amostra, validação, idempotência — nada disso começou).

---

## 2026-07-31 — Reconstrução da documentação e correção de branch

**Diagnóstico executado:** nenhum novo diagnóstico Koper nesta sessão. Trabalho de auditoria e correção de processo.

**Resultado:**
- Confirmado GitHub e Railway disponíveis nesta sessão (Railway precisou ser conectado durante a sessão, com autorização do Fábio).
- Identificado que a branch designada para esta sessão (`claude/koper-connector-bootstrap-1trwgg`) estava vazia — todo o trabalho real do conector está em `feature/koper-connector-bootstrap`, que é a branch que o serviço Railway `koper-worker` (projeto `powerful-joy`) de fato observa para deploy automático.
- Identificado que `services/koper-worker/CLAUDE.md`, `docs/koper-progress.md` e `docs/koper-inventory.md` nunca haviam sido commitados, apesar de exigidos pela própria constituição desde o primeiro ciclo.
- `KOPER_STARTUP_DIAGNOSTIC` estava setado como `stock-route` desde o último ciclo; removido (esvaziado) do Railway nesta sessão, conforme Caminho A da Seção 4.2, já que o resultado já havia sido lido e registrado acima.

**Hipótese confirmada/descartada:** N/A — ciclo de correção de processo, não de descoberta.

**Arquivos alterados:** `services/koper-worker/CLAUDE.md` (criado), `services/koper-worker/docs/koper-progress.md` (criado), `services/koper-worker/docs/koper-inventory.md` (criado).

**Próximo bloqueio:** nenhum técnico. Falta decidir com o Fábio se o PR #152 (ainda com descrição da etapa de fundação) deve ser atualizado para refletir todo o trabalho de descoberta já feito, ou se um PR novo deve ser aberto quando a entidade `stock_request` fechar (Seção 6 da constituição).

**Próxima alteração pequena sugerida:** com a listagem confirmada, o próximo ciclo de descoberta deveria mirar o **endpoint de detalhe** de uma solicitação individual — hipótese: `GET https://api.koper.com.br/stock/v1/request/{requestId}` (ou similar), disparado ao clicar numa linha da tabela (`#10531`, etc.). Isso fecha o item 7 do Marco Técnico e ajuda a confirmar qual campo (`requestId` vs. `requestAuxId`) é o identificador imutável real (item 8).

---

## 2026-07-31 — Detalhe da solicitação de estoque descoberto

Diagnóstico novo: `src/diagnostics/inspect-stock-request-detail.ts`, exposto em `POST /diagnostics/koper/stock-request-detail` e como `KOPER_STARTUP_DIAGNOSTIC=stock-request-detail`. Reaproveita `openLikelyMenu` e `clickVisibleStockOccurrence` de `discover-stock-route.ts` (exportadas nesta rodada com uma alteração mínima).

**Iteração 1 — commit `c52d1f9`/`4c77d28`.** **Hipótese:** clicar numa linha da tabela de solicitações dispara `GET /stock/v1/request/{requestId}`. **Ação:** diagnóstico que localiza a linha por texto `/^#\d+/` e clica. **Resultado:** `rowClicked: false`, `message: "KOPER_STOCK_REQUEST_ROW_NOT_FOUND"` — o seletor por texto não achou o elemento (provavelmente porque o número vem misturado com outro texto no mesmo nó, ex. `#8649 por GA`). **Descartada** a busca por texto isolado.

**Iteração 2 — commit `f772ea6`.** **Hipótese revisada:** clicar diretamente na primeira `<tr>` real da tabela (`table tbody tr`) é mais robusto que procurar por texto. **Resultado:** confirmada — `rowClicked: true`, `finalUrl: https://app.koper.com.br/suprimentos/solicitacoes/8649` (clicou na linha `#8649`). A rota de detalhe usa o número da solicitação diretamente no caminho. Mas `detailReads: []` — o filtro de rede ainda procurava `/stock/v1/request/{id}`, que não existe.

**Iteração 3 — commit `6fbd86f`.** **Hipótese:** preciso ver todo o tráfego xhr/fetch da tela de detalhe antes de adivinhar o endpoint, do mesmo jeito que funcionou para a listagem. **Ação:** adicionado campo `network[]` sem filtro. **Resultado:** revelou `GET https://api.koper.com.br/stock/v1/product_request` com `requestId=8649` como query param — endpoint totalmente diferente do que eu presumia (não é `/stock/v1/request/{id}`, é `/stock/v1/product_request?requestId=...`).

**Iteração 4 — commit `8ea9599`.** **Hipótese:** ajustando o filtro para `/stock/v1/product_request`, capturo o corpo da resposta. **Resultado:** confirmada.

### Execução final: `POST /diagnostics/koper/stock-request-detail` — Caminho A

`KOPER_STARTUP_DIAGNOSTIC=stock-request-detail`, deploy `39bbfb0b`, log lido em `2026-07-31T14:11:19Z`, variável removida do Railway logo em seguida.

**Resultado (query params sensíveis mascarados na origem):**

```json
{
  "authenticated": true,
  "listReached": true,
  "rowClicked": true,
  "clickedRowText": "#8649 por GA Escritório Central 3 itens 27/11/2025 15:23:03 04/12/2025 Aprovado",
  "finalUrl": "https://app.koper.com.br/suprimentos/solicitacoes/8649",
  "detailReads": [
    {
      "method": "GET",
      "status": 200,
      "endpoint": "https://api.koper.com.br/stock/v1/product_request",
      "queryParams": {
        "accessToken": "[REDACTED]",
        "appVersion": "5.9.0.5",
        "cb": "[REDACTED]",
        "group": "request",
        "requestId": "8649",
        "visited-page": "/suprimentos/solicitacoes/8649"
      },
      "dataKeys": [
        "itemsAmount", "stockPlaceName", "requestDate", "userName", "userId",
        "deadline", "showDeadline", "stockPlaceId", "techAssistId",
        "buildMonitoringId", "isDraft", "requestId", "status", "requestAuxId",
        "notApprovedAmount", "commentRequest", "products", "filename", "fileId"
      ],
      "fieldPaths": [
        "products.productId", "products.productName", "products.productFullName",
        "products.mainProductId", "products.genericProdSeq", "products.prodReference",
        "products.productAmount", "products.prodFinished", "products.prodCanceled",
        "products.prodCancelRequest", "products.approvedTransf", "products.approvedPurchase",
        "products.productRequestId", "products.approvedAmount", "products.approvedDate",
        "products.approvedUserName", "products.historyId", "products.historyMessage",
        "products.unitMeasureId", "products.symbol", "products.inputId",
        "products.inputUnit", "products.specialMeasure", "products.comments",
        "products.totalComments", "products.enabledToCancel", "products.measures",
        "products.services", "products.services.itemMonitInputId",
        "products.services.monitInputPchId", "products.services.inputAmount"
      ]
    }
  ]
}
```

**Hipótese confirmada.** Endpoint de detalhe: `GET https://api.koper.com.br/stock/v1/product_request?requestId={numero}&group=request&...`. O `requestId` usado na URL (`8649`) é o mesmo número exibido como `#8649` na listagem — forte evidência de que `requestId` é o identificador usado para endereçar o registro. A resposta também traz `requestAuxId` como campo **separado** de `requestId`; não temos ainda os *valores* de cada um lado a lado para provar se são iguais ou diferentes (só os nomes dos campos foram capturados, não os valores completos do corpo). **Ver `docs/koper-inventory.md` para a tabela atualizada.**

**Itens do Marco Técnico fechados por este ciclo:** 7 (operação de detalhe confirmada). Item 8 (identificador imutável) avança bastante — `requestId` é o campo usado para buscar o detalhe — mas fica **parcialmente aberto** até confirmarmos por valor que `requestId` (não `requestAuxId`) é de fato o campo a usar como `koper_id` na staging.

**Próximo bloqueio:** nenhum técnico crítico. Para fechar o item 8 com certeza, o próximo diagnóstico deveria capturar e comparar os **valores** de `requestId` e `requestAuxId` no mesmo registro (não só os nomes dos campos) — hoje `collectFieldPaths` só lista caminhos, não valores, para não vazar dado potencialmente sensível sem controle. Também ficou pendente confirmar a paginação real da listagem (item 4) e iniciar a extração para `src/koper/` (item 9).

**Próxima alteração pequena sugerida:** ajustar a captura para incluir o valor de `requestId` e `requestAuxId` (só esses dois campos, não o payload inteiro) no resultado do diagnóstico de detalhe, para decidir em definitivo qual usar como `koper_id`.

---

## 2026-07-31 — Mapeamento manual: módulo Engenharia e seletor de empresa

**Diagnóstico executado:** nenhum diagnóstico automatizado. Mapeamento manual feito pelo Fábio navegando o Koper diretamente e relatando por escrito (prints + descrição textual estruturada).

**Resultado — achado crítico:** cada empreendimento da Bossa é uma **empresa separada dentro do Koper**, selecionada por um seletor no canto superior direito da interface, não uma "obra" dentro de uma única empresa Bossa. Estrutura confirmada visualmente:

1. **Bossa Empreendimentos** — custos administrativos, escritório central, e pós-obra do Soul Residence. Obras visíveis nesta empresa: ESCRITÓRIO CENTRAL e SOUL RESIDENCE.
2. **Empresa do Flow** — dados operacionais, financeiros, de engenharia e de suprimentos do Flow Aptos. Nome e ID exatos ainda não capturados.
3. **Empresa do Alma** — idem, para Alma Seahouses. Nome e ID exatos ainda não capturados.

Rota do módulo Engenharia → Obras confirmada: `https://app.koper.com.br/engenharia/obras` (ícone "Engenharia" na barra vertical esquerda → "Obras" no submenu). Menu lateral do módulo mapeado (Obras, Orçamentos de obra, Planejamento de obra, Acompanhamento de obra, Diário de obra, Ordens de produção, Contratos e medições, Cadastros) — não explorado além do título. Detalhes completos em `docs/koper-inventory.md`, entidades `engineering_work` e "Empresas do Koper".

**Implicação para o conector:** todo o trabalho de descoberta feito até aqui (login, listagem e detalhe de Solicitações de estoque) foi validado **apenas dentro da empresa "Bossa Empreendimentos"**, que segundo este mapeamento é a empresa administrativa — **não** a empresa que contém as Solicitações de estoque reais do Flow, que é o dado que efetivamente precisamos importar primeiro (Seção 1 da constituição: Flow Aptos é um dos empreendimentos prioritários). O `koper-worker` não pode assumir a empresa ativa após login como escopo único — precisa descobrir e percorrer todas as empresas autorizadas.

Isso não invalida a descoberta de rota/navegação/endpoints já feita (a estrutura de URLs e a forma de navegar até Suprimentos → Solicitações deve ser a mesma em qualquer empresa) — mas invalida a suposição implícita de que os dados que vimos (`#8649`, `#10531` etc.) pertencem ao Flow. Eles pertencem à empresa Bossa Empreendimentos (provavelmente relacionados ao Escritório Central ou pós-obra do Soul).

**Pista já em mãos:** o diagnóstico `discover-stock-route` de 2026-07-30 já capturou, sem que soubéssemos o significado na hora, duas chamadas que muito provavelmente são a fonte da lista de empresas: `GET https://api.koper.com.br/administrative/v1/enterprise` e `GET https://api.koper.com.br/administrative/v1/multi_company` (ambas com `accessToken`, `cb`, `page`). Não sabemos ainda o formato da resposta.

**Hipótese confirmada/descartada:** N/A — mapeamento manual, não um ciclo de diagnóstico com hipótese testável por código.

**Arquivos alterados nesta entrada:** `docs/koper-inventory.md` (duas entidades novas: `engineering_work` e "Empresas do Koper"), `docs/koper-progress.md` (esta entrada), `CLAUDE.md` (Seção 18, aprendizado sobre estrutura multi-empresa).

**Próximo bloqueio:** nenhum técnico ainda — é o próximo passo de descoberta.

**Próxima alteração pequena sugerida (em andamento neste mesmo ciclo):** instrumentar o diagnóstico para capturar, logo após o login e antes de navegar para Suprimentos: (1) o texto da empresa ativa exibido no seletor superior direito, e (2) o corpo das respostas de `administrative/v1/enterprise` e `administrative/v1/multi_company`, para descobrir o formato de lista de empresas — sem clicar em nada que troque a empresa ativa ainda. Ver próxima entrada.


---

## 2026-07-31 — Empresas do Koper identificadas via API

**Diagnóstico executado:** `POST /diagnostics/koper/companies`, pelo Caminho A com `KOPER_STARTUP_DIAGNOSTIC=companies`. Deployment Railway `208abe68-c66a-4dc8-b3f5-80b147a4b030` em `SUCCESS`; variável desativada após a leitura.

**Hipótese:** `GET /administrative/v1/multi_company` retorna identificadores e nomes suficientes para distinguir Bossa, Flow e Alma sem trocar a empresa ativa.

**Resultado:** confirmada. Autenticação concluída, empresa ativa detectada como **Bossa Empreendimentos**. `GET /administrative/v1/enterprise` retornou a empresa ativa e `GET /administrative/v1/multi_company` retornou exatamente três empresas:

| empresa | enterpriseId | branchId |
|---|---|---|
| Bossa Empreendimentos | `1645acb2-de18-11ed-bf03-8af8dfac4eab` | `804490ce-c492-4b11-8524-eaf8ee448d61` |
| Flow Aptos - Bossa | `6d3b4724-5880-11ee-827d-1219c832db49` | `1c527099-2e63-465f-b97a-772e36a93d8c` |
| Alma Seahouses - Bossa | `ec9ed276-742a-11ef-8533-1219c832db49` | `055e4192-07b9-46e7-a95f-4d0fd0130c98` |

Nenhuma troca de empresa foi executada; o diagnóstico permaneceu somente leitura.

**Arquivo alterado:** `src/diagnostics/inspect-koper-companies.ts` — adicionada captura restrita e sanitizada de `enterpriseId`, `branchId`, `enterpriseName`, `fantasyName` e `stockPlaceName`.

**Commit:** `71b242ed0661f41c33aea1f24ff8f2b5fd50a107` — `koper: capturar IDs e nomes das empresas — hipótese: multi_company identifica Flow e Alma sem troca de contexto`.

**Próximo bloqueio:** mecanismo de troca da empresa ativa ainda não descoberto.

**Próxima alteração pequena sugerida:** criar um diagnóstico exclusivamente de leitura que abra o seletor de empresa, clique em **Flow Aptos - Bossa** como navegação de contexto autorizada e capture, sem acionar outras ações, as requisições de rede, alterações de URL e nomes de chaves de storage provocadas pela troca. Antes de implementá-lo, confirmar pelo DOM o seletor e o item exato, usando nome completo e validando também o `enterpriseId`; nunca usar posição no menu.


---

## 2026-07-31 — Caminho visual do seletor multiempresa confirmado

**Diagnóstico executado:** `POST /diagnostics/koper/companies`, Caminho A, em três hipóteses pequenas. A variável de inicialização foi desativada após cada leitura.

1. Commit `66e165e`: clicar no controle da empresa ativa e procurar opções semânticas. Resultado: somente o botão “Bossa Empreendimentos”; hipótese descartada.
2. Commit `9451b2c`: ampliar a coleta para `div`/`span`. Resultado: o primeiro clique abre uma etapa intermediária com “Você está acessando informações da empresa: Bossa Empreendimentos” e a ação **Acessar outra empresa**; hipótese revisada com avanço.
3. Commit `4523068`: clicar em **Acessar outra empresa** e coletar o modal final sem selecionar empresa. Resultado: hipótese confirmada.

**Estrutura DOM confirmada:**

- modal de fundo: `data-testid="backdrop"`;
- cartões: `data-testid="multiCompaniesModal"`;
- cartão **FLOW APTOS - BOSSA** com ação “Acessar esta empresa”;
- cartão **ALMA SEAHOUSES - BOSSA** com ação “Acessar esta empresa”.

**Segurança:** nenhuma empresa foi selecionada nesta rodada; não houve alteração de dados do Koper.

**Deployment final do diagnóstico:** `5c661a32-609d-4711-b6c7-f7d2d8ac8593`, `SUCCESS`.

**Próximo bloqueio:** confirmar o mecanismo e os efeitos da seleção do Flow.

**Próxima alteração pequena sugerida:** diagnóstico dedicado que abre o seletor pelo caminho confirmado, localiza o cartão `data-testid="multiCompaniesModal"` contendo exatamente **FLOW APTOS - BOSSA**, clica somente na ação “Acessar esta empresa”, captura navegações e requisições de leitura, e confirma ao final que a empresa ativa passou a **Flow Aptos - Bossa**. Não usar índice do cartão.


---

## 2026-07-31 — Requisição de troca para o Flow identificada e bloqueada

**Diagnóstico executado:** `POST /diagnostics/koper/flow-context`, Caminho A, deployment `b0f4bbc6-4864-4f34-a72e-6e6c95e7faa2` em `SUCCESS`.

**Hipótese:** clicar em “Acessar esta empresa” no cartão exato do Flow muda o contexto usando somente requisições de leitura.

**Resultado:** descartada. Após corrigir o seletor do cartão no commit `699cc3c`, o diagnóstico encontrou e clicou no cartão correto (`flowCardFound=true`, `flowSelected=true`). A aplicação tentou disparar:

- `POST https://api.koper.com.br/login/change_company`
- query keys: `accessToken`, `changeCompany`
- resource type: `xhr`

A rota de segurança abortou a requisição antes do envio. `blockedWrites` registrou a tentativa; `activeCompanyAfter` permaneceu **Bossa Empreendimentos**. Nenhuma troca ou alteração ocorreu no Koper.

**Commits:** `64aa020` (diagnóstico protegido), `edaab35` (endpoint/startup), `699cc3c` (seletor robusto do cartão).

**Bloqueio:** a Seção 3.1 da constituição proíbe `POST` REST ao Koper; apenas POST GraphQL inequivocamente de leitura era permitido. Embora `/login/change_company` aparente trocar apenas o contexto de sessão, a execução exige decisão explícita do Fábio e alteração prévia da constituição.

**Alternativas:**

1. Autorizar especificamente `POST /login/change_company` somente com o `enterpriseId` previamente validado de Flow/Alma, mantendo todos os demais POST REST bloqueados.
2. Manter a proibição e usar credenciais/sessões separadas que já iniciem em cada empresa, se o Koper oferecer esse recurso.
3. Fazer a seleção manual em uma sessão persistida e o worker apenas ler a empresa já ativa; mais frágil para sincronização automática.

**Recomendação técnica:** alternativa 1, com allowlist estrita do endpoint, validação de `enterpriseId`, confirmação posterior por `GET /administrative/v1/enterprise` e nenhuma captura/log do valor de `accessToken`.


---

## 2026-07-31 — Troca para Flow Aptos confirmada

**Diagnóstico executado:** `POST /diagnostics/koper/flow-context`, Caminho A. Deployment final `a2cdd16b-db00-4ec0-bf58-a27f1f444a35` em `SUCCESS`.

**Autorização:** Fábio autorizou explicitamente a exceção restrita para `POST /login/change_company`. A constituição foi atualizada antes do código no commit `afebc39` e alinhada ao corpo real no commit `3095f2e`.

**Mecanismo confirmado:**

- endpoint: `POST https://api.koper.com.br/login/change_company`;
- corpo JSON com chaves `accessToken`, `toEnterpriseId`, `changeCompany`;
- `toEnterpriseId` contém o `enterpriseId` do Flow;
- o valor de `accessToken` nunca é registrado;
- allowlist valida endpoint, método, conjunto exato de chaves e destino Flow.

**Resultado final:**

- `activeCompanyBefore: "Bossa Empreendimentos"`;
- `activeCompanyAfter: "Flow Aptos - Bossa"`;
- `flowCardFound: true`;
- `flowSelected: true`;
- `blockedWrites`: somente POSTs GraphQL do carregamento do dashboard, bloqueados por ainda não terem sido classificados; nenhum outro POST REST foi permitido;
- `GET /administrative/v1/enterprise` ocorreu após a recarga e a interface confirmou Flow.

**Hipótese confirmada.** A troca multiempresa pode ser automatizada com allowlist estrita e confirmação posterior.

**Commits de código:** `5b542e9`, `a5a1108`, `a61b57e`, `84ea83c`, `6d80216`.

**Próximo bloqueio:** os diagnósticos de Solicitações atualmente fazem login e navegam diretamente na empresa padrão. É necessário executar a seleção do Flow dentro da mesma sessão antes de abrir Suprimentos.

**Próxima alteração pequena sugerida:** extrair a seleção segura do Flow para helper reutilizável e criar um diagnóstico composto que confirme `Flow Aptos - Bossa` antes de abrir Suprimentos → Solicitações. Reutilizar os endpoints REST já descobertos, sem gravar dados.


---

## 2026-07-31 — Contexto Flow confirmado até Solicitações de estoque

**Hipótese:** após trocar com segurança da empresa `Bossa Empreendimentos` para `Flow Aptos - Bossa`, a navegação `Suprimentos → Solicitações` continuaria usando a rota e o endpoint REST já descobertos na empresa administrativa.

**Ação:** diagnóstico `flow-context` executado no Railway pelo deploy `c2ef2761-183f-4050-bcf2-d4e8066d846c`, sobre o commit `4dff2a6`. A única escrita REST permitida foi `POST /login/change_company`, com corpo validado por allowlist e destino limitado ao enterpriseId do Flow. Todas as demais escritas foram bloqueadas.

**Resultado:** hipótese confirmada.

- Empresa antes da troca: `Bossa Empreendimentos`.
- Empresa depois da troca: `Flow Aptos - Bossa`.
- Card do Flow localizado e selecionado.
- Rota final: `https://app.koper.com.br/suprimentos/solicitacoes/`.
- Listagem alcançada: `true`.
- Leitura observada: `GET https://api.koper.com.br/stock/v1/request`.
- Chaves de query observadas: `accessToken`, `cb`, `group`, `limit`, `offset`, `open`, `orderFlag`, `orderby`, `typeDate`.
- Nove POSTs GraphQL de leitura do dashboard foram bloqueados pela política conservadora; isso não impediu a troca de empresa nem a leitura REST da listagem.
- Nenhuma alteração de dado operacional foi realizada no Koper.
- `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado após a leitura do resultado, sem novo deploy.

**Aprendizado:** a rota visual e o contrato REST da listagem de `stock_request` são reutilizáveis entre os contextos Bossa e Flow. O contexto da empresa precisa fazer parte explícita de cada execução e de cada registro migrado, para evitar mistura de dados entre Bossa, Flow e Alma.

**Próxima alteração pequena sugerida:** ampliar somente a captura segura da resposta da listagem no contexto Flow para registrar `itemsAmount`, quantidade de registros retornados e os primeiros identificadores `requestId`/`requestAuxId`, sem capturar nomes de usuários ou o payload completo. Isso permitirá medir volume e confirmar a amostra real do Flow antes de criar a staging.


---

## 2026-07-31 — Volume, paginação e filtro de finalizadas no Flow

Diagnóstico `flow-context` ampliado pelos commits `c65e79bc`, `1d996ffc`, `385a76fd` e `2ffd2ae7`. Execução final no Railway: deploy `1b42a825-e8b8-4654-a4b2-dc8b190a7635` (SUCCESS).

**Resultado da listagem não finalizada:**
- endpoint: `GET https://api.koper.com.br/stock/v1/request`;
- `open=yes`;
- `itemsAmount=73`;
- `limit=25`, `offset=0`;
- primeira página com 25 registros;
- status observados: `Aberto`, `Aprovado totalmente` e `Aprovado parcialmente`;
- logo, “aprovado” não significa “finalizado”.

**Resultado de “Ver finalizados”:**
- rota: `/suprimentos/solicitacoes/finalizadas`;
- mesmo endpoint REST;
- única mudança funcional observada na query: `open=no`;
- `itemsAmount=829`;
- `limit=25`, `offset=0`;
- primeira página com 25 registros;
- status observados: `Finalizado` e `Cancelado`.

**Volume total conhecido no Flow:** 902 solicitações (73 com `open=yes` + 829 com `open=no`).

**Campos seguros confirmados:** `requestId`, `requestAuxId`, `stockPlaceId`, `stockPlaceName`, `productAmount`, `requestDate`, `deadline`, `status`, `isUrgent`, `isDraft`.

**Identificadores observados:** `requestId` é o número público da solicitação (ex.: 10563). `requestAuxId` apresentou valor 2 em toda a amostra e não deve ser usado como chave da solicitação. O local do Flow apresentou `stockPlaceId=169` e `stockPlaceName=Flow Aptos`.

**Paginação:** o contrato usa `limit` e `offset`; a primeira página prova `limit=25` e `offset=0`. Pelos totais, a extração completa precisará avançar o offset em passos de 25 até atingir `itemsAmount`. A leitura de uma segunda página ainda não foi executada neste ciclo.

Nenhum `accessToken`, `userName` ou `userId` foi registrado. Nenhuma criação, edição, aprovação ou exclusão foi realizada. `KOPER_STARTUP_DIAGNOSTIC` foi novamente esvaziado após a coleta.

**Próximo passo sugerido:** validar uma segunda página somente por GET (`offset=25`) e então implementar o cliente REST de produção para extrair todas as páginas para uma staging idempotente, ainda sem promover dados ao modelo final.


---

## 2026-07-31 — Pausa obrigatória: validação da segunda página

**Hipótese:** reutilizar a URL autenticada de `GET /stock/v1/request` e trocar somente `offset=0` por `offset=25` retornaria a segunda página com 25 registros.

**Iteração 1 — commit `37dac6a2`:** o GET com `offset=25` apareceu no mapa de rede como `resourceType=fetch`, mas o coletor de respostas não conseguiu registrar o corpo.

**Iteração 2 — commit `99457ea1`:** tentativa de retornar o JSON pelo `fetch` executado na página. A requisição apareceu na rede, porém o corpo não voltou ao diagnóstico, compatível com bloqueio de CORS no JavaScript da página.

**Iteração 3 — commit `89e357e6`:** tentativa com `browserContext.request.get`, evitando CORS. O cliente não retornou um corpo válido para o diagnóstico, provavelmente porque o contexto HTTP separado não herdou toda a autenticação necessária apesar de a URL conter o token.

**Resultado:** a semântica de paginação permanece fortemente indicada por `limit=25`, `offset=0` e `itemsAmount`, e o GET com `offset=25` foi efetivamente emitido uma vez, mas a segunda página ainda não foi validada pelo conteúdo. Hipótese **não fechada**.

Conforme a Seção 5 da constituição, o trabalho foi pausado após três tentativas consecutivas no mesmo bloqueio. `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado. Nenhuma escrita operacional foi realizada.

**Alternativas para decisão do Fábio:**
1. Instrumentar o erro de forma sanitizada (apenas estágio, status HTTP e classe do erro) antes de uma nova tentativa.
2. Acionar a paginação visual da tabela e capturar o XHR normal gerado pelo próprio Koper.
3. Considerar suficiente o contrato `limit/offset/itemsAmount` já observado e implementar o cliente de produção com um teste inicial de duas páginas em modo dry-run.

**Recomendação:** opção 2, por reproduzir exatamente o comportamento autorizado da interface e evitar diferenças de autenticação/CORS.


---

## 2026-07-31 — Paginação visual das solicitações do Flow confirmada

**Hipótese:** a listagem não possui paginação numérica; ao alcançar o fim da tabela, a rolagem infinita da própria interface dispara o próximo GET com `offset=25`.

**Iteração visual — commits `c8399085` e `18f5faf8`.** A primeira tentativa procurou um paginador numérico visível, que não existe. Em seguida, o diagnóstico passou a rolar a janela e os elementos roláveis até o final, reproduzindo o comportamento normal da interface.

**Execução final:** diagnóstico `flow-context`, deployment Railway `09e50ddf-0ec2-4eff-8e08-af03d0b49eda` (SUCCESS), resultado lido em 2026-07-31T17:02:31Z.

**Resultado seguro:**

```json
{
  "activePage1": {
    "open": "yes",
    "limit": 25,
    "offset": 0,
    "itemsAmount": 73,
    "returnedRecords": 25
  },
  "activePage2": {
    "open": "yes",
    "limit": 25,
    "offset": 25,
    "itemsAmount": 73,
    "returnedRecords": 25
  },
  "finalizedPage1": {
    "open": "no",
    "limit": 25,
    "offset": 0,
    "itemsAmount": 829,
    "returnedRecords": 25
  }
}
```

A segunda página trouxe IDs diferentes da primeira (início observado: `6998`, `6271`, `6073`, `5512`) e confirmou também o estado `Rascunho` com `isDraft=true`. A amostra da página 2 alcança pelo menos 27/09/2024, comprovando histórico anterior ao intervalo visível no print inicial.

**Hipótese confirmada.** O contrato é paginação por rolagem infinita, com `limit=25` e incremento de `offset` em 25. Uma extração completa deve acumular páginas até atingir `itemsAmount` ou receber uma página menor que o limite.

**Segurança:** nenhum `accessToken`, `userName` ou `userId` foi registrado; nenhuma criação, edição, aprovação, cancelamento ou exclusão foi executada. POSTs GraphQL não classificados permaneceram bloqueados. `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado após a leitura.

**Marco:** a descoberta de Solicitações de estoque está fechada para revisão no PR #152. Não iniciar cotações nem gravação no Elos OS antes da revisão do Fábio.


---

## 2026-07-31 — Primeira descoberta automatizada de Orçamentos do Flow

**Hipótese:** no contexto `Flow Aptos - Bossa`, navegar por `Compras → Orçamentos → Ver finalizados` revelaria a rota e o transporte reais da listagem histórica sem executar escrita operacional.

**Iteração 1 — commit `d1ba4ade`:** o seletor presumido `button-Compras` não existia no DOM; `quotationListReached=false`. O build inicialmente falhou por dois campos obrigatórios ausentes no retorno sem autenticação e foi corrigido no commit `5bbbbb23`.

**Iteração 2 — commit `3ee270ec`:** o módulo Compras foi localizado pelo asset visual `purchase` já carregado pela interface.

**Execução final:** diagnóstico `flow-context`, deployment Railway `437ff62c-dd1d-45df-a44f-34404516635a` (SUCCESS), resultado em 2026-07-31T18:14:46Z.

**Resultado:**
- `quotationListReached=true`;
- `quotationFinalizedClicked=true`;
- rota final: `https://app.koper.com.br/compras/orcamentos/finalizados`;
- listagem: `GET https://api.koper.com.br/purchase/v1/budget`;
- endpoint relacionado: `GET /purchase/v1/budget_negotiation`;
- fornecedores/filtro: `GET /purchase/v1/supplier`;
- query finalizada expõe as chaves `budgetId`, `initialDate`, `finalDate`, `limit`, `offset`, `orderFlag`, `orderby` e `typeDate`, além dos parâmetros sensíveis sanitizados.

**Hipótese confirmada.** O transporte da listagem é REST. O corpo ainda não foi lido; volume, campos, identificadores e paginação visual permanecem abertos.

Nenhuma criação, aprovação, negociação, escolha de fornecedor ou ordem de compra foi executada. POSTs GraphQL não classificados permaneceram bloqueados. `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado após a leitura.


---

## 2026-07-31 — Pausa obrigatória: carregar histórico completo de Orçamentos

**Hipótese:** selecionar visualmente o período `Todos` na listagem finalizada faria `GET /purchase/v1/budget` retornar o corpo histórico.

**Tentativa 1 — commit `1a76ea32`:** leitura segura do JSON. O Koper consultou o período padrão de julho de 2026 e respondeu 404 porque não há orçamentos nesse intervalo. Contrato confirmado: `budgetId=all`, `limit=25`, `offset=0`, `orderFlag=desc`, `orderby=budgetId`, `typeDate=budgetDate`.

**Tentativa 2 — commit `742b56c6`:** tentativa de selecionar `Todos` por um elemento `<select>` nativo. Nenhuma nova requisição foi disparada; o filtro não é um select HTML nativo.

**Tentativa 3 — commits `a014f635`/`fb4191f3`:** tentativa de abrir o dropdown Angular pelo texto do período atual e clicar em `Todos`. O build intermediário falhou por uma chave excedente e foi corrigido; na execução válida, nenhuma nova requisição foi disparada. O componente não expõe esses textos como elementos clicáveis no DOM acessível.

**Execução final:** deployment `4c690bbe-6892-4fe9-a842-98f1106c080a` (SUCCESS). Resultado: rota e endpoints confirmados, mas `quotationReads` contém somente as duas respostas 404 do período vazio; corpo, volume e campos continuam abertos.

Trabalho pausado após três tentativas no mesmo bloqueio, conforme a Seção 5. `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado. Nenhuma escrita operacional foi executada.

**Alternativas:**
1. Diagnosticar o DOM do filtro, registrando somente tags, classes, atributos e textos curtos dos controles próximos a “DATA ORÇAMENTO”, para construir um seletor fundamentado.
2. Reproduzir a seleção manual do Fábio por coordenadas visuais relativas ao rótulo e capturar o XHR normal do Koper.
3. Testar em dry-run uma cópia do GET autenticado removendo `initialDate`/`finalDate`, hipótese indicada pela opção “Todos”, sem persistência.

**Recomendação:** alternativa 1, porque descobre o controle real sem depender de resolução de tela nem repetir os problemas de autenticação do GET separado.


## 2026-07-31 — Diagnóstico estrutural do filtro histórico de Orçamentos

Commit `1a1c5a2`.

**Hipótese:** o filtro de período da tela `/compras/orcamentos/finalizados` é um componente customizado, e a inspeção sanitizada do DOM revelaria um seletor fundamentado. **Resultado:** confirmada.

No contexto `Flow Aptos - Bossa`, a área superior da tela contém:

- filtro de fornecedor: `div.dropdown.custom-select` e `a.dropdown-toggle`, ambos com o texto `Todos`;
- filtro de período: `div.dropdown` contendo `div.input-default.dropdown-toggle`, com o texto `01/07/2026 - 31/07/2026`;
- pesquisa: `input.form-control[type=search]`.

Isso comprova que o texto `Todos` identificado nas tentativas anteriores pertence ao fornecedor, não ao período. O filtro de data não é um `<select>` nativo; por isso, seleção nativa e clique textual em `Mês atual`/`Todos` não produziram nova leitura.

As únicas leituras observadas continuaram sendo `GET /purchase/v1/budget`: uma consulta de 25–31/07/2026 e a listagem finalizada de 01–31/07/2026, esta com `budgetId=all`, `limit=25`, `offset=0`, `orderFlag=desc`, `orderby=budgetId` e `typeDate=budgetDate`. Ambas responderam 404 por ausência de registros nos períodos consultados.

O diagnóstico foi executado no Railway com sucesso e `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado imediatamente após a coleta. Nenhuma escrita operacional foi executada.

**Próximo passo seguro:** clicar especificamente em `div.input-default.dropdown-toggle` associado ao rótulo de data, inspecionar as opções abertas e somente então selecionar `Todos`, capturando a requisição normal produzida pela interface.


## 2026-07-31 — Tentativas de selecionar “Todos” no período de Orçamentos

Commits `11c0022` e `f4a4d60`.

Objetivo autorizado: abrir o dropdown de período da rota `/compras/orcamentos/finalizados` e selecionar `Todos`, preservando o Koper como origem somente leitura.

Foram testadas duas estratégias fundamentadas pela inspeção anterior:

1. localizar `div.input-default.dropdown-toggle` pelo texto no formato de intervalo de datas e buscar `Todos` dentro do mesmo dropdown;
2. após abrir o controle datado, buscar globalmente o `Todos` visível abaixo e horizontalmente alinhado ao botão, descartando o `Todos` do fornecedor.

A primeira execução foi interrompida por encerramento transitório da página remota pelo Browserless. A repetição e a estratégia visual chegaram normalmente à tela finalizada, porém não produziram uma nova leitura: permaneceram somente as consultas de julho de 2026 com resposta 404. Isso indica que o item do menu de período é renderizado por mecanismo que não foi alcançado pelos seletores atuais, possivelmente calendário/popover com eventos Angular associados a outro nó.

Por segurança e em cumprimento ao limite de tentativas da constituição, o ciclo foi interrompido sem novas tentativas. `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado. Nenhuma escrita operacional, mudança de filtro equivocada ou captura de segredo foi executada.

**Bloqueio atual:** identificar o nó/evento efetivamente acionável da opção `Todos` após o popover de período estar aberto.

**Próximo caminho recomendado:** em um diagnóstico separado, capturar somente a árvore sanitizada e as caixas visuais dos elementos que surgem após abrir o controle de data, sem tentar selecionar opção. Com essa evidência, construir um seletor exato em novo ciclo.


## 2026-07-31 — Evidência visual do menu de período e encerramento da sessão

Commit `d8404ac`.

O print manual confirmou que o dropdown datado abre um menu vertical imediatamente abaixo do controle, nesta ordem: `Todos`, `Hoje`, `Semana atual`, `Mês atual`, `Últimos 7 dias`, `Últimos 30 dias` e `Período específico`.

Com base nessa evidência, o diagnóstico passou a clicar na primeira opção por coordenada relativa ao botão do período: 30 px à direita do início e 18 px abaixo da borda inferior. O deploy do código ficou saudável.

Duas execuções do diagnóstico foram encerradas pelo Browserless durante a espera posterior ao clique, com `Target page, context or browser has been closed`, antes da emissão do JSON final. Portanto, ainda não há confirmação da query produzida por `Todos`. O ciclo foi interrompido e `KOPER_STARTUP_DIAGNOSTIC` foi esvaziado.

**Próximo passo:** reduzir o tempo total do diagnóstico de orçamentos, removendo esperas e etapas anteriores que não são necessárias nesta rodada, e só então repetir o clique relativo.


## 2026-07-31 — “Todos” e paginação de Orçamentos confirmados

Commits `a407c52`, `201b239`, `20347e2`, `d2a5c01` e `cc37615`.

Foi criado o modo temporário `KOPER_QUOTATION_ONLY=true`, que preserva login e troca autorizada para `Flow Aptos - Bossa`, mas pula o inventário já concluído de Solicitações. A rota confirmada `/compras/orcamentos/finalizados` passou a ser aberta diretamente por GET, evitando a tela intermediária dependente de GraphQL POST bloqueado.

A seleção visual de `Todos`, pela primeira opção imediatamente abaixo do controle datado, foi confirmada por uma nova leitura com status 200:

- endpoint: `GET /purchase/v1/budget`;
- `budgetId=all`;
- `limit=25`;
- `offset=0`;
- `orderFlag=desc`;
- `orderby=budgetId`;
- sem `initialDate`, `finalDate` ou `typeDate`.

A resposta usa `budgetAmount`, não `itemsAmount`, e informou **440 registros históricos**. A primeira página retornou 25 registros.

A rolagem infinita foi validada em seguida. Ela disparou a mesma consulta com `offset=25`, retornando mais 25 registros distintos. Página 1: IDs 3268 a 3037 na amostra ordenada; página 2: IDs 3006 a 2709. Não houve repetição entre as páginas.

O diagnóstico registrou somente `budgetId`, `supplierId`, `buildMonitoringId`, datas, quantidade de produtos e valor total. Nomes de fornecedores foram excluídos da amostra. `KOPER_STARTUP_DIAGNOSTIC` e `KOPER_QUOTATION_ONLY` foram esvaziados após a leitura. Nenhuma escrita operacional foi executada.


## 2026-07-31 — Início do detalhe da cotação 3268

Após concluir listagem e paginação, iniciou-se a descoberta somente leitura do detalhe da cotação 3268.

A primeira tentativa buscou o texto `3268` depois da rolagem para `offset=25`; o elemento já não estava visível. A segunda voltou os contêineres ao topo, mas a tabela virtualizada não tornou o código acionável novamente. A terceira ação foi somente estrutural e confirmou:

- código em `td.ng-binding`;
- pai imediato `tr.ng-scope`;
- ausência de `href`, `ng-click`, `ui-sref` e `role`;
- o comportamento de abertura é provavelmente um listener Angular/JavaScript ligado à linha.

Nenhum detalhe foi aberto e nenhum endpoint adicional foi capturado. Conforme o limite de tentativas, o ciclo foi encerrado. `KOPER_STARTUP_DIAGNOSTIC` e `KOPER_QUOTATION_ONLY` foram esvaziados.

**Próximo passo fundamentado:** localizar o `td` com texto exato `3268` e clicar diretamente no `tr` pai antes de executar a paginação visual.


## 2026-07-31 — Quinta tentativa no detalhe 3268 e leitura de processo

Commit `25ca0b6`, deployment `505347e2` (SUCCESS), resultado lido em 2026-07-31T20:22:02Z.

**Hipótese:** o detalhe abre quando o `tr.ng-scope` pai da célula `td.ng-binding` com texto `3268` é clicado enquanto a primeira página ainda está visível, antes da rolagem para `offset=25`. **Resultado: descartada.** O elemento existe no DOM (a inspeção estrutural o encontra de novo), mas `getByText(/^3268$/).locator("xpath=ancestor::tr[1]")` não o resolveu como visível — o clique não ocorreu, o fallback pós-rolagem também não encontrou o código, `quotationDetailReads=[]` e `quotationDetailUrl=null`. A troca para o Flow, a seleção de "Todos" (`budgetAmount=440`) e a paginação (`offset=0` e `offset=25`, 25 registros distintos cada) funcionaram normalmente — o bloqueio é exclusivamente o clique na linha virtualizada.

Este é o **quinto ciclo** consecutivo na mesma família de bloqueio (abrir o detalhe por clique). Variáveis `KOPER_STARTUP_DIAGNOSTIC` e `KOPER_QUOTATION_ONLY` esvaziadas imediatamente após a leitura. Nenhuma escrita operacional.

**Decisão de processo:** em vez de uma sexta hipótese de clique, o Fábio pediu uma leitura do processo. Ela está em `docs/koper-metodo-otimizacao.md` — com a recomendação principal de resolver esta classe de bloqueio por **sessão de gravação assistida (LiveURL)**: o Fábio clica, o worker grava os endpoints. O detalhe da 3268 é o primeiro candidato.

---

## 2026-07-31 — HAR manual do Fábio: mapa da API do fluxo prioritário inteiro

**Método:** em vez de continuar o crawl visual do detalhe da cotação 3268 (5 ciclos sem sucesso por causa da tabela Angular virtualizada), o Fábio capturou manualmente um HAR navegando o fluxo prioritário completo no contexto `Flow Aptos - Bossa`, com o DevTools → Network filtrado em Fetch/XHR. Arquivo de 40MB entregue zipado neste chat.

**Processamento (somente leitura, sanitizado):** o HAR bruto **não foi versionado** (contém `accessToken` e dados pessoais/valores). Um script local extraiu apenas método, caminho, chaves de query (nunca valores) e a **estrutura de campos** das respostas (nunca valores), conforme Seção 3.2/3.3. Resultado consolidado no novo `docs/koper-api-map.md`.

**Resultado — 29 operações REST mapeadas** cobrindo todas as fases do fluxo prioritário:
- **Cadastros-base:** `enterprise`, `multi_company`, `user`, `tags`, `stock_place`, `sector`, `purchase/supplier`, `financial/supplier`, `item_chart_account`, `account`.
- **Suprimentos:** `stock/request`, `product_request`, `entry`, `pending_entry`, `product_entry`, `temp_entry`, `prod_req_comment`.
- **Compras:** `purchase/budget` (cotação), `budget_negotiation`, `purchase`, `purchase_order`, `service_order`, `supply/v2/purchases/details/{id}`.
- **Financeiro:** `bills_to_pay` (+ `/events`), `account`, `item_chart_account`, `receipt`, `xml_invoice`.
- **Troca de empresa:** `POST /login/change_company`.

**Corpos de resposta capturados (8, estrutura no api-map):** `enterprise`, `multi_company`, `user`, `tags`, `stock_place`, `purchase/supplier`, `financial/account`, `financial/bills_to_pay`, `financial/xml_invoice`. Os demais vieram vazios (o Chrome descartou 183 de 195 corpos ao salvar) — endpoint e params confirmados, corpo pendente.

**Bloqueio da cotação 3268 RESOLVIDO:** o detalhe do orçamento é `GET /purchase/v1/budget?budgetId={id}&group=request` — não depende de clicar na linha virtualizada. O crawl visual fica obsoleto. O commit `25ca0b6` (clique no `tr` pai) não é mais necessário para descobrir o endpoint; pode ser mantido só como fallback ou removido. O corpo do detalhe ainda não foi capturado (resposta vazia neste HAR); capturar em diagnóstico direcionado por `budgetId` ou em novo HAR abrindo uma cotação.

**Hipótese confirmada.** O HAR manual é ordens de magnitude mais eficiente que o crawl visual para mapear rotas: uma navegada de ~10 min do Fábio substituiu dezenas de ciclos de deploy. **Registrado em `CLAUDE.md`, Seção 18, como método preferido para descoberta de rotas de telas novas.**

**Próximo passo sugerido:** com as rotas conhecidas, capturar os corpos que faltam por diagnóstico direcionado (agora que o endpoint é conhecido, um GET autenticado pela interface resolve) — priorizar `budget?budgetId` (detalhe da cotação), `purchase`, `purchase_order`, `service_order` e as entradas de estoque. Ou pedir ao Fábio um segundo HAR abrindo uma cotação, um pedido e um recebimento, um de cada, para pegar os corpos numa tacada.

---

## 2026-07-31 — Detalhe do pedido/compra 13667 confirmado

Deployment Railway `f537a98c-041f-47ef-b4ba-ea4c043b46e6` (SUCCESS), resultado em 2026-07-31T22:06:50Z.

O modo direcionado `KOPER_PURCHASE_DETAIL_ONLY=true` abriu somente a rota conhecida pelo HAR, `https://web.koper.com.br/suprimentos/compras/13667`, após login e troca autorizada para `Flow Aptos - Bossa`. A interface disparou `GET /supply/v2/purchases/details/13667`, status 200.

O corpo confirmou a ligação operacional do pedido de serviço: `purchaseId=13667`, `costCenterId=168`, `supplierId=38`, `receiptId=12828`, `receiptNumber=16931`, `purchaseDate=2026-07-30`, `purchaseValue=31415`, `totalPurchase=31415`, `totalProducts=0`, `totalServices=31415`, serviço `17` com quantidade `51,5` e valor unitário `610`, ordem de serviço `11516` finalizada e conta a pagar `billId=15902` / `billToPayId=14525`, vencimento em 19/08/2026, valor `29844,25`. Não há XML/nota fiscal ligada neste registro (`xmlInvoiceId`, `invoiceNumber` nulos).

O navegador também revelou a rota de leitura do próximo elo: `GET /_next/data/{build}/financeiro/contas-a-pagar/15902.json?billToPayId=14525`. Nove POSTs GraphQL auxiliares foram bloqueados; nenhuma escrita operacional foi executada. As variáveis temporárias foram esvaziadas após a coleta.

**Próximo passo:** capturar somente a estrutura sanitizada desse JSON de conta a pagar durante o mesmo diagnóstico direcionado e, com os campos confirmados, mapear o detalhe financeiro sem depender de navegação visual.

---

## 2026-07-31 — Conta a pagar 15902 mapeada diretamente

Deployments Railway `67476478-44f9-400a-a254-cfcc7584238c` e `de103dbc-3079-477d-abc8-0b4364cbea8f` (SUCCESS). O diagnóstico abriu diretamente `https://web.koper.com.br/financeiro/contas-a-pagar/15902?billToPayId=14525` no contexto `Flow Aptos - Bossa`.

Endpoints confirmados:

- `GET /financial/v1/bills_to_pay?billId=15902` — detalhe financeiro;
- `GET /financial/v2/bills-to-pay/15902/events` — histórico de eventos;
- auxiliares de leitura: `item_chart_account`, `account`, `supplier`, `stock_place` e `tags`.

Valores operacionais sanitizados confirmados: `billId=15902`, `billToPayId=14525`, `supplierId=38`, `costCenterId=168`, `chartAccountId=9`, `itemChartAccountId=58`, valor `29844,25`, vencimento em 19/08/2026, status `Pendente`, `isPaid=false`, sem conta bancária, pagamento, comprovante ou boleto vinculados. O endpoint de eventos retornou um registro criado em 31/07/2026. Nomes, CPF/CNPJ, comentários, textos livres e corpo do evento não foram registrados.

O vínculo pedido `13667` → conta a pagar `15902/14525` está fechado. Nenhuma origem de nota fiscal ou recebimento veio em `origins[]` neste título; a ligação foi obtida pelo corpo do pedido. Nove POSTs GraphQL auxiliares permaneceram bloqueados. Nenhuma escrita operacional foi executada. As variáveis temporárias foram esvaziadas após a leitura.

**Próximo passo:** voltar ao fluxo de suprimentos e mapear uma compra de materiais que contenha `purchaseOrders[]` e `products[]`, pois o exemplo 13667 é uma contratação de serviço. Priorizar no HAR as rotas `purchase_order`, `stock/entry`, `pending_entry` e `product_entry` para fechar pedido de materiais → entrada → nota fiscal.

---

## 2026-07-31 — Fluxo de materiais fechado até a conta a pagar

Deployment Railway `33e2e4fb-b8f2-4217-a7c0-e605e200c43c` (SUCCESS). A partir dos identificadores descobertos no HAR, o diagnóstico direcionado e somente leitura confirmou o encadeamento completo de uma compra programada de materiais.

Endpoints confirmados:

- `GET /purchase/v1/purchase_order?orderId=10455` — ordem de compra;
- `GET /stock/v1/product_entry?entryId=13373&pending=false` — entrada de estoque;
- `GET /financial/v1/xml_invoice?invoiceId=d4360ae6-85f9-11f1-9cb1-86c46e718d59` — nota fiscal;
- ao abrir a nota, `GET /purchase/v1/purchase_order?invoiceId={invoiceId}&page=invoice` — vínculo reverso com a ordem.

A ordem `10455`, finalizada, contém o produto `14826`, `orderProductId=12186`, `inputId=14810`, quantidade pedida e recebida `10`, preço final unitário `225,81`, e está ligada à solicitação `10556` / item `10254`. A entrada `13373`, do tipo `Compra programada`, registra quantidade `10`, movimento `15307`, valor total `2258,20` e liga explicitamente a nota fiscal `49222`.

A nota fiscal confirmou `purchaseOrderIds=[10455]`, o mesmo fornecedor `9607`, produto `14826`, quantidade `10`, valor unitário `225,82`, valor dos produtos `2258,20` e total da nota `2478,37`. Ela gerou a conta a pagar `billId=15791` / `billToPayId=14475`, valor `2478,37`, vencimento em 18/08/2026 e ainda não paga.

Assim, o fluxo material está fechado por identificadores estáveis: solicitação `10556` → ordem `10455` → entrada `13373` → nota `49222` → conta a pagar `15791/14475`. Diferenças centesimais entre o preço da ordem (`225,81`) e o valor unitário fiscal (`225,82`) foram preservadas como dados de origem, sem normalização destrutiva.

POSTs GraphQL auxiliares permaneceram bloqueados e nenhuma escrita operacional foi executada. Todos os modos diagnósticos foram desativados após a coleta.

**Próximo passo:** substituir os IDs fixos dos diagnósticos por um extrator de produção parametrizado, com paginação, persistência idempotente e checkpoints por empresa, começando por solicitações, ordens, entradas, notas e contas a pagar.

---

## 2026-07-31 — Núcleo de idempotência iniciado

**Hipótese:** normalizar o JSON recursivamente antes do SHA-256 evita alterações falsas quando o Koper devolve as mesmas chaves em outra ordem ou inclui metadados efêmeros.

Foi criado `src/koper/payload-hash.ts`, já fora da camada de diagnósticos. A normalização ordena alfabeticamente as chaves em todos os níveis e remove `_responseAt` e `_traceId`, inclusive quando aninhados. `hashKoperPayload` gera o SHA-256 do JSON normalizado.

Três testes em `src/koper/payload-hash.test.ts` confirmaram: (1) objetos equivalentes com chaves em ordens diferentes geram o mesmo hash; (2) campos voláteis são removidos em qualquer profundidade; (3) mudança real de status gera outro hash. `typecheck`, `build` e `node --test` passaram sem falhas.

Commits `a63729a` e `e547b4a`; deployments Railway `85e5f97f-5913-4ac9-b8a8-a2e9eb1cefda` e `df79a57e-3323-4b0e-aa5f-12d555973844`, ambos SUCCESS. **Hipótese confirmada.** Nenhuma chamada ao Koper e nenhuma gravação no Elos OS foram feitas neste ciclo.

**Próximo passo:** criar o tipo canônico de registro de staging com `tenant_id`, `entity`, `koper_id`, payload normalizado, hash e metadados obrigatórios; ainda sem conectar ao Supabase até verificar tabela, RLS e policy.

---

## 2026-07-31 — Contrato canônico de staging validado

**Hipótese:** concentrar a criação de registros de staging em um único construtor impede linhas incompletas ou sem identidade multi-tenant antes mesmo de existir persistência.

Foi criado `src/sync/staging-record.ts` com os 15 campos obrigatórios da constituição. `createKoperStagingRecord` exige `tenantId` UUID, entidade não vazia, `koperId` imutável e `mappingVersion` inteiro positivo; define `source='koper'`, normaliza e hasheia o payload sanitizado, inicia o processamento como `pending` e preenche `first_seen_at` / `last_seen_at` com o mesmo instante.

Os testes em `src/sync/staging-record.test.ts` confirmaram a montagem completa da linha e a rejeição explícita de `tenantId='bossa'` e `koperId` vazio. Somados aos testes do hash, são 6 testes passando. `typecheck` e `build` também passaram.

Commits `8cab741` e `96470f9`; deployments Railway `0460c4cb-8574-44cd-aa9b-237083173cd0` e `edbe6dab-d80d-414c-b9c3-a086c6146022`, ambos SUCCESS. **Hipótese confirmada.** Não houve chamada ao Koper nem gravação no Supabase.

**Próximo passo:** inspecionar as migrations existentes para decidir se a staging será uma tabela genérica ou tabelas por entidade; antes de qualquer escrita, criar/verificar RLS, policy por tenant e unicidade `(tenant_id, source, entity, koper_id)`.

---

## 2026-08-01 — Contrato e migration da staging padronizados em `company_id`

Commits `566a85d` e `01fb4eb`; deployments Railway `13d6be22` e `f6db20a2` (`SUCCESS`).

**Hipótese:** usar a mesma identidade multiempresa do Elos OS em todo o contrato evita um segundo modelo paralelo baseado em `tenant_id`, e a combinação de chave canônica + RLS torna segura a preparação da primeira carga.

**Resultado: confirmada no código e na migration.** O tipo `KoperStagingRecord`, seu construtor e os testes agora usam `company_id`/`companyId`. Typecheck e build passaram; os seis testes de normalização, hash e invariantes da staging passaram.

Foi criada a migration `20260801_0067_koper_staging_records.sql`, ainda **não executada**, após confirmar que `0066` já pertence à Inteligência de Suprimentos, com:

- unicidade por `(company_id, source, entity, koper_id)`;
- `payload_hash` SHA-256 validado e `mapping_version` positivo;
- estados `processing_status` e `missing_at_source`;
- RLS habilitada e leitura autenticada limitada a `public.is_company_member(company_id)`;
- nenhuma policy de escrita para usuários autenticados; futuras gravações ficam restritas ao worker com service role.

O Fábio informou o CNPJ da Bossa em 01/08/2026. O valor não foi versionado nem gravado no Railway. Ele será usado somente para resolver `public.companies.id`; depois o worker receberá apenas `BOSSA_COMPANY_ID` como UUID.

**Próximo passo:** executar e verificar a migration no Supabase, resolver o UUID da Bossa pelo CNPJ e configurar `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `BOSSA_COMPANY_ID` no worker antes da primeira amostra do Flow.

---

## 2026-08-20 — Apropriação nativa de todos os itens de solicitação conciliada

**Hipótese:** itens sem `services[]` ou com rateio ambíguo não podem usar `KOPER-SR-LEGACY` como centro de custo; devem permanecer pendentes, enquanto os demais usam exclusivamente o vínculo nativo `services[]`.

O seed `seed-koper-stock-request-items-v2.ts` foi corrigido para gravar `cost_center_service_id=null`, código `KOPER-PENDING-NATIVE-SERVICE` e nome explícito de pendência nos casos sem vínculo determinístico. A execução isolada `migrate-stock-request-fallback-to-pending.ts` confirmou o estado operacional sem escrever no Koper.

Conciliação final no deployment Railway `8022bd72-4ad2-4b84-a3a6-23b784d9a82f` (`SUCCESS`):

- 3.697 itens de solicitação na staging;
- 3.769 linhas operacionais após os rateios por serviço;
- 3.245 linhas com serviço real;
- 524 linhas pendentes: 517 sem `services[]` e 7 com quantidade ambígua;
- quantidade pendente total de 111.762,72;
- zero linhas `KOPER-SR-LEGACY`;
- zero linhas sem classificação.

As 524 linhas já estavam corretamente pendentes, portanto a flag de escrita permaneceu desativada e nenhuma atualização material desnecessária foi executada. O runner diagnóstico foi restaurado para `node dist/export-koper-measurements-by-year.js`.

Commits: `22dc427`, `5197095` e `d6daa1b`. **Hipótese confirmada.**

**Próximo passo:** propagar a apropriação nativa pelos vínculos solicitação → pedido → recebimento/NF-e → título e medir quantidade e valor financeiro efetivamente cobertos.


## 2026-12-08 — Espera de autenticação assíncrona

Hipótese: `domcontentloaded` já resolvido encerrava a corrida de espera antes da resposta do login. O coletor registrava falha em cerca de 3,5 segundos apesar do timeout declarado de 30 segundos.

Alteração mínima: aguardar o desaparecimento do campo de senha por até 30 segundos, mantendo a verificação posterior e o resultado de falha se o formulário continuar visível. Nenhuma credencial, permissão ou escrita no Koper foi alterada.

Validação local: typecheck e build aprovados; dois testes de regressão com página simulada aprovados (resposta tardia na mesma URL e timeout sem autenticação), além dos cinco testes existentes do espelho. A execução real no Railway ainda precisa confirmar ou descartar a hipótese.

O serviço `koper-mirror` está configurado para `node dist/mirror-koper.js --write`, mas o redeploy anterior reutilizou a execução diária antiga, conforme logs. Um build novo deve confirmar o comando efetivo; a proteção contra a promoção antiga permanece ativa. Não aplicar o patch antigo pendente do audit-runner.

Resultado real: commit publicado `e27d30f1dc344945cc391d60d6682413b41e18e6`, deployment `f364ea38-8002-4be1-8ae0-5151f22b6208`. A execução manual de 08/12/2026 às 14h55 (Brasília) confirmou o comando de espelho sem promoção operacional. O formulário continuou visível após a espera completa nas três empresas: zero entidades coletadas e zero registros gravados. A correção resolve a espera prematura, mas a hipótese de que isso restabeleceria a autenticação foi descartada. Não repetir tentativas automáticas sem novo diagnóstico ou correção do acesso configurado. As variáveis de usuário, senha e URL estão presentes; o conector de infraestrutura não revela seus valores. O navegador autenticado pelo usuário continua funcionando.

Os relatórios atuais exportados pelo navegador permitiram conciliar 695 recebíveis do Alma e 3.804 do Flow, além de atualizar 103 baixas de contas do Flow. Os valores e vínculos foram tratados em lotes isolados com cópias anteriores, IDs estáveis e conferência posterior; isso não equivale a concluir a coleta de notas, pedidos, medições ou apropriações posteriores ao espelho de 26/11. Regras futuras de reajuste e anexos contratuais seguem pendentes. Não declarar a migração completa.

## 2026-12-08 — Nova senha e seleção de empresa

A senha atualizada manualmente foi aplicada isoladamente ao coletor. A execução `fa7b0e8b-b9b5-44ea-afa0-9dce9131126a` autenticou e concluiu 50 entidades de Bossa e Flow: 47.389 registros listados, 775 inseridos e 2.373 atualizados no espelho, sem promoção operacional. Duas NF-e antigas do Flow retornaram HTTP 500. A etapa Alma falhou ao clicar no span do botão de troca de empresa.

A interface autenticada confirmou que o botão real da Alma funciona. O seletor agora aciona o elemento com role button dentro do cartão da empresa, preservando a validação posterior do enterpriseId e o bloqueio de escritas operacionais. Typecheck aprovado; confirmação do seletor no coletor ainda pendente.

A configuração antiga pendente do audit-runner foi arquivada fora do deploy. A revisão automática rejeitou recolocá-la na fila porque poderia reativar a promoção antiga em um deploy futuro. A configuração ativa desse serviço continua desligada.

A execução com o seletor de botão ainda sofreu timeout de ponteiro no coletor. A seleção passa a usar Enter no botão nomeado e visível; isso usa a ativação padrão do controle sem `force` nem alteração de dados. A validação do enterpriseId continua obrigatória. Typecheck aprovado; resultado em produção precisa ser conferido antes de declarar a coleta Alma atualizada.

Resultado confirmado: deployment `7b32d146-d88e-4777-82cf-52a14e730cfa`, de 19:08:55 a 19:11:24 UTC. Alma autenticou e concluiu as 25 entidades: 6.172 listados, 247 inseridos e 650 atualizados, sem erros nem detalhes ausentes. A hipótese da ativação por teclado foi confirmada. A coleta agendada voltou ao escopo `bossa,flow,alma`. Typecheck e build aprovados. As duas NF-e antigas do Flow que retornam HTTP 500 continuam pendentes.

Promoções operacionais foram executadas separadamente da coleta, com escopo Bossa e obra explícitos, teste transacional com rollback, cópias anteriores para atualizações e conferência de totais. Flow: 255 novos títulos (incluindo 17442, confirmado por Fábio como despesa distinta de 14245), 22 atualizações adicionais às 103 baixas anteriores, 60 solicitações/282 itens e 141 pedidos/299 itens/282 vínculos às solicitações. Descontos dos novos pedidos usam o preço líquido da origem, sem subtrair novamente os percentuais do cabeçalho. Três solicitações e 22 pedidos ficaram pendentes por divergências de quantidade/unidade ou falta de vínculo. As previsões que Fábio já havia retirado não foram restauradas.

Alma: 133 títulos novos e 96 atualizados, com 64 baixas históricas; os 817 títulos elegíveis da empresa Alma coincidem com a origem em valor, vencimento e situação. Os 35 títulos da obra na matriz Bossa também conferem. Deployment de apropriação `063bdd14-fd42-432c-8ac3-a67938813991`: 163 títulos, 165 linhas, R$ 692.681,34; zero linhas faltantes e zero rateios desequilibrados. `KOPER_TOOL_WRITE` foi restaurado para `false`, sem cron no serviço de ferramentas.

Conferência atual: Flow 4.288 títulos ativos, 4.281 apropriados (5.120 linhas), sete sem apropriação totalizando R$ 6.576,11; Alma 852 títulos ativos, 761 apropriados (779 linhas), 91 sem apropriação totalizando R$ 555.291,40. Todos os rateios existentes fecham com o principal. Memória fornecedor/produto/insumo: 1.995 associações. As referências e SQL de cada lote foram registrados em evidências privadas fora do repositório; nenhum segredo foi incluído.

Próximo passo: concluir a transferência dos XML/anexos e a promoção das notas/recebimentos/medições atuais, resolver os vínculos pendentes e conferir as regras de reajuste futuro. As novas NF-e não podem receber caminhos de XML fictícios: o modelo exige arquivo e hash reais. Não declarar migração 100% nem desativar o Koper antes da conferência completa.

## 2026-12-08 — Compras pendentes e recuperação das entradas de estoque

Três solicitações foram importadas parcialmente: 32 itens consistentes e 21 insumos novos. Quatro itens sem aprovação ou com quantidade/embalagem divergente continuam excluídos; os cabeçalhos estão explicitamente parciais. Mais 19 pedidos, 34 itens e 27 vínculos às solicitações foram importados, no total de R$ 16.423,32. Totais Flow: 902 solicitações e 1.506 pedidos. Restam os pedidos 10516 (recebido excedente), 10997 (lixas divergentes) e 892 (fornecedor ausente). A memória fornecedor/produto passou a 2.002 associações, com sete novas verificadas e cinco novos candidatos separados por diferenças de especificação ou unidade.

O catálogo do espelho não incluía entradas de estoque; a fonte antiga do Flow terminava em julho. O commit `0c1f023e2f3c4341937b50e1a0f60714cd32806b` acrescenta somente os GET já utilizados pelo coletor antigo: `/stock/v1/entry` e `/stock/v1/product_entry`. Novas entidades `mirror.stock_entry` e `mirror.stock_entry_detail`; as entidades antigas permanecem intactas. Typecheck, build e os cinco testes existentes do espelho passaram.

Execução confirmada do deployment `e5368f88-6c6f-4de4-ae5c-c846a6f4c00e`, entre 21:08:56 e 21:18:50 UTC: Bossa 1.075, Flow 1.739 e Alma 146 entradas, cada uma com detalhe; 5.920 registros inseridos no espelho, zero falhas e zero listas incompletas. A execução cron terminou com sucesso. O filtro temporário de entidade foi removido da configuração; o próximo deployment aplica novamente o catálogo completo às três empresas.

Das 206 entradas do Flow ausentes na fonte antiga, 91 fecharam integralmente em produto, unidade, custo e quantidade acumulada. Elas geraram 93 recebimentos históricos, 167 itens e R$ 250.690,45 em itens. Cada um dos três lotes passou em teste com rollback antes da aplicação. Totais posteriores: 1.159 recebimentos, zero divergências de quantidade dos itens promovidos e nenhum novo usuário/data de aprovação atribuído. Os documentos reproduzem entradas efetivadas na origem, sem gerar pagamentos, novas despesas, recalcular pedidos ou lançar de novo movimentações de estoque. As fotografias da origem e hashes foram preservados nos vínculos de importação e nas evidências privadas.

Permanecem 115 entradas novas: 41 avulsas e 74 ligadas a compras com custo/quantidade/vínculo ainda divergente. Há também exceções históricas anteriores a esta coleta. O estoque físico não está conciliado: ainda não há movimentações operacionais importadas no módulo de estoque do Flow. Não confundir os recebimentos históricos com saldo atual disponível; esse saldo depende de entradas, saídas, consumos e transferências.

Antes desta continuação, já haviam sido importadas 91 notas manuais/recibos (94 itens, R$ 623.554,47 e 100 vínculos a títulos existentes) e 11 medições (R$ 91.080,94). Totais Flow: 1.955 notas manuais e 149 medições. A nota 13607 aguarda a resposta sobre possível duplicidade; quatro medições aprovadas dependem de contratos históricos ou de conferência do excedente contratual. XML originais e anexos continuam pendentes; o bloqueio de leitura de URL `blob:` não foi contornado.

Financeiro preservado: Flow 4.288 títulos ativos, R$ 19.207.117,22; Alma 852, R$ 8.621.784,60. Apropriações existentes continuam equilibradas. AR e Flow2 não foram alterados. Não executar novamente os SQL aplicados; os lotes possuem identificador e proteção contra repetição. Próximo passo: tratar as exceções, os XML/anexos, o saldo real de estoque e as regras futuras de reajuste antes de encerrar o Koper.

## 2026-12-08 — Valores exatos das entradas e início do suprimento da Alma

Hipótese confirmada: parte das entradas pendentes do Flow usava custo unitário de estoque arredondado a centavos, enquanto o movimento preserva o total mais preciso. A importação passou a preservar `totalProductValue` e calcular o custo por quantidade com seis casas, após conferir fornecedor, documento, pedido e compatibilidade com o arredondamento exibido. Não foi alterado o preço do pedido. Dois lotes importaram 62 recebimentos/134 itens, R$ 230.169,26. Um terceiro lote resolveu seis entradas com rateios cujas quantidades restantes fechavam exatamente: oito recebimentos/18 itens, R$ 17.705,70. Todos foram testados com rollback antes da aplicação.

Flow: mais 70 recebimentos/152 itens nesta continuação, R$ 247.874,96. Total operacional 1.229; as duas continuações de estoque somam 163 recebimentos/319 itens, R$ 498.565,41. Zero divergências de quantidade acumulada ou custo versus total nos itens novos. Restam 49 das 206 entradas novas: 41 avulsas e oito compras com documento, pedido, quantidade ou itens ainda incompletos. Não gerar saldo físico somente a partir dos recebimentos; movimentos operacionais continuam zerados.

Alma: identificadas 98 solicitações e 199 pedidos no espelho. Estão preparadas 75 solicitações da obra/acompanhamento 133/local 267, com 317 linhas, duas parciais e 47 insumos ainda novos. Outras 21 não possuem esse vínculo ao acompanhamento e duas estão canceladas. O primeiro teste transacional foi integralmente desfeito pelo trigger que exige orçamento aprovado e base. O único orçamento da Alma, `6adf41e0-8c55-4d21-afb3-45b3d62d5d5e`, continua em elaboração e não base; 70 itens, R$ 37.480.686,14. A revisão foi entregue a Fábio e a decisão sobre torná-lo base está pendente. Não inventar aprovação nem desabilitar o trigger. Os SQL de solicitações preparados NÃO foram aplicados e exigem atualização/verificação antes de execução.

Foram importados os 11 pedidos diretos da Alma que não dependem das solicitações bloqueadas: 14 itens, R$ 6.980,78, dois insumos novos. Também oito recebimentos históricos/11 itens, R$ 6.586,80, vinculados a esses pedidos. Testes com rollback e aplicação conferidos; zero diferenças entre itens e cabeçalhos ou quantidades recebidas. Restam 141 pedidos dependentes das solicitações e o pedido 10508, cujo produto 7658 está em unidade no Koper e metro no insumo vinculado. 46 pedidos cancelados/rascunhos não foram promovidos.

Contas a pagar e apropriações continuam nos totais conciliados: Flow 4.288 títulos/R$ 19.207.117,22, sete sem apropriação; Alma 852/R$ 8.621.784,60, 91 sem apropriação. Os documentos sem classificação foram revisados, mas não recebem serviço por suposição. Os três títulos da Alma com pedidos recém-importados ainda apontam para itens sem serviço na própria origem.

Para mapear saídas e saldo atual, a aba local do Koper foi aberta e está no login. A entrada foi solicitada a Fábio; nenhum contorno de autenticação foi tentado. Permanecem pendentes XML/anexos originais, a resposta sobre Google 360, contratos/medições e regras futuras de reajuste. Não houve mudança de código do coletor ou configuração operacional nesta continuação; apenas importações guardadas e este registro. AR e Flow2 permaneceram fora do escopo.

A memória de produtos foi revisada nas NF-e da Alma: 159 ocorrências candidatas, agrupadas em 143 códigos de fornecedor. Foram importadas 88 associações exatas, com fornecedores/insumos ativos, unidade compatível, fator de conversão um e hashes da origem conferidos; total Bossa 2.090. Outras 55 chaves ficaram pendentes: 31 por unidade/conversão e 24 por especificação, código fiscal genérico ou conflito entre insumos. Exemplos incorretos da própria origem foram separados (DN150 versus DN100, refletor versus relé, tenda 2x2m versus 3x3m). O lote `alma-memoria-insumos-20261208` passou em rollback antes da aplicação. A memória atual não armazena fator de conversão; não gravar conversões de embalagem como se fossem um. Notas aprovadas, estoque e títulos não foram alterados.


## 2026-12-08 — Notas manuais da Alma e documentos da matriz

Foram importados 374 documentos manuais da Alma: 349 da empresa Alma e 25 registrados na matriz Bossa com centros de custo da Alma. Total: 378 itens, 507 vínculos a contas existentes e R$ 6.164.202,77 líquidos. Os 14 lotes Alma e dois da matriz passaram em rollback antes da aplicação; contagem, líquido, parcelas e fotografias da origem foram conferidos. Não houve novos títulos, pagamentos, alteração de fornecedor financeiro ou rateios. Fornecedores legados foram preservados mediante identidade imutável Koper ou vínculo canônico confirmado. Desdobramentos usam os títulos ativos finais com recibo explicitamente identificado na origem.

Duas guias com número/valor iguais foram distinguidas por códigos de pagamento e baixas diferentes. Duas notas foram ligadas aos recebimentos exatos de materiais; quatro possíveis ligações continuam retidas por divergência de cadastro de fornecedor. Documentos sem apropriação permanecem com classificação pendente. Não foi atribuída nova pessoa/data de aprovação. Anexos originais continuam pendentes.

Restam 55 rascunhos, cinco previsões e um documento de R$ 75,54 com emitente divergente. As previsões não foram promovidas como notas efetivadas; seus títulos existentes foram preservados. Não escolher a pessoa jurídica padrão da Alma por suposição: projeto sem vínculo e NF-e históricas com três CNPJs destinatários. A definição atual e exceções históricas ainda precisam ser conferidas antes de emitir documentos.

Os 186 itens de NF-e do Flow sem insumo foram confrontados pela chave fiscal, código do fornecedor, quantidade e valor. Há 190 ocorrências de origem para esses 186 itens, todas sem produto/insumo Koper vinculado e sem correspondência exata na memória atual. Não usar posição da linha como chave e não inventar associação. Memória reutilizável permanece em 2.090 vínculos.

Validação final: 374 notas, 378 itens, 507 parcelas; zero divergências e zero contas duplicadas entre notas. Financeiro preservado: Flow 4.288 títulos/R$ 19.207.117,22, 5.120 rateios e sete sem apropriação; Alma 852/R$ 8.621.784,60, 779 rateios e 91 sem apropriação. Todos os rateios existentes fecham. Nenhuma alteração de código do coletor, configuração, orçamento, estoque físico, AR ou Flow2. Acesso local e orçamento base da Alma continuam pendentes; não interpretar “continuar” como aprovação do orçamento. SQL aplicados não devem ser reexecutados; evidências e manifesto privados preservam origem, hashes e fotografias.


## 2026-12-09 UTC — Exceções de identidade e retomada dos arquivos originais

Confirmado defeito na rotina privada `elos_import.ensure_supplier`: CPF mascarado era reduzido a dois dígitos e comparado com cadastros antigos igualmente truncados. A migração `20261209_0001_koper_supplier_masked_document_guard.sql` rejeita documentos incompletos/mascarados como chave fiscal e prioriza o identificador imutável de origem antes da busca por documento completo. Preservados assinatura, contexto e privilégios existentes. Testes transacionais de documento mascarado, curto, completo e mapa já existente passaram, com todos os dados de teste desfeitos.

Lote `bossa-excecoes-fornecedores-20261209-01` testado com rollback e aplicado uma vez: cinco mapas de fornecedor corrigidos por ID original, uma nova filial identificada por CNPJ explícito em duas fontes, dois cadastros corretos criados, seis pedidos e quatro recebimentos corrigidos. Quatro notas da Alma foram ligadas aos recebimentos; a cadeia passou de duas para seis ligações. Um recibo do Flow e seu título tiveram o fornecedor corrigido, e a nota de frete da Alma retida por filial divergente foi importada após corrigir o fornecedor do título existente.

Foram corrigidos dois fornecedores financeiros, sem alterar valores, vencimentos, situação, baixa ou apropriação. Guardas de fotografia completa, fonte, empresa, obra e hashes verificaram as gravações; registros anteriores preservados e alterações de notas auditadas. Não fundir matriz e filial e não usar uma chave Pix como CPF por suposição. Nenhuma mudança de estoque físico ou item/valor de pedido, nenhuma nova conta ou pagamento. A correção se limitou a Bossa/Flow/Alma; AR e Flow2 não foram tocados. XML/anexos ainda dependem de exportação normal pelo Koper, sem contornar o bloqueio anterior de URL blob.

Conferência após aplicação: Alma 375 notas/recibos, 379 itens, 508 vínculos a contas e R$ 6.164.278,31 líquidos; seis notas ligadas a recebimentos. Zero desequilíbrios nos documentos e zero mapas revistos ainda apontando para documento fiscal truncado. Financeiro permaneceu nos totais conciliados anteriores. Privilégio da rotina privada continua restrito ao postgres.

Usuário concluiu o login no Koper. Na Alma, a opção normal `Relatórios → Arquivos das notas (.zip)` foi localizada e acionada com filtros de todos os períodos. A conexão do navegador foi interrompida antes de confirmar download ou conteúdo. Não declarar XML/anexos migrados e não repetir a exportação sem conferir se houve arquivo nos downloads. A conexão com o Chrome precisa ser restabelecida; não foi usado outro navegador nem acesso alternativo aos XML bloqueados por blob.
