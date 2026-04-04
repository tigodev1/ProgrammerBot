<?php
declare(strict_types=1);

session_name('programmer_dashboard');
session_start();

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

const DEFAULT_PRIVILEGED_IP = '81.100.85.204';

function sendJson(int $statusCode, array $payload): void
{
    http_response_code($statusCode);
    echo json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    exit;
}

function readJsonFile(string $path, array $fallback = []): array
{
    if (!is_file($path)) {
        return $fallback;
    }
    $raw = file_get_contents($path);
    if ($raw === false) {
        return $fallback;
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : $fallback;
}

function parseEnvFile(string $path): array
{
    if (!is_file($path)) {
        return [];
    }
    $vars = [];
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    if (!is_array($lines)) {
        return $vars;
    }
    foreach ($lines as $line) {
        $trimmed = trim($line);
        if ($trimmed === '' || str_starts_with($trimmed, '#')) {
            continue;
        }
        $parts = explode('=', $trimmed, 2);
        if (count($parts) !== 2) {
            continue;
        }
        $key = trim($parts[0]);
        $value = trim($parts[1]);
        $vars[$key] = trim($value, " \t\n\r\0\x0B\"'");
    }
    return $vars;
}

function normalizeIp(?string $ip): string
{
    $value = trim((string) $ip);
    if ($value === '') {
        return '';
    }
    if (str_starts_with($value, '::ffff:')) {
        return substr($value, 7);
    }
    return $value;
}

function getViewerIp(): string
{
    $remoteAddr = normalizeIp((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    if ($remoteAddr !== '' && $remoteAddr !== '127.0.0.1' && $remoteAddr !== '::1') {
        return $remoteAddr;
    }
    $candidates = [
        $_SERVER['HTTP_CF_CONNECTING_IP'] ?? '',
        $_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''
    ];
    foreach ($candidates as $candidate) {
        if (!is_string($candidate) || trim($candidate) === '') {
            continue;
        }
        $parts = explode(',', $candidate);
        $first = trim($parts[0]);
        if ($first !== '') {
            return normalizeIp($first);
        }
    }
    return '';
}

function ensureCsrfToken(): string
{
    if (empty($_SESSION['programmer_dashboard_csrf']) || !is_string($_SESSION['programmer_dashboard_csrf'])) {
        $_SESSION['programmer_dashboard_csrf'] = bin2hex(random_bytes(24));
    }
    return $_SESSION['programmer_dashboard_csrf'];
}

function isSnowflake(string $value): bool
{
    return (bool) preg_match('/^\d{17,20}$/', $value);
}

function getMysqlConfig(array $env): array
{
    return [
        'host' => trim((string) ($env['MYSQL_HOST'] ?? '')),
        'port' => (int) ($env['MYSQL_PORT'] ?? 3306),
        'database' => trim((string) ($env['MYSQL_DATABASE'] ?? '')),
        'user' => trim((string) ($env['MYSQL_USER'] ?? '')),
        'password' => (string) ($env['MYSQL_PASSWORD'] ?? '')
    ];
}

function openMysqlConnection(array $mysqlConfig): ?mysqli
{
    if (!class_exists('mysqli')) {
        return null;
    }
    if ($mysqlConfig['host'] === '' || $mysqlConfig['database'] === '' || $mysqlConfig['user'] === '') {
        return null;
    }
    $conn = @new mysqli(
        $mysqlConfig['host'],
        $mysqlConfig['user'],
        $mysqlConfig['password'],
        $mysqlConfig['database'],
        $mysqlConfig['port'] > 0 ? $mysqlConfig['port'] : 3306
    );
    if ($conn->connect_errno) {
        return null;
    }
    $conn->set_charset('utf8mb4');
    return $conn;
}

function mysqlQueryAll(mysqli $conn, string $sql): array
{
    $result = $conn->query($sql);
    if (!$result) {
        return [];
    }
    $rows = [];
    while ($row = $result->fetch_assoc()) {
        if (is_array($row)) {
            $rows[] = $row;
        }
    }
    $result->free();
    return $rows;
}

function mysqlQuerySingleInt(mysqli $conn, string $sql): int
{
    $result = $conn->query($sql);
    if (!$result) {
        return 0;
    }
    $row = $result->fetch_row();
    $result->free();
    return isset($row[0]) && is_numeric($row[0]) ? (int) $row[0] : 0;
}

function mysqlExecDelete(mysqli $conn, string $sql, string $types, array $values): int
{
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        return 0;
    }
    $stmt->bind_param($types, ...$values);
    $stmt->execute();
    $affected = $stmt->affected_rows;
    $stmt->close();
    return max(0, $affected);
}

function removeDirectoryFiles(string $directory): int
{
    if (!is_dir($directory)) {
        return 0;
    }
    $removed = 0;
    $items = scandir($directory);
    if (!is_array($items)) {
        return 0;
    }
    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }
        $path = $directory . DIRECTORY_SEPARATOR . $item;
        if (is_dir($path)) {
            $removed += removeDirectoryFiles($path);
            @rmdir($path);
            continue;
        }
        if (@unlink($path)) {
            $removed++;
        }
    }
    return $removed;
}

