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

## Operação no painel

O titular da plataforma filtra por construtora, confere o endereço e seleciona até 25 cobranças preparadas da mesma página. A emissão simples usa o padrão homologado sem juros, multa, desconto ou protesto. A reserva grava os dados de emissão, números e o arquivo em uma única transação. Baixar novamente recupera o mesmo arquivo. Enviar uma única vez pelo Sicredi. Nunca importar uma remessa como retorno.

O arquivo de retorno T/U de um lote é conferido pela conta, documento do beneficiário, nosso número, seu número, pagador, valor e vencimento. Uma entrada confirmada (02) libera o PDF. A liquidação de valor exato (06 ou 61) registra o recebimento. Rejeições, baixas e liquidações divergentes exigem conferência. Ocorrências sem correspondência são contadas separadamente. O acesso à gravação de dados bancários é exclusivo do servidor após autorização do titular. Sem envio automático de mensagens.

## Configuração e limites

Aplique a migração platform_billing_sicredi. O administrador da infraestrutura provisiona a linha única de platform_billing_sicredi com o UUID do fundador em created_by e os dados do convênio homologado em agreement (name, document, cooperative, post, beneficiary, account, digit, todos texto). Confira o último sequencial de arquivo e de título antes do primeiro uso. O byte de geração é 2. O teto é 99.999 números e 999 remessas por dia. Não reutilizar a faixa de teste 91001–91005. Os dados bancários e arquivos ficam fora do repositório.

A API permanece desligada sem a contratação e validação com o Sicredi. Configure ELOS_SICREDI_API_KEY e ELOS_SICREDI_ACCESS_CODE somente no servidor de produção e habilite ELOS_SICREDI_ONLINE=enabled apenas após homologar o fluxo online. A reserva precede o POST e, em caso de dúvida, o operador consulta o mesmo título sem repetir a emissão. A consulta valida o pagador, valor, códigos, data e identificadores. Não há baixa automática por pedido de cancelamento. Validar em produção controlada os campos da consulta V2, a liquidação e o PDF bancário antes de liberar o canal. Não configurar as credenciais no navegador.

Documentação oficial em https://developers.sicredi.com.br/public/docs/como-obter-acesso-%C3%A0-api-de-cobran%C3%A7a e https://www.sicredi.com.br/media/produtos/filer_public/2026/03/12/manual_cnab_240_29.pdf .

## Validação

Execute `node --experimental-strip-types --test tests/platform/billing*.test.mjs`, ESLint, TypeScript e o build Next.js. Os testes incluem PGlite, acesso restrito, falhas de lote, retorno repetido, dados divergentes, confirmação, rejeição, baixa e geração de PDF com dados fictícios.
