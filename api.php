<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

final class ApiException extends RuntimeException
{
    public int $status;

    public function __construct(string $message, int $status = 400)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

function defaultPlayer(string $id): array
{
    return [
        'id' => $id,
        'balance' => 1000,
        'inventory' => [],
        'equipped' => [],
        'stats' => ['kills' => 0, 'deaths' => 0, 'wins' => 0, 'matches' => 0],
        'createdAt' => gmdate('c'),
    ];
}

function nonNegativeInt(mixed $value, int $fallback = 0): int
{
    return is_numeric($value) ? max(0, (int) $value) : $fallback;
}

function normalizeInventory(mixed $inventory): array
{
    if (!is_array($inventory)) {
        return [];
    }
    $result = [];
    $seen = [];
    foreach ($inventory as $item) {
        if (!is_array($item) || !isset($item['uid'], $item['weapon'])
            || !is_string($item['uid']) || !is_string($item['weapon'])) {
            continue;
        }
        $uid = $item['uid'];
        $weapon = $item['weapon'];
        if ($uid === '' || $weapon === '' || isset($seen[$uid])) {
            continue;
        }
        $seen[$uid] = true;
        $result[] = [
            'uid' => $uid,
            'caseId' => isset($item['caseId']) ? (string) $item['caseId'] : 'unknown',
            'itemId' => isset($item['itemId']) ? (string) $item['itemId'] : 'unknown',
            'weapon' => $weapon,
            'name' => isset($item['name']) ? (string) $item['name'] : 'Неизвестный скин',
            'rarity' => isset($item['rarity']) ? (string) $item['rarity'] : 'blue',
            'colors' => isset($item['colors']) && is_array($item['colors']) ? $item['colors'] : [],
            'obtainedAt' => isset($item['obtainedAt']) ? (string) $item['obtainedAt'] : gmdate('c'),
        ];
        if (count($result) >= 500) {
            break;
        }
    }
    return $result;
}

function normalizePlayer(mixed $player, string $id): array
{
    $source = is_array($player) ? $player : [];
    $defaults = defaultPlayer($id);
    $inventory = normalizeInventory($source['inventory'] ?? []);
    $itemsByUid = [];
    foreach ($inventory as $item) {
        $itemsByUid[$item['uid']] = $item;
    }
    $equipped = [];
    $sourceEquipped = $source['equipped'] ?? [];
    if (is_array($sourceEquipped)) {
        foreach ($sourceEquipped as $weapon => $uid) {
            $uid = (string) $uid;
            if (isset($itemsByUid[$uid]) && $itemsByUid[$uid]['weapon'] === $weapon) {
                $equipped[(string) $weapon] = $uid;
            }
        }
    }
    $stats = is_array($source['stats'] ?? null) ? $source['stats'] : [];
    return [
        'id' => $id,
        'balance' => nonNegativeInt($source['balance'] ?? null, 1000),
        'inventory' => $inventory,
        'equipped' => $equipped,
        'stats' => [
            'kills' => nonNegativeInt($stats['kills'] ?? 0),
            'deaths' => nonNegativeInt($stats['deaths'] ?? 0),
            'wins' => nonNegativeInt($stats['wins'] ?? 0),
            'matches' => nonNegativeInt($stats['matches'] ?? 0),
        ],
        'createdAt' => isset($source['createdAt']) && is_string($source['createdAt'])
            ? $source['createdAt'] : $defaults['createdAt'],
    ];
}

/** Lock a separate stable file so atomic rename does not invalidate locks. */
function openDatabase(): array
{
    $directory = __DIR__ . '/data';
    if (!is_dir($directory) && !mkdir($directory, 0775, true) && !is_dir($directory)) {
        throw new RuntimeException('Could not create data directory.');
    }
    $handle = fopen($directory . '/user_db.json.lock', 'c+');
    if ($handle === false) {
        throw new RuntimeException('Could not open player database lock.');
    }
    if (!flock($handle, LOCK_EX)) {
        fclose($handle);
        throw new RuntimeException('Could not lock player database.');
    }
    $path = $directory . '/user_db.json';
    $raw = is_file($path) ? file_get_contents($path) : '';
    if ($raw === false) {
        closeDatabase($handle);
        throw new RuntimeException('Could not read player database.');
    }
    try {
        $database = $raw === '' ? ['version' => 1, 'players' => []] : json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    } catch (Throwable $error) {
        closeDatabase($handle);
        throw new RuntimeException('Player database contains invalid JSON.');
    }
    if (!is_array($database) || !isset($database['players']) || !is_array($database['players'])) {
        closeDatabase($handle);
        throw new RuntimeException('Player database has an invalid structure.');
    }
    $database['version'] = 1;
    return [$handle, $database, $path];
}

function saveDatabase($handle, array $database, string $path): void
{
    $json = json_encode($database, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    $temporary = tempnam(dirname($path), '.user_db_');
    if ($temporary === false) {
        throw new RuntimeException('Could not create temporary player database.');
    }
    try {
        $written = file_put_contents($temporary, $json, LOCK_EX);
        if ($written === false || $written !== strlen($json)) {
            throw new RuntimeException('Could not write player database.');
        }
        @chmod($temporary, 0664);
        if (!rename($temporary, $path)) {
            throw new RuntimeException('Could not replace player database.');
        }
    } finally {
        if (is_file($temporary)) {
            @unlink($temporary);
        }
    }
}

function closeDatabase($handle): void
{
    if (is_resource($handle)) {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

function loadCatalog(): array
{
    $raw = file_get_contents(__DIR__ . '/data/catalog.json');
    if ($raw === false) {
        throw new RuntimeException('Catalog is missing.');
    }
    $catalog = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($catalog) || !isset($catalog['cases']) || !is_array($catalog['cases']) || !isset($catalog['weapons']) || !is_array($catalog['weapons'])) {
        throw new RuntimeException('Catalog has an invalid structure.');
    }
    return $catalog;
}

function findCase(array $catalog, string $caseId): array
{
    foreach ($catalog['cases'] as $case) {
        if (is_array($case) && ($case['id'] ?? '') === $caseId) {
            return $case;
        }
    }
    throw new ApiException('Кейс не найден.', 404);
}

function randomCaseItem(array $case): array
{
    $items = $case['items'] ?? null;
    if (!is_array($items) || $items === []) {
        throw new RuntimeException('Case has no items.');
    }
    // Basis points keep fractional catalog chances deterministic and avoid
    // floating-point boundaries at exactly 0% or 100%.
    $roll = random_int(1, 10000);
    $cumulative = 0.0;
    $last = null;
    foreach ($items as $item) {
        if (!is_array($item) || !isset($item['id'], $item['weapon'], $item['name'], $item['rarity'], $item['chance'])) {
            continue;
        }
        $last = $item;
        $cumulative += ((float) $item['chance']) * 100;
        if ($roll <= $cumulative) {
            return $item;
        }
    }
    if ($last !== null) {
        return $last;
    }
    throw new RuntimeException('Case has no valid items.');
}

function parseBoolean(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 'true';
}

$handle = null;
$response = ['ok' => false, 'error' => 'Неизвестная ошибка.'];
$actions = ['profile', 'open_case', 'equip', 'reward'];

try {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
        header('Allow: POST');
        throw new ApiException('Используйте POST для API.', 405);
    }
    $rawInput = (string) file_get_contents('php://input');
    try {
        $input = $rawInput === '' ? [] : json_decode($rawInput, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new ApiException('Некорректный JSON в запросе.', 400);
    }
    if (!is_array($input)) {
        throw new ApiException('Тело запроса должно быть JSON-объектом.', 400);
    }
    $id = (string) ($input['id'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{8,64}$/', $id)) {
        throw new ApiException('Некорректный идентификатор профиля.');
    }
    $action = (string) ($input['action'] ?? '');
    if (!in_array($action, $actions, true)) {
        throw new ApiException('Неизвестное действие API.');
    }
    $catalog = loadCatalog();
    [$handle, $database, $databasePath] = openDatabase();
    $database['players'][$id] = normalizePlayer($database['players'][$id] ?? null, $id);

    if ($action === 'profile') {
        // Reading also initializes or normalizes a new local profile.
    } elseif ($action === 'open_case') {
        $case = findCase($catalog, (string) ($input['caseId'] ?? ''));
        $player = &$database['players'][$id];
        if ($player['balance'] < (int) $case['price']) {
            throw new ApiException('Недостаточно CS Coins для этого кейса.');
        }
        if (count($player['inventory']) >= 500) {
            throw new ApiException('Инвентарь заполнен. Экипируйте предметы или очистите локальные данные.');
        }
        $item = randomCaseItem($case);
        if (!isset($catalog['weapons'][$item['weapon']])) {
            throw new RuntimeException('Case item references unknown weapon.');
        }
        $player['balance'] -= (int) $case['price'];
        $instance = [
            'uid' => bin2hex(random_bytes(16)),
            'caseId' => $case['id'],
            'itemId' => (string) $item['id'],
            'weapon' => (string) $item['weapon'],
            'name' => (string) $item['name'],
            'rarity' => (string) $item['rarity'],
            'colors' => is_array($item['colors'] ?? null) ? $item['colors'] : [],
            'obtainedAt' => gmdate('c'),
        ];
        $player['inventory'][] = $instance;
        unset($player);
        $response = ['ok' => true, 'drop' => $instance, 'profile' => $database['players'][$id]];
    } elseif ($action === 'equip') {
        $uid = (string) ($input['uid'] ?? '');
        $player = &$database['players'][$id];
        $found = null;
        foreach ($player['inventory'] as $item) {
            if ($item['uid'] === $uid) {
                $found = $item;
                break;
            }
        }
        if ($found === null) {
            throw new ApiException('Предмет не найден в инвентаре.', 404);
        }
        if (!isset($catalog['weapons'][$found['weapon']])) {
            throw new ApiException('Для этого предмета нет оружия.');
        }
        $player['equipped'][$found['weapon']] = $uid;
        unset($player);
        $response = ['ok' => true, 'profile' => $database['players'][$id]];
    } elseif ($action === 'reward') {
        $type = (string) ($input['reward'] ?? '');
        $player = &$database['players'][$id];
        $awarded = 0;
        if ($type === 'kill' || $type === 'death') {
            $awarded = 5;
            $player['balance'] += $awarded;
            if ($type === 'kill') {
                $player['stats']['kills'] += 1;
            } else {
                $player['stats']['deaths'] += 1;
            }
        } elseif ($type === 'match_end') {
            $mode = (string) ($input['mode'] ?? 'bots');
            if (!in_array($mode, ['deathmatch', 'bots'], true)) {
                throw new ApiException('Неизвестный режим матча.');
            }
            $won = parseBoolean($input['won'] ?? false);
            $awarded = $won ? ($mode === 'deathmatch' ? 100 : 150) : 0;
            $player['balance'] += $awarded;
            $player['stats']['matches'] += 1;
            if ($won) {
                $player['stats']['wins'] += 1;
            }
        } else {
            throw new ApiException('Неизвестный тип награды.');
        }
        unset($player);
        $response = ['ok' => true, 'awarded' => $awarded, 'profile' => $database['players'][$id]];
    }

    if (!isset($response['profile'])) {
        $response = ['ok' => true, 'profile' => $database['players'][$id]];
    }
    saveDatabase($handle, $database, $databasePath);
} catch (ApiException $error) {
    http_response_code($error->status);
    $response = ['ok' => false, 'error' => $error->getMessage()];
} catch (Throwable $error) {
    error_log('Winlocker API: ' . $error->getMessage());
    http_response_code(500);
    $response = ['ok' => false, 'error' => 'Сервер не смог сохранить данные. Проверьте права на data/user_db.json.'];
} finally {
    closeDatabase($handle);
}

echo json_encode($response, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
