<?php
/**
 * The players of this site, friends by default: their name, their correspondence matches and the devices to notify. The site password is the only barrier.
 * POST ?action=list | enter | challenge | remind, JSON body, JSON response. Only reads the matches of async.php, never changes them.
 */
require __DIR__ . '/push.php';
require __DIR__ . '/storage.php';
const MAX_BODY = 20000;
const MAX_PLAYERS = 200;
const MAX_MATCHES = 50;
const MAX_DEVICES = 3;
const NAME_MAX = 32;
const REMIND_PAUSE = 60;
define('PUSH_CONTACT', getenv('MELODAN_PUSH_CONTACT') ?: 'https://example.com');

function dataFolder(string $variable, string $name): string {
    return getenv($variable) ?: dirname(__DIR__, 2) . "/data/$name";
}

function send(array $data): void {
    $text = json_encode($data, JSON_UNESCAPED_UNICODE);
    ignore_user_abort(true);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('Content-Length: ' . strlen($text));
    echo $text;
    while (ob_get_level() > 0) ob_end_flush();
    flush();
}

function refuse(string $error): never {
    send(['ok' => false, 'error' => $error]);
    exit;
}

function cleanName(mixed $raw): string {
    if (!is_string($raw) || !mb_check_encoding($raw, 'UTF-8')) refuse('bad-name');
    $name = trim(preg_replace(['/[\p{Cc}\p{Cf}]/u', '/\s+/u'], ['', ' '], $raw));
    if ($name === '' || mb_strlen($name) > NAME_MAX) refuse('bad-name');
    return $name;
}

/** "Bob" and "bob" are the same player; the prefix keeps "12" as text. */
function keyOf(string $name): string {
    return 'p:' . mb_strtolower($name);
}

/** The player list, locked until the end of the request. */
function openPlayers(): array {
    $folder = dataFolder('MELODAN_FRIENDS_DIR', 'friends');
    if (!is_dir($folder)) @mkdir($folder, 0750, true);
    $handle = @fopen("$folder/players.json", 'c+');
    if (!$handle || !flock($handle, LOCK_EX)) refuse('storage');
    $text = stream_get_contents($handle);
    $players = $text === '' ? [] : json_decode($text, true);
    if (!is_array($players)) refuse('storage');
    return [$handle, $players];
}

function savePlayers($handle, array $players): void {
    $text = json_encode($players, JSON_UNESCAPED_UNICODE);
    if ($text === false) refuse('storage');
    if (!overwrite($handle, $text)) refuse('storage');
    fclose($handle);
}

/** Read once per request: the same match serves every player who knows it. */
function readMatch(mixed $id): ?object {
    static $known = [];
    if (!is_string($id) || preg_match('/^[a-f0-9]{16}$/D', $id) !== 1) return null;
    return $known[$id] ??= json_decode((string) readShared(dataFolder('MELODAN_ASYNC_DIR', 'async') . "/$id.json"));
}

/** The seat this token opens in this match, or null. */
function seatOf(mixed $id, mixed $token): ?int {
    $seat = array_search($token, readMatch($id)?->tokens ?? [], true);
    return $seat === false ? null : $seat;
}

/** These matches first, without duplicates, and only those that still exist. */
function mergeMatches(array $fresh, array $known): array {
    $kept = [];
    foreach ([...$fresh, ...$known] as $match) {
        [$id, $token] = [$match['id'] ?? null, $match['token'] ?? null];
        if (count($kept) < MAX_MATCHES && seatOf($id, $token) !== null) $kept["$id.$token"] ??= ['id' => $id, 'token' => $token];
    }
    return array_values($kept);
}

/** Seats already played under this name, even from a browser that did not keep the key. */
function matchesNamed(string $key): array {
    $found = [];
    foreach (glob(dataFolder('MELODAN_ASYNC_DIR', 'async') . '/*.json') ?: [] as $path) {
        $match = readMatch(basename($path, '.json'));
        foreach ($match->tokens ?? [] as $seat => $token) {
            $isTaken = $seat === 0 || ($match->joined ?? false);
            if (!$isTaken || keyOf($match->roster[$seat]->name ?? '') !== $key) continue;
            $found[] = ['id' => basename($path, '.json'), 'token' => $token, 'updated' => $match->updated ?? 0];
            break;
        }
    }
    usort($found, static fn($one, $other) => $other['updated'] <=> $one['updated']);
    return $found;
}

