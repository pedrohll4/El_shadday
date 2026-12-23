<?php
/**
 * API do El Shadday na HostGator (PHP + MySQL). Substitui o Supabase.
 * Todas as chamadas são POST em /api/ com JSON {"action": "..."}.
 * As regras de acesso daqui equivalem às regras (RLS) do supabase_security.sql.
 *
 * Perfis: anon (cliente do site), staff (equipe logada), engine (motor do WhatsApp).
 */
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('serialize_precision', '-1');
date_default_timezone_set('UTC');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const STORE_ID = 'el_shadday_config';
const WA_SESSION_ID = 'el_shadday_whatsapp_session';
const BRIDGE_TOPIC = 'el_shadday_whatsapp_bridge';
const SESSION_DAYS = 30;
const JSON_FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

// Tipos: s texto, n número, b sim/não, j JSON, d data, t data e hora
const TABLES = [
    'orders' => ['id' => 's', 'customer_name' => 's', 'customer_phone' => 's', 'delivery_address' => 'j', 'items' => 'j',
        'subtotal' => 'n', 'delivery_fee' => 'n', 'total' => 'n', 'payment_method' => 's', 'payment_status' => 's',
        'change_for' => 'n', 'status' => 's', 'notes' => 's', 'branch_id' => 's', 'branch_name' => 's',
        'shift_closed_at' => 't', 'created_at' => 't', 'updated_at' => 't'],
    'buffet_quotes' => ['id' => 's', 'client_name' => 's', 'client_phone' => 's', 'event_type' => 's', 'guests_count' => 'n',
        'event_date' => 'd', 'event_time' => 's', 'selected_items' => 'j', 'meat_selection' => 'j', 'estimated_price' => 'n',
        'status' => 's', 'created_at' => 't'],
    'buffet_gallery' => ['id' => 's', 'url' => 's', 'title' => 's', 'subtitle' => 's', 'category' => 's', 'tag' => 's',
        'type' => 's', 'thumbnail' => 's', 'position' => 'n', 'created_at' => 't'],
    'company_settings' => ['id' => 's', 'name' => 's', 'short_name' => 's', 'tagline' => 's', 'subtitle' => 's',
        'experience_years' => 's', 'phone' => 's', 'phone_display' => 's', 'address' => 's', 'city' => 's', 'instagram' => 's',
        'instagram_url' => 's', 'logo_url' => 's', 'banner_url' => 's', 'pix_key' => 's', 'pix_name' => 's',
        'banner_incluso' => 's', 'delivery_active' => 'b', 'buffet_active' => 'b', 'menu_products' => 'j',
        'promo_settings' => 'j', 'pizza_flavors' => 'j', 'buffet_gallery' => 'j', 'card_machine_notice' => 's',
        'card_machine_notice_active' => 'b', 'card_machine_settings' => 'j', 'acai_settings' => 'j',
        'buffet_categories' => 'j', 'delivery_districts' => 'j', 'delivery_categories' => 'j', 'updated_at' => 't'],
    'branches' => ['id' => 's', 'name' => 's', 'display_name' => 's', 'subtitle' => 's', 'status' => 's', 'badge' => 's',
        'address' => 's', 'phone' => 's', 'phone_formatted' => 's', 'pix_key' => 's', 'pix_type' => 's', 'pix_name' => 's',
        'delivery_time' => 's', 'opening_hours' => 's', 'description' => 's', 'banner_image' => 's', 'created_at' => 't',
        'updated_at' => 't'],
    'private_settings' => ['id' => 's', 'data' => 'j', 'updated_at' => 't'],
];
const LOGGED_TABLES = ['orders', 'company_settings', 'buffet_gallery', 'private_settings'];

class ApiError extends Exception
{
    public function __construct(string $message, public string $errCode = 'P0001', public int $http = 400)
    {
        parent::__construct($message);
    }
}

function denied(string $what): ApiError
{
    return new ApiError("permission denied: $what", '42501', 403);
}