function requirePrivilegedViewer(bool $isPrivilegedViewer): void
{
    if (!$isPrivilegedViewer) {
        sendJson(403, [
            'ok' => false,
            'error' => 'Forbidden: privileged IP required.'
        ]);
    }
}

function buildDashboardData(string $botRoot, array $env, string $viewerIp, bool $isPrivilegedViewer): array
{
    $statsPath = $botRoot . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'public-dashboard.json';
    $stats = readJsonFile($statsPath, []);
    $mysqlConfig = getMysqlConfig($env);
    $conn = openMysqlConnection($mysqlConfig);

    $analytics = [
        'guildRows' => 0,
        'threadRows' => 0,
        'prRows' => 0,
        'issueRows' => 0,
        'commitRows' => 0,
        'dataSource' => 'unavailable'
    ];

    $dataInformation = null;
    if ($conn instanceof mysqli) {
        $analytics['guildRows'] = mysqlQuerySingleInt($conn, 'SELECT COUNT(*) FROM programmer_bot_guilds');
        $analytics['threadRows'] = mysqlQuerySingleInt($conn, 'SELECT COUNT(*) FROM programmer_bot_threads');
        $analytics['prRows'] = mysqlQuerySingleInt($conn, 'SELECT COUNT(*) FROM programmer_bot_pr_updates');
        $analytics['issueRows'] = mysqlQuerySingleInt($conn, 'SELECT COUNT(*) FROM programmer_bot_issue_updates');
        $analytics['commitRows'] = mysqlQuerySingleInt($conn, 'SELECT COUNT(*) FROM programmer_bot_commit_updates');
        $analytics['dataSource'] = 'mysql';

        if ($isPrivilegedViewer) {
            $dataInformation = [
                'tableRows' => [
                    'programmer_bot_guilds' => mysqlQueryAll($conn, 'SELECT * FROM programmer_bot_guilds ORDER BY last_seen_at DESC LIMIT 500'),
                    'programmer_bot_threads' => mysqlQueryAll($conn, 'SELECT * FROM programmer_bot_threads ORDER BY updated_at DESC LIMIT 500'),
                    'programmer_bot_pr_updates' => mysqlQueryAll($conn, 'SELECT * FROM programmer_bot_pr_updates ORDER BY updated_at DESC LIMIT 500'),
                    'programmer_bot_issue_updates' => mysqlQueryAll($conn, 'SELECT * FROM programmer_bot_issue_updates ORDER BY updated_at DESC LIMIT 500'),
                    'programmer_bot_commit_updates' => mysqlQueryAll($conn, 'SELECT * FROM programmer_bot_commit_updates ORDER BY updated_at DESC LIMIT 500')
                ],
                'files' => [
                    'public_dashboard_json' => [
                        'path' => 'ProgrammerBot/data/public-dashboard.json',
                        'exists' => is_file($statsPath),
                        'sizeBytes' => is_file($statsPath) ? filesize($statsPath) : 0
                    ]
                ]
            ];
        }
        $conn->close();
    }

    $clientId = trim((string) ($env['DISCORD_CLIENT_ID'] ?? ''));
    $inviteUrl = $clientId !== ''
        ? 'https://discord.com/api/oauth2/authorize?client_id=' . rawurlencode($clientId) . '&permissions=8&scope=bot%20applications.commands'
        : null;

    $payload = [
        'ok' => true,
        'generatedAt' => round(microtime(true) * 1000),
        'viewer' => [
            'ip' => $viewerIp,
            'isPrivilegedViewer' => $isPrivilegedViewer
        ],
        'bot' => [
            'name' => 'ProgrammerBot',
            'tag' => $stats['bot']['tag'] ?? null,
            'id' => $stats['bot']['id'] ?? null
        ],
        'stats' => [
            'servers' => (int) ($stats['guilds']['total'] ?? 0),
            'commands' => (int) ($stats['commands']['total'] ?? 0),
            'uptimeMs' => (int) ($stats['runtime']['uptimeMs'] ?? 0),
            'wsPingMs' => (int) ($stats['runtime']['wsPingMs'] ?? 0),
            'lastStatsWriteAt' => (int) ($stats['generatedAt'] ?? 0)
        ],
        'analytics' => $analytics,
        'inviteUrl' => $inviteUrl,
        'repoUrl' => 'https://github.com/tigodev1/ProgrammerBot'
    ];

    if ($isPrivilegedViewer) {
        $payload['dataInformation'] = $dataInformation ?: ['tableRows' => [], 'files' => []];
        $payload['csrfToken'] = ensureCsrfToken();
    }

    return $payload;
}