/** The name of the other seat in the match itself, or null while nobody has taken it. */
function seatName(array $match): ?string {
    $file = readMatch($match['id']);
    $seat = array_search($match['token'], $file->tokens, true);
    return $file->joined || $seat === 1 ? $file->roster[1 - $seat]->name : null;
}

/** The player holding the other seat of this match, else the name written in the match. */
function opponentOf(array $players, string $own, array $match): ?string {
    foreach ($players as $key => $player) {
        foreach ($key === $own ? [] : $player['matches'] as $other) {
            if ($other['id'] === $match['id'] && $other['token'] !== $match['token']) return $player['name'];
        }
    }
    return seatName($match);
}

function listPlayers(array $players): array {
    $shown = array_map(static fn($player) => ['name' => $player['name'], 'ago' => $player['seen'] ? max(0, time() - $player['seen']) : null], array_values($players));
    usort($shown, static fn($one, $other) => ($one['ago'] ?? PHP_INT_MAX) <=> ($other['ago'] ?? PHP_INT_MAX));
    return $shown;
}

function addDevice(array $devices, mixed $raw): array {
    $device = is_object($raw) ? cleanDevice($raw) : null;
    if (!$device) return $devices;
    $others = array_filter($devices, static fn($other) => $other['endpoint'] !== $device->endpoint);
    return array_slice([...$others, (array) $device], -MAX_DEVICES);
}

/** "seen" at 0: has not come yet, a friend has only started a match for them. */
function newPlayer(array $players, string $name): array {
    if (count($players) >= MAX_PLAYERS) refuse('full');
    return ['name' => $name, 'seen' => 0, 'matches' => [], 'devices' => []];
}

/** Matches started under the default name ("Player1234") this browser had before choosing its own. */
function takeWaiting(array &$players, mixed $was): array {
    if (!is_string($was) || preg_match('/^Player\d{4}$/D', $was) !== 1) return [];
    $key = keyOf($was);
    if (($players[$key]['seen'] ?? 1) !== 0) return [];
    $waiting = $players[$key]['matches'];
    unset($players[$key]);
    return $waiting;
}

/** Enters under this name, created if needed; returns the friends and all their matches, wherever they were played. */
function enter(object $body): never {
    $name = cleanName($body->name ?? null);
    $key = keyOf($name);
    $sent = json_decode(json_encode(is_array($body->matches ?? null) ? $body->matches : []), true);
    [$handle, $players] = openPlayers();
    $waiting = takeWaiting($players, $body->was ?? null);
    $player = $players[$key] ?? newPlayer($players, $name);
    // awaited by a friend, who had typed the name their own way
    if (!$player['seen']) $player['name'] = $name;
    $player['seen'] = time();
    // a withdrawn invitation: this browser still knows it, it does not come back
    $sent = array_filter($sent, static fn($match) => is_array($match) && !in_array($match['id'] ?? null, $player['withdrawn'] ?? [], true));
    $player['matches'] = mergeMatches([...$waiting, ...$sent, ...$player['matches']], matchesNamed($key));
    $player['devices'] = addDevice($player['devices'], $body->device ?? null);
    // a device only notifies the player who used it last
    foreach ($players as $other => $known) {
        if ($other !== $key && isset($body->device->endpoint)) $players[$other]['devices'] = array_values(array_filter($known['devices'], static fn($device) => $device['endpoint'] !== $body->device->endpoint));
    }
    $players[$key] = $player;
    savePlayers($handle, $players);
    unset($players[$key]);
    $matches = array_map(static fn($match) => $match + ['with' => opponentOf($players, $key, $match), 'seat' => seatName($match)], $player['matches']);
    send(['ok' => true, 'name' => $player['name'], 'players' => listPlayers($players), 'matches' => $matches]);
    exit;
}

