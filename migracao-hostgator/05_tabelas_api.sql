-- ==============================================================================
-- EL SHADDAY — TABELAS DE APOIO DA API PHP (sessões, ao vivo, tentativas de login)
-- Importe depois do 01_schema_mysql.sql. Pode rodar de novo sem problemas.
-- ==============================================================================
SET NAMES utf8mb4;

-- Logins ativos da equipe (guarda só o hash do token, nunca o token)
CREATE TABLE IF NOT EXISTS api_sessions (
    token_hash CHAR(64)     NOT NULL,
    user_id    VARCHAR(191) NOT NULL,
    created_at DATETIME     NOT NULL,
    expires_at DATETIME     NOT NULL,
    PRIMARY KEY (token_hash),
    KEY idx_sessions_user (user_id),
    KEY idx_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Fila de novidades (substitui o Supabase Realtime). A API apaga o que tem mais de 1 dia.
CREATE TABLE IF NOT EXISTS realtime_log (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind       VARCHAR(10)  NOT NULL,          -- 'table' ou 'broadcast'
    topic      VARCHAR(100) NOT NULL,          -- nome da tabela ou do canal
    event      VARCHAR(40)  NOT NULL,          -- INSERT/UPDATE/DELETE ou evento do canal
    row_id     VARCHAR(191) NULL,
    old_status VARCHAR(40)  NULL,
    sender     VARCHAR(64)  NULL,
    payload    MEDIUMTEXT   NULL,
    created_at DATETIME     NOT NULL,
    PRIMARY KEY (id),
    KEY idx_realtime_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Trava contra tentativa e erro de senha
CREATE TABLE IF NOT EXISTS login_attempts (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    ip         VARCHAR(64)  NOT NULL,
    username   VARCHAR(64)  NOT NULL,
    created_at DATETIME     NOT NULL,
    PRIMARY KEY (id),
    KEY idx_attempts_ip (ip, created_at),
    KEY idx_attempts_user (username, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