function handleActionRequest(string $botRoot, array $body): array
{
    $env = parseEnvFile($botRoot . DIRECTORY_SEPARATOR . '.env');
    $conn = openMysqlConnection(getMysqlConfig($env));
    if (!$conn instanceof mysqli) {
        return ['ok' => false, 'error' => 'MySQL connection failed for write action.'];
    }

    $action = strtolower(trim((string) ($body['action'] ?? '')));
    if ($action === '') {
        $conn->close();
        return ['ok' => false, 'error' => 'Missing action.'];
    }

    $affected = 0;
    $meta = [];

    if ($action === 'delete_guild') {
        $guildId = trim((string) ($body['guildId'] ?? ''));
        if (!isSnowflake($guildId)) {
            $conn->close();
            return ['ok' => false, 'error' => 'Invalid guildId.'];
        }
        $affected = mysqlExecDelete($conn, 'DELETE FROM programmer_bot_guilds WHERE guild_id = ?', 's', [$guildId]);
        $meta = ['guildId' => $guildId];
    } elseif ($action === 'delete_thread') {
        $threadId = trim((string) ($body['threadId'] ?? ''));
        if (!isSnowflake($threadId)) {
            $conn->close();
            return ['ok' => false, 'error' => 'Invalid threadId.'];
        }
        $affected = mysqlExecDelete($conn, 'DELETE FROM programmer_bot_threads WHERE thread_id = ?', 's', [$threadId]);
        $meta = ['threadId' => $threadId];
    } elseif ($action === 'delete_pr_update') {
        $prNumber = (int) ($body['prNumber'] ?? 0);
        if ($prNumber <= 0) {
            $conn->close();
            return ['ok' => false, 'error' => 'Invalid prNumber.'];
        }
        $affected = mysqlExecDelete($conn, 'DELETE FROM programmer_bot_pr_updates WHERE pr_number = ?', 'i', [$prNumber]);
        $meta = ['prNumber' => $prNumber];
    } elseif ($action === 'delete_issue_update') {
        $issueNumber = (int) ($body['issueNumber'] ?? 0);
        if ($issueNumber <= 0) {
            $conn->close();
            return ['ok' => false, 'error' => 'Invalid issueNumber.'];
        }
        $affected = mysqlExecDelete($conn, 'DELETE FROM programmer_bot_issue_updates WHERE issue_number = ?', 'i', [$issueNumber]);
        $meta = ['issueNumber' => $issueNumber];
    } elseif ($action === 'delete_commit_update') {
        $commitSha = trim((string) ($body['commitSha'] ?? ''));
        if ($commitSha === '') {
            $conn->close();
            return ['ok' => false, 'error' => 'Invalid commitSha.'];
        }
        $affected = mysqlExecDelete($conn, 'DELETE FROM programmer_bot_commit_updates WHERE commit_sha = ?', 's', [$commitSha]);
        $meta = ['commitSha' => $commitSha];
    } elseif ($action === 'purge_generated_images') {
        $imagesRoot = $botRoot . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'generated' . DIRECTORY_SEPARATOR . 'pr-updates';
        $removed = removeDirectoryFiles($imagesRoot);
        $affected = $removed;
        $meta = ['removedFiles' => $removed, 'scope' => 'generated_images'];
    } elseif ($action === 'purge_knowledge_logs') {
        $knowledgeRoot = $botRoot . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'knowledge';
        $removed = removeDirectoryFiles($knowledgeRoot);
        $affected = $removed;
        $meta = ['removedFiles' => $removed, 'scope' => 'knowledge_logs'];
    } elseif ($action === 'clear_all_data') {
        $tables = [
            'programmer_bot_pr_updates',
            'programmer_bot_issue_updates',
            'programmer_bot_commit_updates',
            'programmer_bot_threads',
            'programmer_bot_guilds'
        ];
        $conn->begin_transaction();
        try {
            foreach ($tables as $table) {
                $conn->query('DELETE FROM ' . $table);
                $affected += max(0, (int) $conn->affected_rows);
            }
            $conn->commit();
        } catch (Throwable $error) {
            $conn->rollback();
            $conn->close();
            return ['ok' => false, 'error' => 'Failed to clear all data: ' . $error->getMessage()];
        }
        $removedImages = removeDirectoryFiles($botRoot . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'generated' . DIRECTORY_SEPARATOR . 'pr-updates');
        $removedKnowledge = removeDirectoryFiles($botRoot . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'knowledge');
        $meta = [
            'tables' => $tables,
            'removedImages' => $removedImages,
            'removedKnowledgeFiles' => $removedKnowledge
        ];
    } else {
        $conn->close();
        return ['ok' => false, 'error' => 'Unknown action.'];
    }

    $conn->close();
    return [
        'ok' => true,
        'action' => $action,
        'affected' => $affected,
        'meta' => $meta
    ];
}

