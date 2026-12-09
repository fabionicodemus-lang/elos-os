# Recebimento SEFAZ e origem da NF-e

Acesse Financeiro → Notas Eletrônicas → SEFAZ, selecione a obra e cadastre o A1 (.pfx/.p12), senha e UF da SPE. O servidor valida a abertura do arquivo, criptografa arquivo e senha e inicia a primeira consulta ao Ambiente Nacional. Produção permite consulta automática; homologação permanece manual.

O botão **Enviar XML** permanece disponível nas notas eletrônicas e também no cabeçalho da SEFAZ. Ele abre diretamente o importador manual existente, sem precisar de certificado ou conexão com a SEFAZ, mantendo a conferência de fornecedor, SPE, itens, pedidos, recebimentos e parcelas.

A consulta traz documentos destinados ao CNPJ da SPE: resumos, XMLs completos e eventos. Não é um serviço de NFS-e municipal/nacional. Um resumo não garante que o XML já esteja disponível; sua liberação pode depender de manifestação do destinatário. O Elos não registra ciência ou confirmação fiscal automaticamente.

Ao abrir uma nota, as sugestões usam o CPF/CNPJ exato do fornecedor e a obra/SPE selecionada. Valor, data próxima e referência xPed do XML ajudam a ordenar pedidos de compra, contratos e ordens de serviço elegíveis. A sugestão não equivale a uma aprovação: o usuário confirma a origem ou registra explicitamente a ausência de vínculo. Faturamento parcial pode ter valor diferente do contrato. Uma falha de consulta não é exibida como ausência de origem.

O vínculo é auditado e preservado na nota importada. Ao receber o XML completo, uma origem confirmada no resumo é carregada para ele. Importação e gravação da origem ocorrem na mesma transação. O pedido é passado ao conferidor fiscal existente; contratos e OS são preservados como referência documental, sem gerar medições ou baixar contratos automaticamente. As parcelas continuam dependendo da aprovação fiscal existente.

## Operação

- `SEFAZ_CERTIFICATE_SECRET`: segredo exclusivo no servidor, pelo menos 24 caracteres; não rotacionar sem recriptografar certificados e senhas.
- `SUPABASE_SECRET_KEY` e `CRON_SECRET`: credenciais de servidor já utilizadas no projeto.
- Migration `20261209190000_sefaz_automation_origins.sql` antes da publicação.
- `/api/cron/sefaz`: produção, autenticado por CRON_SECRET, a cada cinco minutos; até três conexões vencidas por execução.
- Uma reserva atômica impede concorrência entre botão e cron. Após 137, 656, cursor esgotado ou falha, aguarda 65 minutos. Lotes pendentes podem continuar após cinco minutos.
- Código 656 mantém o NSU local e pede revisão quando outro sistema consulta o mesmo CNPJ. Não reiniciar o cursor para tentar contornar bloqueios.
- O certificado fica em armazenamento privado e criptografado; o navegador não tem acesso às credenciais nem à escrita direta nos controles de sincronização.

## Validação

`node --test tests/finance/sefaz*.test.mjs` exercita criptografia, leitura de documentos compactados, intervalos, ordenação de sugestões, isolamento de empresa/obra/fornecedor, confirmação auditada, origem do resumo, importação atômica, replay e permissões do banco.

A conexão real depende de um A1 válido da SPE e da resposta da SEFAZ. Sem certificado cadastrado, os testes verificam o fluxo e os contratos locais, sem afirmar validação fiscal em produção.

## Ativação

A migration estrutural foi aplicada antes da publicação. Aplicar `20261209190500_sefaz_private_credentials.sql` junto com a nova versão para ativar o acesso exclusivo do servidor às credenciais e à sincronização.
