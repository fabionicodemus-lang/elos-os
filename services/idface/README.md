# RH · Ponto em homologação

Esta versão recebe marcações para conferência. O aplicativo permite um leitor dedicado por ambiente. O banco separa empresas, obras e gerações do aparelho. O primeiro adaptador lê iDFace em Modo Ponto. Outros fabricantes precisam de perfil, contrato de leitura e validação próprios.

## Rodar sem equipamento

Com o projeto instalado (Node 22+, Python 3.10+ com o comando python3), execute `npm run test:attendance` na raiz. O teste cria um PostgreSQL temporário com tabelas mínimas de RH, aplica a migração, simula a sessão, dá permissões e inicia um receptor em loopback. Ele passa o lote pelo conector Python e pelo mesmo verificador de assinatura da rota Next. O leitor, o TLS, a sessão Supabase e o transporte PostgREST são simulados. O teste não precisa de conta nem de chaves reais.

A bancada gera uma marcação, interrompe a rede, acrescenta outras 111, reinicia o conector e repete a coleta. O resultado esperado é 112 originais, um colaborador identificado e uma pendência. A suíte também verifica permissões, troca de obra, idempotência, transação incompleta, bloqueio por divergência e perda do registro de referência.

## Publicação do painel

Em produção, o menu RH → Ponto usa a empresa e a obra selecionadas. Toda obra não arquivada sem leitor exibe a consulta vazia para os perfis com hr.attendance.view, incluindo proprietários e administradores. A regra vale para obras futuras. Não são criados aparelhos, funcionários, permissões de operador ou registros fictícios. O acesso sem leitor não permite vincular pessoas nem consultar marcações de uma instalação real. Não provisione equipamentos na base de produção. A coleta continua restrita à homologação e depende de nova aprovação.

## Preparar uma bancada isolada

1. Use uma cópia de homologação com RH e controle de acesso instalados, dados fictícios e segredos próprios. Aplique apenas nesse banco a migração `supabase/migrations/20261215210000_hr_attendance_pilot.sql`. A migração começa sem leitores habilitados. Mantenha o schema rh_clock fora dos schemas expostos.
2. Confira com o fornecedor o modelo, firmware, licença, acesso HTTPS autenticado, retenção dos logs durante quedas, Modo Ponto sem seleção do tipo, horário Unix UTC, códigos e ordenação. Comece com um equipamento de teste sem histórico pessoal. O primeiro ciclo lê todos os registros de evento 7 disponíveis. Compare com a exportação do equipamento. Um equipamento compartilhado com controle de acesso pode misturar históricos e está fora do piloto.
3. Conceda ao perfil a permissão hr.attendance.view. Para vincular, conceda também hr.attendance.mapping.manage, hr.employees.view e hr.employees.manage. A autorização por operador e instalação é obrigatória, inclusive para administradores. No SQL abaixo, defina as variáveis psql em sessão segura com os identificadores verificados. O responsável pelo provisionamento informa seu próprio UUID como operator e precisa ter associação ativa. Confirme que a consulta devolve exatamente uma linha na obra autorizada.

```sql
begin;
with provisioned as (
  insert into rh_clock.devices(company_id,project_id,label,adapter,serial,firmware,hardware_id,created_by,enabled)
  select w.company_id,w.id,'iDFace de teste','idface-access-7',:'serial',:'firmware',:'hardware_id',m.user_id,true
  from public.projects w join public.company_memberships m on m.company_id=w.company_id
  where w.company_id=:'company' and w.id=:'project' and w.status<>'archived'
    and m.user_id=:'operator' and m.status='active'
  returning *
)
insert into rh_clock.operators(company_id,project_id,device_id,user_id,can_map,created_by)
select company_id,project_id,id,created_by,true,created_by from provisioned returning device_id;
commit;
```

