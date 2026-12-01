-- ==============================================================================
-- EL SHADDAY — ESTRUTURA DO BANCO PARA MYSQL (HOSTGATOR)
-- ==============================================================================
-- Convertido de supabase_schema.sql + supabase_security.sql (Postgres/Supabase).
--
-- COMO USAR:
--   1. No cPanel da HostGator: "Bancos de dados MySQL" -> crie o banco e o
--      usuário e dê TODOS OS PRIVILÉGIOS do usuário no banco.
--   2. Abra o phpMyAdmin, selecione o banco e vá em "Importar".
--   3. Importe ESTE arquivo primeiro; depois o 03_dados_mysql.sql gerado pelo
--      script de exportação; por último o 04_logins_mysql.sql (se tiver gerado).
--
-- Compatível com MySQL 5.7+ e MariaDB 10.2+ (versões usadas na HostGator).
--   * JSONB  -> JSON (sem valor padrão: MySQL 5.7 não aceita padrão em JSON/TEXT;
--               o backend PHP deve gravar '[]' / '{}' quando vier vazio)
--   * TIMESTAMPTZ -> DATETIME(3) sempre em UTC
--   * BOOLEAN -> TINYINT(1)
--   * Chaves TEXT -> VARCHAR(191) (limite de índice do utf8mb4)
--
-- O que NÃO existe no MySQL e passa a ser responsabilidade do backend PHP:
--   * RLS (regras de acesso por linha) do Supabase
--   * Supabase Auth (login) -> senhas ficam em app_users.password_hash (bcrypt,
--     compatível com password_verify() do PHP)
--   * Realtime (pedidos ao vivo) -> o painel vai precisar consultar de tempos
--     em tempos (polling) ou usar outro mecanismo
--   * Storage (fotos) -> arquivos vão para uma pasta da hospedagem
-- ==============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ------------------------------------------------------------------------------
-- 1. PEDIDOS (Cozinha & Delivery)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
    id               VARCHAR(191)  NOT NULL,
    customer_name    TEXT          NOT NULL,
    customer_phone   VARCHAR(64)   NULL,
    delivery_address JSON          NULL,
    items            JSON          NOT NULL,
    subtotal         DECIMAL(10,2) NULL DEFAULT 0,
    delivery_fee     DECIMAL(10,2) NULL DEFAULT 0,
    total            DECIMAL(10,2) NOT NULL DEFAULT 0,
    payment_method   VARCHAR(64)   NULL,
    payment_status   VARCHAR(64)   NULL,
    change_for       DECIMAL(10,2) NULL,
    -- 'RECEBIDO_COZINHA', 'RECEBIDO', 'EM_PREPARO', 'PRONTO', 'EM_ENTREGA', 'CONCLUIDO', 'CANCELADO'
    status           VARCHAR(40)   NOT NULL DEFAULT 'RECEBIDO',
    notes            TEXT          NULL,
    branch_id        VARCHAR(64)   NULL DEFAULT 'ariquemes',
    branch_name      VARCHAR(191)  NULL DEFAULT 'Unidade Ariquemes',
    shift_closed_at  DATETIME(3)   NULL,
    created_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_orders_created_at (created_at),
    KEY idx_orders_status (status),
    KEY idx_orders_branch_id (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 2. ORÇAMENTOS DO BUFFET
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS buffet_quotes (
    id              VARCHAR(191)  NOT NULL,
    client_name     TEXT          NOT NULL,
    client_phone    VARCHAR(64)   NOT NULL,
    event_type      VARCHAR(191)  NOT NULL,
    guests_count    INT           NOT NULL DEFAULT 1,
    event_date      DATE          NULL,
    event_time      VARCHAR(40)   NULL,
    selected_items  JSON          NOT NULL,
    meat_selection  JSON          NULL,
    estimated_price DECIMAL(10,2) NULL DEFAULT 0,
    -- 'PENDENTE', 'EM_CONTATO', 'CONFIRMADO', 'RECUSADO'
    status          VARCHAR(40)   NOT NULL DEFAULT 'PENDENTE',
    created_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_quotes_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 3. GALERIA DE FOTOS / VÍDEOS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS buffet_gallery (
    id         VARCHAR(191) NOT NULL,
    url        TEXT         NOT NULL,
    title      TEXT         NOT NULL,
    subtitle   TEXT         NULL,
    category   VARCHAR(64)  NOT NULL DEFAULT 'churrasco',
    tag        VARCHAR(191) NULL DEFAULT 'Buffet El Shadday',
    type       VARCHAR(20)  NULL DEFAULT 'image', -- 'image' ou 'video'
    thumbnail  TEXT         NULL,
    position   INT          NULL DEFAULT 0,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_gallery_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 4. CONFIGURAÇÕES DA EMPRESA (cardápio, promoções, bairros, açaí etc.)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_settings (
    id                         VARCHAR(191) NOT NULL DEFAULT 'el_shadday_config',
    name                       VARCHAR(191) NOT NULL DEFAULT 'El Shadday Serviços de Buffet',
    short_name                 VARCHAR(191) NULL DEFAULT 'El Shadday',
    tagline                    TEXT         NULL,
    subtitle                   TEXT         NULL,
    experience_years           VARCHAR(64)  NULL DEFAULT 'Mais de 15 anos',
    phone                      VARCHAR(64)  NOT NULL DEFAULT '5569992228682',
    phone_display              VARCHAR(64)  NULL DEFAULT '(69) 99222-8682',
    address                    TEXT         NULL,
    city                       VARCHAR(191) NULL DEFAULT 'Ariquemes - RO',
    instagram                  VARCHAR(191) NULL DEFAULT '@elshadday_buffet',
    instagram_url              TEXT         NULL,
    logo_url                   TEXT         NULL,
    banner_url                 TEXT         NULL,
    pix_key                    VARCHAR(191) NULL DEFAULT '69992228682',
    pix_name                   VARCHAR(191) NULL DEFAULT 'El Shadday Delivery',
    banner_incluso             TEXT         NULL,
    delivery_active            TINYINT(1)   NULL DEFAULT 0,
    buffet_active              TINYINT(1)   NULL DEFAULT 1,
    menu_products              JSON         NULL,
    promo_settings             JSON         NULL,
    pizza_flavors              JSON         NULL,
    buffet_gallery             JSON         NULL,
    card_machine_notice        TEXT         NULL,
    card_machine_notice_active TINYINT(1)   NULL DEFAULT 1,
    card_machine_settings      JSON         NULL,
    acai_settings              JSON         NULL,
    buffet_categories          JSON         NULL,
    delivery_districts         JSON         NULL,
    delivery_categories        JSON         NULL,
    updated_at                 DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 5. FILIAIS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
    id              VARCHAR(191) NOT NULL,
    name            VARCHAR(191) NOT NULL,
    display_name    VARCHAR(191) NOT NULL,
    subtitle        TEXT         NULL,
    status          VARCHAR(40)  NOT NULL DEFAULT 'active', -- 'active', 'construction', 'closed'
    badge           VARCHAR(191) NULL,
    address         TEXT         NULL,
    phone           VARCHAR(64)  NULL,
    phone_formatted VARCHAR(64)  NULL,
    pix_key         VARCHAR(191) NULL,
    pix_type        VARCHAR(40)  NULL,
    pix_name        VARCHAR(191) NULL,
    delivery_time   VARCHAR(191) NULL,
    opening_hours   TEXT         NULL,
    description     TEXT         NULL,
    banner_image    TEXT         NULL,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 6. USUÁRIOS DA EQUIPE (substitui o Supabase Auth)
-- ------------------------------------------------------------------------------
-- password      : coluna antiga, já zerada no Supabase (fica só por compatibilidade)
-- password_hash : hash bcrypt trazido do Supabase Auth -> use password_verify() no PHP
-- auth_user_id  : id antigo no Supabase Auth (só para referência)
CREATE TABLE IF NOT EXISTS app_users (
    id            VARCHAR(191) NOT NULL,
    username      VARCHAR(64)  NOT NULL,
    name          VARCHAR(191) NOT NULL,
    role          VARCHAR(40)  NOT NULL DEFAULT 'BRANCH_ADMIN', -- 'SUPER_ADMIN', 'BRANCH_ADMIN', 'KITCHEN'
    branch_id     VARCHAR(64)  NOT NULL DEFAULT 'ariquemes',
    branch_name   VARCHAR(191) NULL DEFAULT 'Unidade Ariquemes',
    password      TEXT         NULL,
    password_hash VARCHAR(255) NULL,
    active        TINYINT(1)   NOT NULL DEFAULT 1,
    auth_user_id  CHAR(36)     NULL,
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_app_users_username (username),
    UNIQUE KEY uq_app_users_auth_user_id (auth_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 7. DADOS PRIVADOS (sessão do WhatsApp, lista de clientes, canal da ponte)
--    NUNCA expor esta tabela para o site público.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private_settings (
    id         VARCHAR(191) NOT NULL,
    data       JSON         NOT NULL,
    updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 8. NÚMERO DO PEDIDO (substitui a sequence order_number_seq do Postgres)
-- ------------------------------------------------------------------------------
-- Uso no PHP (equivale ao next_order_number()):
--   UPDATE order_number_seq SET last_value = LAST_INSERT_ID(last_value + 1) WHERE id = 1;
--   SELECT LAST_INSERT_ID();
CREATE TABLE IF NOT EXISTS order_number_seq (
    id         TINYINT UNSIGNED NOT NULL,
    last_value BIGINT UNSIGNED  NOT NULL DEFAULT 0,
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO order_number_seq (id, last_value) VALUES (1, 0);
