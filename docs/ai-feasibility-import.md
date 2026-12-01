# Importação de estudo de viabilidade pela Elos IA

## Fluxo

1. Selecionar a construtora e o empreendimento existente no cabeçalho.
2. Na persona Diretoria, Engenharia ou Financeiro, anexar o estudo e pedir: “Leia este estudo de viabilidade e prepare o lançamento para eu revisar”. Usa a leitura de anexos já existente na Elos IA.
3. A ação `preparar_estudo_viabilidade` cria somente uma proposta, exibida no chat e em Ações pendentes. Pedidos de importação identificados com anexo são direcionados à preparação, sem passar pela consulta de resultado econômico que exige baseline.
4. **Revisar dados do estudo** abre uma página com totais declarados, premissas, tipologias, áreas adicionais, observações e referências de páginas/células. Permite corrigir campos e adicionar/remover linhas antes da confirmação.
5. O botão **Confirmar lançamento do estudo**, com conferência obrigatória, cadastra um novo estudo em rascunho. Permissão e empresa são revalidadas no servidor e no banco.

## Dados e limites

- Campos ausentes/ilegíveis permanecem `null` na extração e na memória de revisão. Zero só é usado quando informado. Nunca buscar valores operacionais atuais para preencher silenciosamente o estudo histórico.
- Tipologias e áreas completas são inseridas nas coleções do módulo de viabilidade. Linhas incompletas ficam integralmente na memória da importação para complementação. Forma de pagamento e CUB-base incompletos também ficam na memória, sem inventar o restante.
- O cadastro legado do simulador exige algumas premissas e tem valores padrão. As premissas não preenchidas pela importação são explicitadas na página do estudo; seus indicadores são identificados como **simulação com premissas atuais**, separada dos totais declarados no arquivo.
- Outros dados sem campo específico (custos globais discriminados, cronogramas, premissas especiais) ficam em observações com referência da fonte. Não são transformados automaticamente em orçamento executivo, unidades, contratos ou lançamentos financeiros.
- O empreendimento ativo fornece contexto; a ausência de baseline aprovado, orçamento ou tabela de preços não bloqueia preparar/cadastrar o estudo.
- A importação não aprova viabilidade nem substitui baseline. Como se destina a um empreendimento existente, fica bloqueada a conversão desse rascunho em outro empreendimento para evitar duplicação. O fluxo de aprovação de estudos manuais não importados permanece inalterado.
- Arquivo fonte permanece vinculado à proposta no bucket privado existente e é aberto por URL temporária. A memória guarda extração original, revisão confirmada, campos mapeados, usuário e horário. Não há envio de arquivos a destinatários.
- Repetir a confirmação da mesma proposta retorna o mesmo estudo. Erros em qualquer linha desfazem todo o cadastro. Preparações anteriores com o mesmo nome de arquivo geram aviso; nome igual não é prova de conteúdo igual e não bloqueia revisões legítimas.

## Validação

Testes PostgreSQL/PGlite usam empresas e documentos fictícios: ausência de escrita no domínio ao preparar, isolamento entre construtoras, permissão revogada, proposta expirada/descartada, campos forjados, rollback, idempotência, preservação de dados ausentes e bloqueio de substituição/conversão de baseline. Testes do contrato da ferramenta verificam roteamento e extração sem dependência de dados operacionais.

`node --test lib/elos-ia/*.test.mjs tests/commercial/*.test.mjs`

Interface verificada com formulário real e dados fictícios em desktop/mobile. A leitura real de cada PDF depende de sua legibilidade e do provedor de IA existente. O screenshot enviado para esta tarefa mostra a tentativa anterior, não contém o PDF completo; nenhum estudo comercial real foi confirmado durante a implementação.


## Correção de linhas parciais (30/11/2026)

A confirmação mantém todas as tipologias/áreas, usando SQL NULL para valores desconhecidos. O documento importado possui editor próprio na página do estudo; os indicadores do simulador legado não são executados sobre premissas ausentes. Preços por unidade e custos totais de uma linha podem ser mapeados aritmeticamente quando sua área é conhecida, sem escolher fases de venda nem inferir alíquotas.

A migration `20261130150000_ai_feasibility_partial_rows.sql` recupera coleções originalmente omitidas somente quando ambas continuam vazias. Não altera premissas do estudo e conserva snapshot de edições posteriores. Revisões autenticadas usam versão e timestamp, guardam o payload anterior e não sobrescrevem um campo do simulador se o usuário não o alterou na revisão do documento. Mudanças concorrentes nas coleções bloqueiam a substituição. Nenhuma RPC usa conta de outra empresa nem modifica baseline aprovado.

Configuração opcional de documentos: `ELOS_IA_DOCUMENT_MODEL` e `ELOS_IA_DOCUMENT_REASONING_EFFORT`; ausentes, usam o modelo/nível vigente. Para um modelo diferente, tarifas específicas `ELOS_IA_DOCUMENT_{INPUT,CACHED_INPUT,OUTPUT}_USD_PER_1M` ou tabela Standard do código, sem herdar tarifas do modelo comum. Não ativado automaticamente; consultar `ai-model-study-2026-11-30.md` e avaliar qualidade/latência/cotas.

## Leitura integral de planilhas

Em Excel (.xlsx/.xls) e CSV, basta anexar a planilha e pedir “importe”. A tela de viabilidade, a intenção expressa ou os indicadores econômicos encontrados no próprio documento encaminham o pedido diretamente à preparação. Outros pedidos, como importar boletos, não são redirecionados.

O servidor lê todas as abas, inclusive ocultas, com endereços de células, valores brutos e exibidos (percentuais, datas e moedas), fórmulas e respectivos resultados salvos. Não executa fórmulas nem consulta vínculos externos. Isso evita depender da amostra de linhas de um anexo genérico. A análise percorre todo o esquema, preserva tipologias/áreas parciais e inclui referências para revisão. Pares isolados de rótulo/valor com correspondência inequívoca podem complementar campos omitidos; divergências e cenários alternativos ficam sinalizados, não sobrescritos. Campos sem base ficam em branco, sem inventar zeros ou valores operacionais.

O chat informa quantidade de premissas/totais preenchidos e o aviso de leitura informa quantas abas e células foram analisadas. Se a transcrição exceder o limite de 150 mil caracteres, a importação falha explicitamente em vez de produzir um rascunho baseado numa amostra silenciosa. Nesse caso, envie uma cópia com as abas relevantes. Arquivos com fórmulas sem valores salvos devem ser recalculados e salvos no Excel para obter esses valores. Nenhum estudo vazio é criado. O lançamento permanece sujeito à aprovação humana existente.
