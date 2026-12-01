# Migração Supabase → MySQL (HostGator) — Etapa 1: banco de dados

Esta pasta só **lê** do Supabase. Nada no Supabase nem no site atual é alterado.

## Arquivos

| Arquivo | O que é |
|---|---|
| `01_schema_mysql.sql` | Estrutura das tabelas em MySQL (as 7 tabelas + contador de pedidos) |
| `02_exportar_supabase.mjs` | Script que puxa todos os dados e as fotos do Supabase |
| `02b_exportar_logins_supabase.sql` | SELECT para rodar no Supabase e trazer as senhas (criptografadas) da equipe |
| `saida/` | Gerado pelo script — **tem dados de clientes e a sessão do WhatsApp, não vai para o Git** |

## Passo a passo

1. **Pegar a chave service_role** no Supabase: Project Settings → API → `service_role` (secreta).
2. **Rodar a exportação** na pasta do projeto:
   ```powershell
   $env:SUPABASE_SERVICE_ROLE_KEY = "cole-a-chave-aqui"
   node migracao-hostgator/02_exportar_supabase.mjs
   ```
   Se já souber o endereço das fotos na HostGator, acrescente
   `--nova-url-fotos=https://seusite.com.br/uploads/gallery` para os links já saírem trocados.
3. **Exportar as senhas**: rode `02b_exportar_logins_supabase.sql` no SQL Editor do Supabase,
   copie a coluna `mysql` e salve em `saida/04_logins_mysql.sql`.
4. **Na HostGator** (cPanel):
   - Bancos de dados MySQL → criar banco + usuário com todos os privilégios.
   - phpMyAdmin → Importar, nesta ordem: `01_schema_mysql.sql`, `saida/03_dados_mysql.sql`, `saida/04_logins_mysql.sql`.
   - Gerenciador de arquivos/FTP → subir `saida/storage/gallery/` para `public_html/uploads/gallery/`.
5. Conferir `saida/relatorio.txt`: quantidade de linhas por tabela e avisos de colunas.

## O que o MySQL não faz sozinho (próximas etapas, no backend PHP)

- **Regras de acesso (RLS)**: hoje o banco decide quem lê pedidos/clientes. No MySQL isso passa para a API PHP — o site nunca fala direto com o banco.
- **Login (Supabase Auth)**: substituído por `app_users.password_hash` + `password_verify()`.
- **Pedidos ao vivo (Realtime)**: o painel e a cozinha vão precisar consultar a API a cada poucos segundos.
- **Número do pedido**: tabela `order_number_seq` (comando de uso está no comentário do schema).
- **Motor do WhatsApp**: hoje grava status e sessão direto no Supabase; vai precisar apontar para a API nova.

Enquanto a migração não termina, o site continua no Supabase/Vercel. Se rodar a exportação de novo
perto da virada, o `03_dados_mysql.sql` pode ser reimportado: ele atualiza o que já existe.
