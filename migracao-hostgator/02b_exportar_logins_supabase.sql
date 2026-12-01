-- ==============================================================================
-- EL SHADDAY — EXPORTA AS SENHAS DA EQUIPE (Supabase Auth -> MySQL)
-- ==============================================================================
-- As senhas da equipe ficam no Supabase Auth (tabela auth.users), que a API
-- normal não mostra. Este SELECT só LÊ e monta os comandos para o MySQL.
--
-- COMO USAR:
--   1. Supabase -> SQL Editor -> cole este arquivo -> Run.
--   2. Copie a coluna "mysql" de todas as linhas.
--   3. Cole num arquivo novo chamado 04_logins_mysql.sql (em saida/) e importe
--      no phpMyAdmin DEPOIS do 03_dados_mysql.sql.
--
-- As senhas continuam criptografadas (bcrypt). No PHP o login fica:
--   password_verify($senhaDigitada, $row['password_hash'])
-- Ninguém precisa trocar de senha.
-- ==============================================================================

select
  u.username,
  format(
    'UPDATE app_users SET password_hash = %L, auth_user_id = %L WHERE id = %L;',
    a.encrypted_password, a.id::text, u.id
  ) as mysql
from public.app_users u
join auth.users a on a.id = u.auth_user_id
where a.encrypted_password is not null and a.encrypted_password <> ''
order by u.created_at;