/** Gives the friend their seat in an existing match, then notifies them; a name never seen finds it on the first visit. */
function challenge(object $body): never {
    $from = keyOf(cleanName($body->name ?? null));
    $friend = cleanName($body->to ?? null);
    $to = keyOf($friend);
    $match = ['id' => $body->id ?? null, 'token' => $body->token ?? null];
    if ($from === $to || seatOf($match['id'], $match['token']) !== 1) refuse('bad-request');
    [$handle, $players] = openPlayers();
    if (!isset($players[$from])) refuse('unknown');
    $players[$to] ??= newPlayer($players, $friend);
    $known = $players[$to]['matches'];
    // seat still free, invitation changed: it leaves the previous player
    if (!readMatch($match['id'])->joined) {
        foreach ($players as $key => $player) {
            if (!in_array($match, $player['matches'], true)) continue;
            $players[$key]['matches'] = array_values(array_filter($player['matches'], static fn($other) => $other !== $match));
            $players[$key]['withdrawn'] = array_slice([...$player['withdrawn'] ?? [], $match['id']], -MAX_MATCHES);
        }
        $players[$to]['withdrawn'] = array_values(array_diff($players[$to]['withdrawn'] ?? [], [$match['id']]));
    }
    $players[$to]['matches'] = mergeMatches([$match], $known);
    savePlayers($handle, $players);
    $devices = array_map(static fn($device) => (object) $device, $players[$to]['devices']);
    send(['ok' => true, 'devices' => count($devices)]);
    if ($devices && !in_array($match, $known, true)) alert($to, $devices, "{$players[$from]['name']} invites you to a match", 'Tap to start.', $match);
    exit;
}

/** Reminds the other player of this match, on the devices of their name and those the match knows. */
function remind(object $body): never {
    $from = keyOf(cleanName($body->name ?? null));
    $seat = seatOf($body->id ?? null, $body->token ?? null);
    if ($seat === null) refuse('bad-request');
    $file = readMatch($body->id);
    $match = ['id' => $body->id, 'token' => $file->tokens[1 - $seat]];
    [$handle, $players] = openPlayers();
    if (!isset($players[$from])) refuse('unknown');
    if (time() - ($players[$from]['reminded'] ?? 0) < REMIND_PAUSE) refuse('too-soon');
    $devices = [];
    foreach ($file->push[1 - $seat] ?? [] as $device) $devices[endpointOf($device)] = $device;
    $to = '';
    foreach ($players as $key => $player) {
        if ($key === $from || !in_array($match, $player['matches'], true)) continue;
        $to = $key;
        foreach ($player['devices'] as $device) $devices[$device['endpoint']] = (object) $device;
    }
    if ($devices) $players[$from]['reminded'] = time();
    savePlayers($handle, $players);
    send(['ok' => true, 'devices' => count($devices)]);
    if ($devices) alert($to, array_values($devices), "{$players[$from]['name']} is waiting for you", 'Tap to resume your match.', $match);
    exit;
}

function alert(string $key, array $devices, string $title, string $body, array $match): void {
    try {
        $folder = dataFolder('MELODAN_PUSH_DIR', 'push');
        if (!is_dir($folder)) @mkdir($folder, 0700, true);
        $content = ['match' => $match['id'], 'title' => $title, 'body' => $body, 'link' => "./?async={$match['id']}.{$match['token']}"];
        $gone = sendToAll($devices, $content, $match['id'], pushKey("$folder/key.pem"), PUSH_CONTACT);
        if (!$gone) return;
        [$handle, $players] = openPlayers();
        if (!isset($players[$key])) return;
        $players[$key]['devices'] = array_values(array_filter($players[$key]['devices'], static fn($device) => !in_array($device['endpoint'], $gone, true)));
        savePlayers($handle, $players);
    } catch (Throwable $error) {
        error_log('friends: ' . $error->getMessage());
    }
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') refuse('bad-request');
$raw = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
if (strlen($raw) > MAX_BODY) refuse('too-big');
$body = json_decode($raw);
if (!is_object($body)) refuse('bad-request');
switch ($_GET['action'] ?? '') {
    case 'list':
        send(['ok' => true, 'players' => listPlayers(openPlayers()[1])]);
        exit;
    case 'enter':
        enter($body);
    case 'challenge':
        challenge($body);
    case 'remind':
        remind($body);
    default:
        refuse('bad-request');
}
