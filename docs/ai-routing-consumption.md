# Seleção automática de modelos e medição de consumo

O Elos IA seleciona um perfil por solicitação, sem chamada extra para classificar o texto:

- Consulta clara de cadastro ou listagem: GPT-6 Luna, esforço baixo.
- Anexo/documento: GPT-6.1 Terra, esforço médio.
- Análise financeira, contratual, de engenharia ou intenção ambígua: GPT-6.2 Sol, esforço médio.
- Auditoria, revisão independente ou aprofundada e divergências: GPT-6.2 Astra, esforço alto.

Uma revisão explicitamente solicitada tem precedência sobre a leitura de anexo. O Astra é usado para a pergunta de revisão, inclusive sobre resposta anterior; não repete automaticamente ações de gravação. As regras são determinísticas e não constituem um teste de qualidade de extração.

O relatório global fica em Sistema → Construtoras e Acessos → Consumo de IA. Apenas administradores da plataforma têm acesso. A tela e a API de chat não retornam valores, tokens individuais ou cotas numéricas aos usuários; retornam apenas estados de bloqueio. A autorização usa a identidade da sessão e a empresa do workspace. O registro do uso e a consulta de cotas são realizados no servidor com a chave Supabase já existente; os clientes perdem acesso direto ao log e à antiga RPC de totais.

As chamadas são atribuídas à empresa, ao usuário, à obra ativa e ao modelo efetivamente configurado. Os valores representam estimativas com tarifas Standard, incluindo entrada em cache e saída. Dados históricos sem custo registrado são reconstruídos na consulta com as tarifas atuais; não se alteram os registros originais. O relatório reúne todas as empresas, inclusive sem uso, com total do mês e detalhamento por modelo. O fuso de competência é America/Sao_Paulo.

Os limites vigentes permanecem: a cota mensal de USD é configurada por empresa (padrão US$20), além de limites de tokens por empresa e usuário. Nenhum limite foi ampliado. Eles são controles aproximados da aplicação; não substituem a fatura ou teto do provedor.

Implantação: aplicar primeiro a migration de reporting, disponibilizar a aplicação que usa a RPC exclusiva do servidor, depois aplicar a migration privada que revoga a leitura/inscrição antigas. A chave secreta do Supabase permanece no servidor; não testar com documentos de clientes fora do ambiente autorizado.
