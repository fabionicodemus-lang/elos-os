# Adoção explícita do cálculo do Elos

`/configuracoes/importacoes/arredondamento-eobra` apresenta lotes de até 25 parcelas cuja única divergência é de até um centavo no corte ou na observação posterior. A regra, base, série, estado aberto sem pagamento e identidade promovida precisam passar pela validação original.

A conferência exata continua sendo o comportamento padrão. A RPC `adopt_eobra_rounding_review` exige permissões de administração, índices e recebíveis, o hash da prévia exibida e um motivo. Registra a decisão em `eobra_correction_rounding_decisions`, ativa a política e aplica o cálculo atual na mesma transação. Qualquer falha desfaz o lote inteiro. Repetição com a mesma prova e motivo reconhece a decisão existente.

O registro contém empresa, obra, parcela, evidência anterior integral, diferenças por referência, motivo e autoria. Usuários autenticados podem ler o histórico autorizado, mas não inseri-lo, alterá-lo ou removê-lo diretamente. A política conserva a decisão e os eventos normais de atualização. Valores da origem não são reescritos. Não há criação de movimento bancário, emissão ou alteração de boleto.

Uma diferença maior, regra incompleta, série divergente, pagamento parcial, identidade de outra empresa, alteração da prévia ou erro adicional continua bloqueando. Instalar a migração não adota nenhuma diferença automaticamente.
