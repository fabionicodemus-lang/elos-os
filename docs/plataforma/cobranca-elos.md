# Cobrança Elos — painel administrativo

A conta administradora entra em `/plataforma/ambientes` após o login. O menu e o botão **Cobrança Elos** abrem `/plataforma/cobranca`. O acesso aos dados é restrito ao administrador fundador com e-mail confirmado, inclusive nas chamadas diretas ao banco.

## Entregue nesta etapa

- Cadastro de pagador por construtora, contatos, plano, mensalidade e dia de vencimento.
- Preparação de mensalidades, sem criar títulos no banco.
- Área `/plataforma/cobranca/servicos` para implantações, orçamentos, cronogramas, acompanhamento e outros serviços. Cliente escolhido explicitamente; obra/referência opcional; valor total; pagamento à vista ou em até 120 parcelas.
- Prévia mensal com centavos preservados e ajuste individual de valores e datas (inclusive entrada). Gravação atômica do serviço e de todas as parcelas, idempotente por solicitação.
- Resumo por serviço com recebido e saldo previsto; acesso às cobranças de cada parcela. Cancelamento conjunto somente antes de emissão/recebimento, preservando histórico. Parcelas vinculadas não podem ser alteradas isoladamente pelo formulário genérico.
- Identificador por envio do formulário e índice único de mensalidade por cliente/competência para impedir duplicidade.
- Snapshot do pagador, cancelamento apenas de preparações e histórico imutável para o usuário.
- Listagem paginada e ordenada por vencimento, filtro por mês, empresa e situação.
- Resumo no banco com valores preparados, abertos, vencidos e recebidos por mês de vencimento. Recebimentos e registros bancários só poderão ser gravados pela integração no servidor.
- Isolamento das cobranças imobiliárias das construtoras: não altera vendas, parcelas, boletos ou recebimentos existentes.

## Dependência confirmada com Fábio

Banco escolhido: **Sicredi**. Em 15/12/2026, o banco confirmou por e-mail a homologação dos arquivos de cobrança **CNAB 240 da Nicodemus Engenharia**, beneficiária das cobranças do Elos OS. A homologação é deste convênio e não se estende à AR ou às SPEs. A habilitação da Cobrança Online por API ainda não foi confirmada.

Para remessas, o banco orientou usar `CCCCCMDD.XXX`: código do beneficiário, mês e dia de geração, e extensão única no dia. Usar `O`, `N` e `D` para outubro, novembro e dezembro e evitar extensões do retorno, como `CRT` e `R01`. A confirmação do banco não registra títulos nem habilita um emissor no Elos OS.

A aplicação não registra boletos, não envia mensagens nem consulta pagamentos nesta etapa. A interface identifica expressamente essa limitação. Os campos de estado bancário são reservados à futura integração; não são prova de integração operacional. O conector existente em `lib/collections/bank-sandbox` é apenas de homologação e não foi ativado nem alterado.

## Para concluir a operação bancária

1. Para operação por arquivo, implementar geração de remessas e importação idempotente de retornos CNAB 240 para o convênio homologado. Para operação por API, confirmar e habilitar separadamente a Cobrança Online no Sicredi.
2. Obter cooperativa, posto, código do beneficiário, aplicação de produção / x-api-key e código de acesso por conta. Guardar segredos somente no servidor, separados dos convênios das construtoras.
3. Completar os endereços dos pagadores e validar CPF/CNPJ antes de registrar.
4. Implementar e homologar registro, consulta, PDF oficial e baixa, com reserva durável, prevenção de reemissão após timeout e validação de beneficiário, pagador, nosso número, valor e vencimento.
5. Confirmar canal/remetente de envio da Elos e integrar e-mail/WhatsApp com evidência de envio. Não equiparar abrir o aplicativo a enviar a mensagem.
6. Implementar consulta de liquidação (incluindo data-movimento), identificação exata, recebimentos parciais, repetição de eventos e estornos. Webhook deve ser autenticado e sua informação conferida por consulta bancária.
7. Homologar ponta a ponta antes da ativação. Esta entrega não ativa produção bancária.

Documentação oficial: https://developers.sicredi.com.br/public/docs/como-obter-acesso-%C3%A0-api-de-cobran%C3%A7a e https://developers.sicredi.com.br/public/docs/webhook-completo.

## Validação

`node --experimental-strip-types --test tests/platform/billing*.test.mjs` executa casos de autorização e restrições em PostgreSQL/PGlite: usuário da construtora, outro administrador global, e-mail não confirmado, anônimo, duplicidade, snapshots, cancelamento e tentativa de fabricar recebimento. Os testes de serviços cobrem arredondamento, fim do mês, ano bissexto, entrada personalizada, falhas sem gravação parcial, repetição de requisição, alteração indevida de parcelas e bloqueio de cancelamento após registro bancário.

Executar também lint dos arquivos alterados, TypeScript e build Next.js. A migration é aditiva e não cadastra valores/contratos nem envia cobranças reais.
