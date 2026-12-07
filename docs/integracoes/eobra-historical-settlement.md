# Reconciliação de quitação histórica do eObra

Quando uma parcela importada aberta já foi paga na origem e seu movimento bancário também foi importado, registrar uma baixa comum duplicaria o caixa. O fluxo `/configuracoes/importacoes/baixas-eobra` revê a evidência promovida, compara os movimentos existentes e substitui os componentes da parcela pelo histórico quitado. Não insere nem altera movimentos, cobranças ou mensagens.

A migration não reconcilia parcelas na instalação. A confirmação exige administração da empresa, gestão de recebíveis e índices, sessão autenticada, prévia com hash e conferência explícita. Evidência, parcela, ledger, obra, host e conta são validados novamente sob locks. A evidência deve ser promovida pelo importador como `raw_archive`, tipo `settlement_reconciliation_evidence_v1`, com os campos normalizados:

- `receivable_source_id`, `source_record_hash`: identidade e hash do recebível canônico.
- `status: "paid"`, `balance_amount: "0.00"`, `original_amount`, `current_amount`, `paid_amount`.
- `correction_amount`, `interest_amount`, `penalty_amount`, `other_accrual_amount`, `discount_amount`: componentes explícitos da origem, strings decimais com duas casas.
- `due_date`, `paid_at`: datas ISO; vencimento e principal iguais ao cadastro.
- `bank_source_ids`: IDs originais de todos os movimentos da quitação, sem o prefixo do host.

A soma dos movimentos deve igualar a quitação; parcelas parciais, movimentos anulados, outras contas/obras, pagamentos adicionais não contemplados, evidência não promovida e qualquer boleto ou preparação bancária existente bloqueiam a operação. O vínculo histórico mantém a conta da origem e não autoriza sua utilização em cobrança futura de outra SPE.

`eobra_receivable_reconciliations` conserva antes/depois, movimentos, origem e operador, com RLS e sem escrita direta por usuários autenticados. O guard admite a alteração financeira exata apenas durante a transação auditada, preservando todas as validações de identidade/base e o bloqueio de alterações diretas. Não usa claims simuladas, flags de sessão ou intenções de cálculo fictícias. O gatilho existente suspende a política após a quitação. A base e a última referência de correção ficam conservadas como metadados anteriores; o evento de reconciliação registra os valores históricos efetivos.

Repetir a confirmação com o mesmo hash retorna a mesma auditoria, sem repetir a escrita. Se a parcela mudou depois da reconciliação, a repetição falha e exige revisão. Os testes executam o guard real e a regressão do motor de correção.