function respond(array $body, int $http = 200): never
{
    http_response_code($http);
    echo json_encode($body, JSON_FLAGS | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

// ----------------------------------------------------------------------------
// Configuração e banco
// ----------------------------------------------------------------------------
function config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        // Fica FORA da pasta pública do site (uma pasta acima)
        $file = getenv('ELSHADDAY_CONFIG') ?: dirname(__DIR__, 2) . '/elshadday-config.php';
        if (!is_file($file)) throw new ApiError('API sem configuração', 'CONFIG', 503);
        $cfg = require $file;
    }
    return $cfg;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = config();
        $pdo = new PDO("mysql:host={$c['db_host']};port=" . ($c['db_port'] ?? 3306) . ";dbname={$c['db_name']};charset=utf8mb4",
            $c['db_user'], $c['db_pass'], [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
        $pdo->exec("SET time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
    }
    return $pdo;
}

function run(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute(array_values($params));
    return $st;
}

function nowUtc(): string
{
    return gmdate('Y-m-d H:i:s');
}

// ----------------------------------------------------------------------------
// Quem está chamando
// ----------------------------------------------------------------------------
final class Who
{
    public string $kind = 'anon';
    public ?array $user = null;
    public ?string $tokenHash = null;

    public function staff(): bool { return $this->kind === 'staff'; }
    public function master(): bool { return $this->staff() && $this->user['role'] === 'SUPER_ADMIN'; }
    public function engine(): bool { return $this->kind === 'engine'; }
}

function identify(): Who
{
    $who = new Who();
    $engineKey = (string)($_SERVER['HTTP_X_ENGINE_KEY'] ?? '');
    if ($engineKey !== '') {
        $expected = (string)(config()['engine_key'] ?? '');
        if (strlen($expected) < 32 || !hash_equals($expected, $engineKey)) throw new ApiError('Chave do motor inválida', '42501', 403);
        $who->kind = 'engine';
        return $who;
    }
    $token = (string)($_SERVER['HTTP_X_SESSION_TOKEN'] ?? '');
    if ($token === '') return $who;
    $hash = hash('sha256', $token);
    $row = run('SELECT u.*, s.expires_at FROM api_sessions s JOIN app_users u ON u.id = s.user_id
                WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1', [$hash, nowUtc()])->fetch();
    if (!$row) throw new ApiError('JWT expired: sessão encerrada, entre novamente', 'SESSION', 401);
    // Renova a sessão de quem continua usando (no máximo 1x por dia)
    if (strtotime($row['expires_at'] . ' UTC') < time() + (SESSION_DAYS - 1) * 86400) {
        run('UPDATE api_sessions SET expires_at = ? WHERE token_hash = ?', [gmdate('Y-m-d H:i:s', time() + SESSION_DAYS * 86400), $hash]);
    }
    $who->kind = 'staff';
    $who->user = $row;
    $who->tokenHash = $hash;
    return $who;
}

// ----------------------------------------------------------------------------
// Conversão de valores entre JSON e MySQL
// ----------------------------------------------------------------------------
function toDb(string $type, mixed $v, string $col): mixed
{
    if ($type === 'j') return $v === null ? null : json_encode($v, JSON_FLAGS);
    if ($v === null) return null;
    if (is_array($v) || is_object($v)) throw new ApiError("Valor inválido em $col", '22P02');
    switch ($type) {
        case 'b':
            return filter_var($v, FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
        case 'n':
            if (!is_numeric($v)) throw new ApiError("Número inválido em $col", '22P02');
            return is_string($v) ? $v : json_encode($v);
        case 't':
        case 'd':
            if ($v === '') return null;
            try {
                $d = new DateTime((string)$v, new DateTimeZone('UTC'));
            } catch (Exception) {
                throw new ApiError("Data inválida em $col", '22007');
            }
            $d->setTimezone(new DateTimeZone('UTC'));
            return $type === 'd' ? substr((string)$v, 0, 10) : $d->format('Y-m-d H:i:s.v');
    }
    return is_bool($v) ? ($v ? 'true' : 'false') : (string)$v;
}

function fromDb(string $table, array $row): array
{
    $out = [];
    foreach ($row as $col => $v) {
        $type = TABLES[$table][$col] ?? 's';
        if ($v === null) $out[$col] = null;
        elseif ($type === 'j') $out[$col] = json_decode((string)$v);
        elseif ($type === 'n') $out[$col] = $v + 0;
        elseif ($type === 'b') $out[$col] = (bool)(int)$v;
        elseif ($type === 't') $out[$col] = str_replace(' ', 'T', (string)$v) . '+00:00';
        else $out[$col] = $v;
    }
    return $out;
}

// ----------------------------------------------------------------------------
// Montagem de filtros (só colunas conhecidas; valores sempre por parâmetro)
// ----------------------------------------------------------------------------
function column(string $table, mixed $col): string
{
    if (!is_string($col) || !isset(TABLES[$table][$col])) {
        throw new ApiError('Coluna desconhecida: ' . (is_string($col) ? substr($col, 0, 60) : '?'), '42703');
    }
    return "`$col`";
}

function condition(string $table, array $f, array &$params): string
{
    static $ops = ['eq' => '=', 'neq' => '<>', 'gt' => '>', 'gte' => '>=', 'lt' => '<', 'lte' => '<='];
    [$col, $op, $val] = array_pad($f, 3, null);
    $sqlCol = column($table, $col);
    $type = TABLES[$table][$col];
    if ($op === 'in') {
        if (!is_array($val) || !$val) return '0 = 1';
        foreach ($val as $v) $params[] = toDb($type, $v, $col);
        return "$sqlCol IN (" . implode(',', array_fill(0, count($val), '?')) . ')';
    }
    if ($op === 'is' && $val === null) return "$sqlCol IS NULL";
    if (!isset($ops[$op])) throw new ApiError('Filtro não suportado', '42601');
    $params[] = toDb($type, $val, $col);
    return "$sqlCol {$ops[$op]} ?";
}

function where(string $table, array $filters, array &$params): string
{
    $parts = [];
    foreach ($filters as $f) {
        if (!is_array($f)) throw new ApiError('Filtro inválido', '42601');
        if (($f[0] ?? null) === 'or') {
            $or = [];
            foreach ((array)($f[1] ?? []) as $sub) $or[] = condition($table, (array)$sub, $params);
            if (!$or) throw new ApiError('Filtro inválido', '42601');
            $parts[] = '(' . implode(' OR ', $or) . ')';
        } else {
            $parts[] = condition($table, $f, $params);
        }
    }
    return $parts ? ' WHERE ' . implode(' AND ', $parts) : '';
}

function logChange(string $table, string $event, string $rowId, ?string $oldStatus = null): void
{
    if (!in_array($table, LOGGED_TABLES, true)) return;
    run('INSERT INTO realtime_log (kind, topic, event, row_id, old_status, created_at) VALUES (?,?,?,?,?,?)',
        ['table', $table, $event, $rowId, $oldStatus, nowUtc()]);
}

// ----------------------------------------------------------------------------
// Consulta e gravação nas tabelas
// ----------------------------------------------------------------------------
function actionQuery(Who $who, array $in): mixed
{
    $table = (string)($in['table'] ?? '');
    $op = (string)($in['op'] ?? 'select');
    if (!isset(TABLES[$table])) throw new ApiError("Tabela desconhecida: " . substr($table, 0, 60), '42P01', 404);
    $filters = is_array($in['filters'] ?? null) ? $in['filters'] : [];

    if ($who->engine()) {
        $special = engineQuery($table, $op, $filters, $in);
        if ($special !== null) return $special[0];
    }
    return match ($op) {
        'select' => doSelect($who, $table, $filters, $in),
        'insert', 'upsert' => doInsert($who, $table, $op, $in),
        'update' => doUpdate($who, $table, $filters, $in),
        'delete' => doDelete($who, $table, $filters),
        default => throw new ApiError('Operação inválida', '42601'),
    };
}

/** Regras do motor do WhatsApp. Retorna null quando vale a regra comum. */
function engineQuery(string $table, string $op, array $filters, array $in): ?array
{
    if ($table !== 'company_settings') return null;
    $rows = array_map(fn($r) => (array)$r, is_array($in['values'] ?? null) ? $in['values'] : []);
    $isSession = ($filters[0] ?? null) === ['id', 'eq', WA_SESSION_ID];

    // A sessão do WhatsApp fica em private_settings; o site nunca lê
    if ($op === 'select' && $isSession) {
        $data = run('SELECT data FROM private_settings WHERE id = ?', ['whatsapp_session'])->fetchColumn();
        return [$data === false ? [] : [['id' => WA_SESSION_ID, 'card_machine_settings' => json_decode($data)]]];
    }
    if ($op === 'upsert' && ($rows[0]['id'] ?? null) === WA_SESSION_ID) {
        run('INSERT INTO private_settings (id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)',
            ['whatsapp_session', json_encode($rows[0]['card_machine_settings'] ?? new stdClass(), JSON_FLAGS)]);
        return [null];
    }
    if ($op === 'delete' && $isSession) {
        run('DELETE FROM private_settings WHERE id = ?', ['whatsapp_session']);
        return [null];
    }
    // Na configuração da loja o motor só muda o status/telefone do WhatsApp
    if ($op === 'update') {
        $new = (array)($rows[0]['card_machine_settings'] ?? []);
        $pdo = db();
        $pdo->beginTransaction();
        try {
            $cur = run('SELECT card_machine_settings FROM company_settings WHERE id = ? FOR UPDATE', [STORE_ID])->fetchColumn();
            $settings = (array)json_decode((string)$cur);
            foreach (['baileys_cloud_status', 'baileys_cloud_phone'] as $k) {
                if (array_key_exists($k, $new)) $settings[$k] = $new[$k];
                else unset($settings[$k]);
            }
            run('UPDATE company_settings SET card_machine_settings = ? WHERE id = ?', [json_encode((object)$settings, JSON_FLAGS), STORE_ID]);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
        logChange('company_settings', 'UPDATE', STORE_ID);
        return [null];
    }
    return null;
}

function doSelect(Who $who, string $table, array $filters, array $in): array
{
    $cols = $in['columns'] ?? '*';
    $list = is_string($cols) && trim($cols) !== '*'
        ? array_values(array_filter(array_map('trim', explode(',', $cols)), fn($c) => $c !== ''))
        : array_keys(TABLES[$table]);
    $sqlCols = implode(', ', array_map(fn($c) => column($table, $c), $list));

    // Regras de leitura
    if ($table === 'orders' && !$who->staff()) {
        // Cliente só vê número e hora dos pedidos recentes (para numerar o próximo), nunca dados pessoais
        if (!$who->engine()) {
            // Vale também para filtro e ordenação, senão daria para descobrir um telefone por tentativa
            $used = [...$list, ...array_map(fn($f) => is_array($f) ? ($f[0] ?? '') : '', $filters),
                ...array_map(fn($o) => is_array($o) ? ($o[0] ?? '') : '', (array)($in['order'] ?? []))];
            foreach ($used as $c) if (!in_array($c, ['id', 'created_at', 'shift_closed_at'], true)) throw denied('orders');
        }
        $filters[] = ['created_at', 'gt', gmdate('Y-m-d\TH:i:s\Z', time() - 12 * 3600)];
    } elseif ($table === 'company_settings' && !$who->staff()) {
        $filters[] = ['id', 'eq', STORE_ID];
    } elseif ($table === 'buffet_quotes' && !$who->staff()) {
        throw denied('buffet_quotes');
    } elseif ($table === 'private_settings') {
        if (!$who->staff()) throw denied('private_settings');
        $filters[] = ['id', 'neq', 'whatsapp_session'];
    }

    $params = [];
    $sql = "SELECT $sqlCols FROM `$table`" . where($table, $filters, $params);
    $order = [];
    foreach ((array)($in['order'] ?? []) as $o) {
        $order[] = column($table, $o[0] ?? null) . (($o[1] ?? true) ? ' ASC' : ' DESC');
    }
    if ($order) $sql .= ' ORDER BY ' . implode(', ', $order);
    $limit = (int)($in['limit'] ?? 1000);
    $sql .= ' LIMIT ' . max(1, min(1000, $limit));
    return array_map(fn($r) => fromDb($table, $r), run($sql, $params)->fetchAll());
}

function assertCanWrite(Who $who, string $table): void
{
    $ok = $table === 'branches' ? $who->master() : $who->staff();
    if (!$ok) throw denied($table);
}

function doInsert(Who $who, string $table, string $op, array $in): mixed
{
    $rows = $in['values'] ?? null;
    if (!is_array($rows) || !$rows || count($rows) > 500) throw new ApiError('Nada para gravar', '22023');
    $customer = !$who->staff() && $op === 'insert' && in_array($table, ['orders', 'buffet_quotes'], true);
    if ($customer) {
        if (count($rows) !== 1) throw denied($table);
    } else {
        assertCanWrite($who, $table);
    }

    $written = [];
    $pdo = db();
    $pdo->beginTransaction();
    try {
        foreach ($rows as $row) {
            $row = (array)$row;
            if (empty($row['id']) || !is_scalar($row['id']) || strlen((string)$row['id']) > 150) throw new ApiError('ID obrigatório', '23502');
            if ($customer) {
                if ($table === 'orders') {
                    if (($row['status'] ?? '') !== 'RECEBIDO_COZINHA' || !empty($row['shift_closed_at'])) throw denied('orders');
                    unset($row['created_at'], $row['updated_at'], $row['shift_closed_at'], $row['payment_status']);
                } elseif (($row['status'] ?? 'PENDENTE') !== 'PENDENTE') {
                    throw denied('buffet_quotes');
                }
            }
            if ($table === 'private_settings' && $row['id'] === 'whatsapp_session') throw denied('private_settings');
            // Colunas obrigatórias que o Postgres preenchia sozinho
            if ($op === 'insert') {
                if ($table === 'orders') $row += ['items' => []];
                if ($table === 'buffet_quotes') $row += ['selected_items' => new stdClass()];
            }

            $cols = $params = [];
            foreach ($row as $c => $v) {
                $cols[] = column($table, $c);
                $params[] = toDb(TABLES[$table][$c], $v, $c);
            }
            $sql = "INSERT INTO `$table` (" . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')';
            $event = 'INSERT';
            if ($op === 'upsert') {
                $set = array_map(fn($c) => "$c = VALUES($c)", array_filter($cols, fn($c) => $c !== '`id`')) ?: ['`id` = `id`'];
                $sql .= ' ON DUPLICATE KEY UPDATE ' . implode(', ', $set);
                if (run("SELECT 1 FROM `$table` WHERE id = ?", [$row['id']])->fetchColumn()) $event = 'UPDATE';
            }
            try {
                run($sql, $params);
            } catch (PDOException $e) {
                // O mesmo pedido reenviado (a resposta se perdeu no caminho) conta como gravado
                if ($table === 'orders' && $op === 'insert' && ($e->errorInfo[1] ?? 0) == 1062 && isSameOrder($row)) continue;
                throw $e;
            }
            $written[] = [$event, (string)$row['id']];
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    foreach ($written as [$event, $id]) logChange($table, $event, $id);
    return null;
}

function isSameOrder(array $row): bool
{
    $saved = run('SELECT customer_name, customer_phone, total FROM orders WHERE id = ?', [$row['id']])->fetch();
    return $saved
        && (string)$saved['customer_name'] === (string)($row['customer_name'] ?? '')
        && (string)$saved['customer_phone'] === (string)($row['customer_phone'] ?? '')
        && abs((float)$saved['total'] - (float)($row['total'] ?? 0)) < 0.01;
}

function doUpdate(Who $who, string $table, array $filters, array $in): mixed
{
    assertCanWrite($who, $table);
    $values = (array)(((array)($in['values'] ?? []))[0] ?? []);
    if (!$filters || !$values) throw new ApiError('Atualização sem filtro ou sem dados', '21000');
    if ($table === 'private_settings') $filters[] = ['id', 'neq', 'whatsapp_session'];
    $set = $setParams = [];
    foreach ($values as $c => $v) {
        if ($c === 'id') continue;
        $set[] = column($table, $c) . ' = ?';
        $setParams[] = toDb(TABLES[$table][$c], $v, $c);
    }
    if (!$set) return null;
    $affected = changeRows($table, $filters, function (string $where, array $params) use ($table, $set, $setParams) {
        run("UPDATE `$table` SET " . implode(', ', $set) . $where, [...$setParams, ...$params]);
    });
    foreach ($affected as $r) logChange($table, 'UPDATE', (string)$r['id'], $r['status'] ?? null);
    return null;
}

function doDelete(Who $who, string $table, array $filters): mixed
{
    assertCanWrite($who, $table);
    if (!$filters) throw new ApiError('Exclusão sem filtro', '21000');
    if ($table === 'private_settings') $filters[] = ['id', 'neq', 'whatsapp_session'];
    $affected = changeRows($table, $filters, function (string $where, array $params) use ($table) {
        run("DELETE FROM `$table`$where", $params);
    });
    foreach ($affected as $r) logChange($table, 'DELETE', (string)$r['id'], $r['status'] ?? null);
    return null;
}

/** Trava as linhas do filtro, aplica a mudança e devolve id/status de antes. */
function changeRows(string $table, array $filters, callable $change): array
{
    $params = [];
    $where = where($table, $filters, $params);
    $cols = $table === 'orders' ? 'id, status' : 'id';
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $rows = run("SELECT $cols FROM `$table`$where FOR UPDATE", $params)->fetchAll();
        if ($rows) $change($where, $params);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return $rows;
}

// ----------------------------------------------------------------------------
// Ao vivo: o navegador e o motor perguntam "o que mudou desde X?"
// ----------------------------------------------------------------------------
function actionPoll(Who $who, array $in): array
{
    $max = (int)run('SELECT COALESCE(MAX(id), 0) FROM realtime_log')->fetchColumn();
    if (random_int(1, 200) === 1) {
        run('DELETE FROM realtime_log WHERE created_at < ? AND id < ?', [gmdate('Y-m-d H:i:s', time() - 86400), $max]);
        run('DELETE FROM login_attempts WHERE created_at < ?', [gmdate('Y-m-d H:i:s', time() - 86400)]);
        run('DELETE FROM api_sessions WHERE expires_at < ?', [nowUtc()]);
    }
    // "recent" = o que o aparelho já pode ignorar. Sem isso, ao ligar ele trataria novidades antigas como novas.
    if (!isset($in['after'])) {
        $recent = run('SELECT id FROM realtime_log WHERE id > ? AND id <= ?', [$max - 25, $max])->fetchAll(PDO::FETCH_COLUMN);
        return ['cursor' => $max, 'recent' => array_map('intval', $recent), 'events' => []];
    }
    $after = max(0, (int)$in['after']);

    $private = $who->staff() || $who->engine();
    $allowed = $private ? LOGGED_TABLES : ['company_settings', 'buffet_gallery'];
    if ($who->engine()) $allowed = ['orders'];
    $tables = array_values(array_intersect($allowed, (array)($in['tables'] ?? [])));
    $topics = $private && in_array(BRIDGE_TOPIC, (array)($in['topics'] ?? []), true) ? [BRIDGE_TOPIC] : [];

    // Olha um pouco para trás: duas gravações ao mesmo tempo podem terminar fora de ordem
    $rows = run('SELECT * FROM realtime_log WHERE id > ? ORDER BY id LIMIT 300', [max(0, $after - 20)])->fetchAll();
    $cursor = $rows ? max($after, (int)end($rows)['id']) : max($after, $max);
    $recent = array_map(fn($r) => (int)$r['id'], $rows);
    $seen = array_map('intval', (array)($in['seen'] ?? []));
    $rows = array_values(array_filter($rows, function ($r) use ($tables, $topics, $seen, $in) {
        if (in_array((int)$r['id'], $seen, true)) return false;
        if ($r['kind'] === 'broadcast') return in_array($r['topic'], $topics, true) && $r['sender'] !== ($in['client'] ?? '');
        return in_array($r['topic'], $tables, true)
            && !($r['topic'] === 'company_settings' && $r['row_id'] !== STORE_ID)
            && !($r['topic'] === 'private_settings' && $r['row_id'] === 'whatsapp_session');
    }));

    // Busca a versão atual de cada linha alterada
    $ids = [];
    foreach ($rows as $r) if ($r['kind'] === 'table' && $r['event'] !== 'DELETE') $ids[$r['topic']][$r['row_id']] = true;
    $current = [];
    foreach ($ids as $table => $set) {
        $list = array_map('strval', array_keys($set));
        $marks = implode(',', array_fill(0, count($list), '?'));
        foreach (run("SELECT * FROM `$table` WHERE id IN ($marks)", $list)->fetchAll() as $row) {
            $current[$table][(string)$row['id']] = fromDb($table, $row);
        }
    }

    $events = $lastSettings = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        if ($r['kind'] === 'broadcast') {
            $events[$id] = ['id' => $id, 'kind' => 'broadcast', 'topic' => $r['topic'], 'event' => $r['event'], 'payload' => json_decode((string)$r['payload'])];
            continue;
        }
        $new = $current[$r['topic']][$r['row_id']] ?? null;
        if ($r['event'] !== 'DELETE' && $new === null) continue; // já foi apagado; o DELETE vem logo depois
        // A linha da configuração é grande: manda só a última mudança
        if ($r['topic'] === 'company_settings') {
            if ($lastSettings) unset($events[$lastSettings[0]]);
            $lastSettings = [$id];
        }
        $old = ['id' => $r['row_id']];
        if ($r['old_status'] !== null) $old['status'] = $r['old_status'];
        $events[$id] = ['id' => $id, 'kind' => 'table', 'table' => $r['topic'], 'event' => $r['event'], 'new' => $new, 'old' => $old];
    }
    return ['cursor' => $cursor, 'recent' => $recent, 'events' => array_values($events)];
}

function actionBroadcast(Who $who, array $in): string
{
    if (!$who->staff() && !$who->engine()) throw denied('canal');
    $event = (string)($in['event'] ?? '');
    if (($in['topic'] ?? '') !== BRIDGE_TOPIC || !preg_match('/^[A-Z_]{2,40}$/', $event)) throw new ApiError('Canal inválido');
    $payload = json_encode($in['payload'] ?? new stdClass(), JSON_FLAGS);
    if (strlen($payload) > 500000) throw new ApiError('Mensagem grande demais');
    run('INSERT INTO realtime_log (kind, topic, event, sender, payload, created_at) VALUES (?,?,?,?,?,?)',
        ['broadcast', BRIDGE_TOPIC, $event, substr((string)($in['client'] ?? ''), 0, 64), $payload, nowUtc()]);
    return 'ok';
}

// ----------------------------------------------------------------------------
// Login da equipe
// ----------------------------------------------------------------------------
function actionLogin(array $in): array
{
    $username = strtolower(trim((string)($in['username'] ?? '')));
    $password = trim((string)($in['password'] ?? ''));
    $username = substr($username, 0, 64);
    $ip = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 64);
    $since = gmdate('Y-m-d H:i:s', time() - 600);
    $byIp = (int)run('SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND created_at > ?', [$ip, $since])->fetchColumn();
    if ($byIp >= 10) throw new ApiError('Muitas tentativas. Aguarde 10 minutos.', 'RATE', 429);

    $user = run('SELECT * FROM app_users WHERE username = ? AND active = 1', [$username])->fetch();
    // Confere um hash falso quando o usuário não existe, para o tempo de resposta não revelar isso
    $hash = $user && $user['password_hash'] ? $user['password_hash'] : '$2y$10$i/mU04zaSbA58GFTaRQ2E.KrzIRoQLIDV00UFFwZLAUJQiXY.JyPq';
    if (!password_verify($password, $hash) || !$user) {
        run('INSERT INTO login_attempts (ip, username, created_at) VALUES (?,?,?)', [$ip, $username, nowUtc()]);
        throw new ApiError('Invalid login credentials', 'LOGIN', 400);
    }
    // Reforça hashes antigos (o Supabase usava custo 6)
    if (password_needs_rehash($hash, PASSWORD_BCRYPT)) {
        run('UPDATE app_users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_BCRYPT), $user['id']]);
    }
    $token = bin2hex(random_bytes(32));
    $expires = time() + SESSION_DAYS * 86400;
    run('INSERT INTO api_sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)',
        [hash('sha256', $token), $user['id'], nowUtc(), gmdate('Y-m-d H:i:s', $expires)]);
    return ['access_token' => $token, 'user' => ['id' => $user['id'], 'username' => $user['username']]];
}

function userJson(array $u): array
{
    return ['id' => $u['id'], 'username' => $u['username'], 'name' => $u['name'], 'role' => $u['role'],
        'branchId' => $u['branch_id'], 'branchName' => $u['branch_name'], 'active' => (bool)(int)$u['active'],
        'createdAt' => str_replace(' ', 'T', $u['created_at']) . '+00:00',
        'updatedAt' => str_replace(' ', 'T', $u['updated_at']) . '+00:00'];
}

function cleanUsername(mixed $v): string
{
    $v = strtolower(trim((string)$v));
    if (!preg_match('/^[a-z0-9._-]{2,40}$/D', $v)) {
        throw new ApiError('Usuário inválido: use de 2 a 40 letras minúsculas, números, ponto, hífen ou _ (sem espaços/acentos).');
    }
    return $v;
}

function newPasswordHash(mixed $v): string
{
    $v = trim((string)$v);
    if (mb_strlen($v) < 6) throw new ApiError('A senha deve ter pelo menos 6 caracteres.');
    return password_hash($v, PASSWORD_BCRYPT);
}

function findUser(string $id): array
{
    $u = run('SELECT * FROM app_users WHERE id = ?', [$id])->fetch();
    if (!$u) throw new ApiError('Usuário não encontrado.');
    return $u;
}

function otherMasters(string $exceptId): int
{
    return (int)run("SELECT COUNT(*) FROM app_users WHERE role = 'SUPER_ADMIN' AND active = 1 AND id <> ?", [$exceptId])->fetchColumn();
}

function actionRpc(Who $who, array $in): mixed
{
    $a = (array)($in['args'] ?? []);
    $roles = ['SUPER_ADMIN', 'BRANCH_ADMIN', 'KITCHEN'];
    switch ($in['name'] ?? '') {
        case 'my_profile':
            return $who->staff() ? userJson($who->user) : null;

        case 'next_order_number':
            do {
                run('UPDATE order_number_seq SET `last_value` = LAST_INSERT_ID(`last_value` + 1) WHERE id = 1');
                $n = (int)db()->lastInsertId();
                $taken = run('SELECT 1 FROM orders WHERE id IN (?, ?)', [(string)$n, str_pad((string)$n, 2, '0', STR_PAD_LEFT)])->fetchColumn();
            } while ($taken);
            return $n;

        case 'list_app_users':
            if (!$who->staff()) throw denied('usuários');
            $rows = $who->master() ? run('SELECT * FROM app_users ORDER BY created_at')->fetchAll() : [$who->user];
            return array_map('userJson', $rows);

        case 'admin_create_user':
            if (!$who->master()) throw new ApiError('Apenas o Admin Master pode criar usuários.', '42501', 403);
            $role = ($a['p_role'] ?? '') ?: 'BRANCH_ADMIN';
            if (!in_array($role, $roles, true)) throw new ApiError('Perfil inválido.');
            $username = cleanUsername($a['p_username'] ?? '');
            $hash = newPasswordHash($a['p_password'] ?? '');
            if (run('SELECT 1 FROM app_users WHERE username = ?', [$username])->fetchColumn()) {
                throw new ApiError("O usuário \"$username\" já existe no sistema.");
            }
            $id = 'user_' . bin2hex(random_bytes(16));
            $master = $role === 'SUPER_ADMIN';
            run('INSERT INTO app_users (id, username, name, role, branch_id, branch_name, password_hash, active) VALUES (?,?,?,?,?,?,?,1)', [
                $id, $username, trim((string)($a['p_name'] ?? '')) ?: $username, $role,
                $master ? 'all' : (($a['p_branch_id'] ?? '') ?: 'ariquemes'),
                $master ? 'Todas as Filiais (Global)' : (($a['p_branch_name'] ?? '') ?: 'Unidade Ariquemes'), $hash]);
            return userJson(findUser($id));

        case 'admin_update_user':
            if (!$who->staff()) throw denied('usuários');
            $u = findUser((string)($a['p_id'] ?? ''));
            $up = (array)($a['p_updates'] ?? []);
            $self = $u['id'] === $who->user['id'];
            if (!$who->master() && (!$self || array_diff(array_keys($up), ['password']))) {
                throw new ApiError('Apenas o Admin Master pode alterar usuários.', '42501', 403);
            }
            $lastMaster = $u['role'] === 'SUPER_ADMIN' && otherMasters($u['id']) === 0;
            $endSessions = false;
            if (isset($up['username'])) {
                $u['username'] = cleanUsername($up['username']);
                if (run('SELECT 1 FROM app_users WHERE username = ? AND id <> ?', [$u['username'], $u['id']])->fetchColumn()) {
                    throw new ApiError("A tag/usuário \"{$u['username']}\" já está em uso por outra conta.");
                }
            }
            if (trim((string)($up['password'] ?? '')) !== '') {
                $u['password_hash'] = newPasswordHash($up['password']);
                $endSessions = true;
            }
            if (trim((string)($up['name'] ?? '')) !== '') $u['name'] = trim((string)$up['name']);
            if (isset($up['role'])) {
                if (!in_array($up['role'], $roles, true)) throw new ApiError('Perfil inválido.');
                if ($lastMaster && $up['role'] !== 'SUPER_ADMIN') throw new ApiError('Não é possível rebaixar o único Admin Master do sistema.');
                $u['role'] = $up['role'];
            }
            if (isset($up['branchId'])) $u['branch_id'] = (string)$up['branchId'];
            if (isset($up['branchName'])) $u['branch_name'] = (string)$up['branchName'];
            if ($u['role'] === 'SUPER_ADMIN') [$u['branch_id'], $u['branch_name']] = ['all', 'Todas as Filiais (Global)'];
            if (isset($up['active'])) {
                $active = filter_var($up['active'], FILTER_VALIDATE_BOOLEAN);
                if ($lastMaster && !$active) throw new ApiError('Não é possível desativar o único Admin Master do sistema.');
                $u['active'] = $active ? 1 : 0;
                if (!$active) $endSessions = true;
            }
            run('UPDATE app_users SET username=?, name=?, role=?, branch_id=?, branch_name=?, active=?, password_hash=? WHERE id=?',
                [$u['username'], $u['name'], $u['role'], $u['branch_id'], $u['branch_name'], $u['active'], $u['password_hash'], $u['id']]);
            // Senha trocada ou conta desativada: derruba os outros aparelhos
            if ($endSessions) run('DELETE FROM api_sessions WHERE user_id = ? AND token_hash <> ?', [$u['id'], $who->tokenHash]);
            return userJson(findUser($u['id']));

        case 'admin_delete_user':
            if (!$who->master()) throw new ApiError('Apenas o Admin Master pode excluir usuários.', '42501', 403);
            $u = findUser((string)($a['p_id'] ?? ''));
            if ($u['role'] === 'SUPER_ADMIN' && otherMasters($u['id']) === 0) throw new ApiError('Não é possível excluir o único Admin Master do sistema.');
            run('DELETE FROM api_sessions WHERE user_id = ?', [$u['id']]);
            run('DELETE FROM app_users WHERE id = ?', [$u['id']]);
            return true;
    }
    throw new ApiError('Could not find the function', 'PGRST202', 404);
}

// ----------------------------------------------------------------------------
// Fotos e vídeos
// ----------------------------------------------------------------------------
function actionUpload(Who $who): array
{
    if (!$who->staff()) throw new ApiError('Unauthorized: entre no painel para enviar fotos', '42501', 403);
    $path = (string)($_POST['path'] ?? '');
    $file = $_FILES['file'] ?? null;
    $types = ['jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'gif' => 'image/gif',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime'];
    if (!preg_match('#^(?:[a-zA-Z0-9_-]+/){0,3}[a-zA-Z0-9_-]+\.([a-z0-9]{2,5})$#D', $path, $m) || !isset($types[$m[1]])) {
        throw new ApiError('Tipo de arquivo não permitido. Use JPG, PNG, WEBP, GIF, MP4, WEBM ou MOV.');
    }
    if (!$file || $file['error'] !== UPLOAD_ERR_OK) {
        $big = $file && in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);
        throw new ApiError($big ? 'Arquivo grande demais para o servidor.' : 'O arquivo não chegou ao servidor.');
    }
    $real = (string)(new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
    if (strtok($real, '/') !== strtok($types[$m[1]], '/') || $real === 'image/svg+xml') throw new ApiError('O conteúdo do arquivo não é uma foto ou vídeo válido.');
    $dest = (config()['uploads_dir'] ?? dirname(__DIR__) . '/uploads/gallery') . '/' . $path;
    if (!is_dir(dirname($dest)) && !mkdir(dirname($dest), 0755, true)) throw new ApiError('Sem espaço para gravar a foto', 'IO', 500);
    if (!move_uploaded_file($file['tmp_name'], $dest)) throw new ApiError('Não foi possível gravar a foto', 'IO', 500);
    chmod($dest, 0644);
    return ['path' => $path];
}

// ----------------------------------------------------------------------------
try {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        run('SELECT 1 FROM realtime_log LIMIT 1');
        respond(['ok' => true]);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') throw new ApiError('Método não permitido', 'METHOD', 405);

    if (str_starts_with((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data')) {
        respond(['data' => actionUpload(identify())]);
    }
    $body = json_decode((string)file_get_contents('php://input'));
    if (!$body instanceof stdClass) throw new ApiError('JSON inválido', 'JSON');
    $in = (array)$body;

    if (($in['action'] ?? '') === 'login') respond(['data' => actionLogin($in)]);
    $who = identify();
    $data = match ($in['action'] ?? '') {
        'query' => actionQuery($who, $in),
        'rpc' => actionRpc($who, $in),
        'poll' => actionPoll($who, $in),
        'broadcast' => actionBroadcast($who, $in),
        'logout' => $who->tokenHash ? run('DELETE FROM api_sessions WHERE token_hash = ?', [$who->tokenHash])->rowCount() : 0,
        default => throw new ApiError('Ação desconhecida', 'ACTION'),
    };
    respond(['data' => $data]);
} catch (ApiError $e) {
    respond(['error' => ['message' => $e->getMessage(), 'code' => $e->errCode]], $e->http);
} catch (PDOException $e) {
    if (($e->errorInfo[1] ?? 0) == 1062) {
        respond(['error' => ['message' => 'duplicate key value', 'code' => '23505']], 409);
    }
    error_log('[elshadday-api] ' . $e->getMessage());
    respond(['error' => ['message' => 'Erro no banco de dados', 'code' => 'DB']], 500);
} catch (Throwable $e) {
    error_log('[elshadday-api] ' . $e->getMessage() . ' em ' . $e->getFile() . ':' . $e->getLine());
    respond(['error' => ['message' => 'Erro interno do servidor', 'code' => 'INTERNAL']], 500);
}