4. No servidor Next de homologação, configure ATTENDANCE_PILOT=enabled, ATTENDANCE_INGEST=enabled e os UUIDs em minúsculas ATTENDANCE_COMPANY, ATTENDANCE_PROJECT e ATTENDANCE_DEVICE (device_id interno retornado acima). Gere ATTENDANCE_HMAC_HEX com 32 bytes aleatórios em hexadecimal minúsculo por instalação. Guarde em cofre. A aplicação usa a configuração Supabase existente. A rota usa a chave privilegiada somente no servidor para chamar hr_clock_receive depois da assinatura. O gateway nunca recebe chaves do Supabase. VERCEL_ENV=production bloqueia a ingestão e os vínculos. O painel de consulta permanece disponível.
5. Na obra, use um computador de operação contínua na rede protegida do coletor. Configure nesse computador ATTENDANCE_DEVICE, ATTENDANCE_HMAC_HEX, ELOS_ORIGIN e IDFACE_ORIGIN (origens HTTPS sem caminho), IDFACE_SERIAL, IDFACE_FIRMWARE, IDFACE_ID (ID numérico do hardware), IDFACE_LOGIN e IDFACE_PASSWORD. IDFACE_CA_FILE e ELOS_CA_FILE aceitam raízes de confiança privadas. O certificado precisa corresponder ao host. Não desligue a validação. Execute `python3 services/idface/gateway.py` sob supervisão, com reinício automático. Permita apenas saída para as origens configuradas. Proteja a rota com limite de requisições na borda e desative logs de corpo e parâmetros de sessão.
6. Em RH → Colaboradores, escolha Vínculo de ponto e confirme a obra e o ID numérico de um usuário de teste já cadastrado no leitor. Em RH → Ponto, acompanhe o dia, pendências e último contato. Consulte também uma data anterior. A tela atualiza a cada 15 segundos enquanto estiver visível e fora do formulário de vínculo. Um vínculo novo só vale dali em diante. A inativação no RH encerra o vínculo. A remoção física da credencial no equipamento continua a cargo do operador.

## Operação, limites e reversão

- A cada ciclo, o gateway consulta o cursor no Elos e valida identidade, versão, modo e relógio. Lê até 100 registros ordenados, incluindo o último confirmado. O próximo ciclo ocorre após 5 segundos ou 1,5 segundo para página cheia. Falhas usam espera progressiva até 5 minutos. A recuperação depende da permanência dos registros no aparelho e do crescimento monotônico dos IDs. Valide a capacidade, inclusive em reinício. O conector não detecta alterações de registros anteriores à janela relida.
- A rota POST /api/integrations/idface/pilot/events aceita apenas o envelope do gateway. Assinatura HMAC-SHA256 sobre clock-v1, UUID da instalação, segundos de envio, nonce UUID e corpo exato, separados por LF. Tolerância de 90 segundos e 120 chamadas assinadas por minuto por instalação. A mesma tentativa exige novo nonce. Os registros preservam o instante de origem e de recebimento. O autor de máquina é o UUID da instalação.
- Em divergência, pare o conector e reconcilie os originais na bancada. Não limpe o cursor. Se houver substituição ou reset, desative a geração antiga, crie nova instalação e chave, trate a sobreposição de históricos e revise os vínculos antes da retomada. Para desligar tudo, pare o processo, desabilite as duas variáveis e defina enabled=false na instalação no banco. Esta última ação também bloqueia as consultas diretas por RPC de sessão. Para rotação substitua a chave nos dois lados.
- O conector lê registros e não envia cadastros, imagens ou biometria. Não classifica entradas e saídas nem altera folha, jornada oficial ou pagamentos. Antes de qualquer uso real, validar o leitor e a fonte de ponto, tratamento de exceções, retenção, privacidade e obrigações com RH e jurídico. Exigir aprovação expressa para produção.

## Referências do fabricante

[Login](https://www.controlid.com.br/docs/access-api-pt/primeiros-passos/realizar-login/) · [Informações do sistema](https://www.controlid.com.br/docs/access-api-pt/sistema/obter-informacoes-do-sistema/) · [Configurações](https://www.controlid.com.br/docs/access-api-pt/configuracoes/obter-configuracoes/) · [Modo Ponto](https://www.controlid.com.br/docs/access-api-pt/modo-ponto/funcionamento/) · [Objetos](https://www.controlid.com.br/docs/access-api-pt/objetos/lista-de-objetos/) · [Leitura](https://www.controlid.com.br/docs/access-api-pt/objetos/carregar-objetos/)