$botRoot = dirname(__DIR__);
$env = parseEnvFile($botRoot . DIRECTORY_SEPARATOR . '.env');
$viewerIp = getViewerIp();
$privilegedIp = normalizeIp((string) ($env['PROGRAMMER_DASHBOARD_PRIVILEGED_IP'] ?? DEFAULT_PRIVILEGED_IP));
$isPrivilegedViewer = normalizeIp($viewerIp) === $privilegedIp;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    requirePrivilegedViewer($isPrivilegedViewer);

    $bodyRaw = file_get_contents('php://input');
    $body = json_decode((string) $bodyRaw, true);
    if (!is_array($body)) {
        sendJson(400, ['ok' => false, 'error' => 'Invalid JSON body.']);
    }

    $csrfToken = trim((string) ($body['csrfToken'] ?? ''));
    if ($csrfToken === '' || $csrfToken !== ensureCsrfToken()) {
        sendJson(403, ['ok' => false, 'error' => 'Invalid CSRF token.']);
    }

    $actionResult = handleActionRequest($botRoot, $body);
    if (!$actionResult['ok']) {
        sendJson(400, $actionResult);
    }

    $payload = buildDashboardData($botRoot, $env, $viewerIp, $isPrivilegedViewer);
    $payload['actionResult'] = $actionResult;
    sendJson(200, $payload);
}

$payload = buildDashboardData($botRoot, $env, $viewerIp, $isPrivilegedViewer);
sendJson(200, $payload);
