# Relatórios financeiros da Elos IA

Pedidos de relatório nas personas Diretoria e Financeiro geram resumo na conversa e um PDF real no cartão **Baixar PDF / Abrir relatório**. Pedidos explícitos de relatório financeiro selecionam a ferramenta de geração no primeiro passo. Pedidos de PDF sobre a resposta anterior preservam o contexto da conversa.

| Modelo | Conteúdo |
| --- | --- |
| Inadimplência consolidada | Saldo vencido, clientes, parcelas, maior atraso, faixas de atraso, ranking completo e todas as parcelas vencidas |
| Inadimplência individual | Identificação do cliente, saldo, envelhecimento e todas as parcelas vencidas, com atualizado, pago e saldo |
| Recebimentos | Entradas líquidas, baixas, estornos, evolução mensal e movimentos por data |
| Pagamentos | Saídas líquidas, baixas, estornos, evolução mensal e movimentos por data |
| Fluxo de caixa | Realizado, previsto, projeção da Engenharia quando disponível, saldo inicial e acumulado, em A4 paisagem |
| Contas a receber | Carteira aberta por cliente, parcelas, valores atualizados, pagos e saldos |
| Contas a pagar | Compromissos por fornecedor, parcelas e agenda de vencimentos |

## Origem e cálculos

Reutiliza os carregadores paginados das consultas financeiras da IA, a RPC de histórico e `titleFinancialValues` / `titleFinancialTimeline`, também usados nas telas financeiras. Não imprime texto ou valores inventados pelo modelo. Recebimentos parciais e estornos usam suas datas efetivas. Histórico divergente do líquido pago é excluído da distribuição por data e identificado como parcial no PDF e no resumo. Ausência de datas também gera aviso.

Inadimplência é posição atual. Datas opcionais filtram vencimentos; não reconstituem um saldo histórico. Títulos cancelados e quitados não entram em saldos abertos. No fluxo, vencidos abertos permanecem no vencimento original e compõem o acumulado inicial quando anteriores ao período. Engenharia mensal é posicionada no fim do mês. Saldo do fluxo não é saldo bancário.

Cliente/fornecedor é resolvido por cadastro único (ID ou nome), com erro explícito para homônimos. Obra é resolvida entre as obras autorizadas. `todas` consolida somente a empresa atual. Não existe truncamento silencioso: documentos com mais de 20.000 movimentos/parcelas pedem divisão do período/obra.

## Identidade e acesso

PDFs vetoriais em A4, com IBM Plex Sans e Space Grotesk incorporadas, com logos PNG já normalizadas do cadastro da construtora e da obra efetivamente consultada. Consolidado usa somente a construtora. Sem logo, exibe nomes. Tabelas têm cabeçalho repetido, texto quebrado e paginação. Nenhuma imagem externa é baixada durante a renderização.

O PDF é salvo no bucket privado já existente `ai-action-attachments`, com caminho único `company/user/uuid/report-kind-project.pdf`. Não altera títulos, baixas, contratos ou migrações. A sessão do usuário e RLS continuam aplicáveis. O cartão fica no histórico de sessão já usado pela conversa; o arquivo preserva a fotografia gerada, não recalcula ao baixar. Um novo pedido atualiza os dados e gera outro PDF.

A rota `/api/elos-ia/reports` exige login, empresa atual, autoria, permissão financeira correspondente e acesso à obra. Usa `private, no-store`; não expõe link público nem chave privilegiada. O acesso via cartão é pessoal. O bucket continua seguindo suas políticas preexistentes de anexos do próprio usuário.

## Validação

`node --test tests/reports/*.test.mjs` cobre cálculos, pagamentos parciais, estornos, histórico incompleto, homônimos, limites, modelos PDF, paginação, geração, falhas de upload e autorização de download. CI também roda regressões de consultas/gráficos financeiros e TypeScript.
