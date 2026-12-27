<?php
/**
 * Correspondence matches: the server keeps both players' moves and hides a round's moves until both sides have finished it.
 * POST ?action=create | join | sync | list | pushKey | subscribe | pushTest, JSON body, JSON response; GET ?action=active.
 */
require __DIR__ . '/push.php';
require __DIR__ . '/storage.php';
const MAX_BODY = 600000;
const MAX_FILE = 8000000;
const MAX_MATCHES = 500;
const KEEP_SECONDS = 90 * 24 * 3600;
const MAX_DEVICES = 3;
// the most the game shows, and the length it allows
const CHAT_LINES = 100;
const CHAT_TEXT = 120;
define('PUSH_CONTACT', getenv('MELODAN_PUSH_CONTACT') ?: 'https://example.com');
const KINDS = ['action', 'undo', 'battleEnd', 'quit', 'over'];
const JSON_STYLE = JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION;

function store(): string {
    return getenv('MELODAN_ASYNC_DIR') ?: dirname(__DIR__, 2) . '/data/async';
}

function reply(array $data): never {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_STYLE);
    exit;
}

/** Answers right away, then carries on: the player does not wait for the notification services. */
function replyThen(array $data, callable $after): never {
    $text = json_encode($data, JSON_STYLE);
    ignore_user_abort(true);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('Content-Length: ' . strlen($text));
    echo $text;
    while (ob_get_level() > 0) ob_end_flush();
    flush();
    $after();
    exit;
}

function refuse(string $error): never {
    reply(['ok' => false, 'error' => $error]);
}

function matchFile(mixed $id): string {
    if (!is_string($id) || preg_match('/^[a-f0-9]{16}$/D', $id) !== 1) refuse('unknown');
    return store() . "/$id.json";
}

/** The match file, locked until the end of the request. */
function openMatch(mixed $id): array {
    $handle = @fopen(matchFile($id), 'r+');
    if (!$handle) refuse('unknown');
    flock($handle, LOCK_EX);
    return [$handle, json_decode(stream_get_contents($handle))];
}

function saveMatch($handle, object $match): void {
    $match->updated = time();
    $text = json_encode($match, JSON_STYLE);
    if ($text === false || strlen($text) > MAX_FILE) refuse('too-big');
    if (!overwrite($handle, $text)) refuse('storage');
}

function seatOf(object $match, mixed $token): int {
    foreach ($match->tokens as $seat => $known) {
        if (is_string($token) && hash_equals($known, $token)) return $seat;
    }
    refuse('unknown');
}

/** Last round finished by a seat; -1: commander not chosen yet. */
function endedRound(array $log): int {
    $ended = -1;
    foreach ($log as $message) {
        if ($message->type !== 'action') continue;
        $kind = $message->action->kind ?? '';
        if ($kind === 'endDeployment' || ($kind === 'chooseCard' && $message->round === 0)) $ended = max($ended, $message->round);
    }
    return $ended;
}

function isOver(object $match): bool {
    foreach ($match->log as $log) {
        foreach ($log as $message) if ($message->type === 'quit' || $message->type === 'over') return true;
    }
    return false;
}

/** The opponent's moves this seat is allowed to see. */
function visibleLog(object $match, int $seat): array {
    $open = min(endedRound($match->log[0]), endedRound($match->log[1]));
    return array_values(array_filter($match->log[1 - $seat], static fn($m) => $m->type === 'quit' || $m->round <= $open));
}

function summary(object $match, int $seat): array {
    $mine = endedRound($match->log[$seat]);
    $theirs = endedRound($match->log[1 - $seat]);
    return [
        'joined' => $match->joined,
        'opponent' => $match->joined || $seat === 1 ? $match->roster[1 - $seat]->name : null,
        'round' => min($mine, $theirs) + 1,
        'myTurn' => $mine <= $theirs,
        'over' => isOver($match),
        'updated' => $match->updated,
        'sent' => count($match->log[$seat]),
    ];
}

function cleanSeat(mixed $entry, string $side): object {
    if (!is_object($entry) || !is_string($entry->name ?? null) || trim($entry->name) === '') refuse('bad-seat');
    $clean = (object) ['side' => $side, 'controller' => 'human', 'name' => mb_strcut(trim(strip_tags($entry->name)), 0, 40)];
    if (isset($entry->loadout)) $clean->loadout = $entry->loadout;
    $avatar = $entry->avatar ?? null;
    if (is_string($avatar) && strlen($avatar) < 100000 && preg_match('#^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$#D', $avatar) === 1) $clean->avatar = $avatar;
    return $clean;
}

function serverKey(): OpenSSLAsymmetricKey {
    $folder = getenv('MELODAN_PUSH_DIR') ?: dirname(__DIR__, 2) . '/data/push';
    if (!is_dir($folder)) @mkdir($folder, 0700, true);
    return pushKey("$folder/key.pem");
}

/** Devices to notify, per seat; missing from matches created before notifications. */
function devices(object $match): array {
    return $match->push ?? [[], []];
}

function setDevices($handle, object $match, int $seat, array $kept): void {
    $all = devices($match);
    if ($all[$seat] == $kept) return;
    $all[$seat] = $kept;
    $match->push = $all;
    saveMatch($handle, $match);
}

function mustAlert(object $match, int $seat): bool {
    return !isOver($match) && summary($match, $seat)['myTurn'];
}

/** What public/sw.js shows, and the address it opens on click. */
function turnContent(string $id, object $match, int $seat): array {
    ['round' => $round, 'opponent' => $opponent] = summary($match, $seat);
    $body = match (true) {
        $round < 1 => 'Pick your commander.',
        $round === 1 => 'Round 1: place your army.',
        default => 'Watch the battle of round ' . ($round - 1) . ", then play round $round.",
    };
    return ['match' => $id, 'title' => 'Your turn' . ($opponent === null ? '' : " against $opponent"), 'body' => $body, 'link' => "./?async=$id.{$match->tokens[$seat]}"];
}

/** Match already released: a slow service blocks nobody; a subscription that is gone is forgotten. */
function alertSeat(string $id, object $match, int $seat): void {
    $devices = devices($match)[$seat];
    if (!$devices) return;
    try {
        $gone = sendToAll($devices, turnContent($id, $match, $seat), $id, serverKey(), PUSH_CONTACT);
        if (!$gone) return;
        [$handle, $match] = openMatch($id);
        setDevices($handle, $match, $seat, array_values(array_filter(devices($match)[$seat], static fn($device) => !in_array(endpointOf($device), $gone, true))));
    } catch (Throwable $error) {
        error_log('notification: ' . $error->getMessage());
    }
}

function sendPublicKey(): never {
    reply(['ok' => true, 'key' => pushPublicKey(serverKey())]);
}

function subscribe(object $body): never {
    $device = cleanDevice($body) ?? refuse('bad-endpoint');
    [$handle, $match] = openMatch($body->id ?? null);
    $seat = seatOf($match, $body->token ?? null);
    $known = devices($match)[$seat];
    if (!in_array($device, $known)) {
        $others = array_filter($known, static fn($other) => endpointOf($other) !== $device->endpoint);
        setDevices($handle, $match, $seat, array_slice([...$others, $device], -MAX_DEVICES));
    }
    reply(['ok' => true]);
}

/** Test notification, to the device asking for it. */
function testPush(object $body): never {
    $device = cleanDevice($body) ?? refuse('bad-endpoint');
    $content = ['title' => 'Test successful', 'body' => "You will be notified here when it's your turn.", 'link' => './?async=list'];
    $result = sendPush($device, $content, 'test', serverKey(), PUSH_CONTACT);
    if ($result !== 'sent') refuse("push-$result");
    reply(['ok' => true]);
}

function createMatch(object $body): never {
    if (!is_object($body->settings ?? null) || !is_int($body->seed ?? null) || !is_int($body->version ?? null)) refuse('bad-request');
    if (!is_dir(store())) @mkdir(store(), 0750, true);
    $files = glob(store() . '/*.json') ?: [];
    foreach ($files as $file) if (filemtime($file) < time() - KEEP_SECONDS) unlink($file);
    if (count($files) >= MAX_MATCHES) refuse('full');
    $id = bin2hex(random_bytes(8));
    $match = (object) [
        'version' => $body->version,
        'contentHash' => (string) ($body->contentHash ?? ''),
        'seed' => $body->seed,
        'settings' => $body->settings,
        'roster' => [cleanSeat($body->seat ?? null, 'a'), (object) ['side' => 'b', 'controller' => 'human', 'name' => 'Waiting…']],
        'joined' => false,
        'tokens' => [bin2hex(random_bytes(12)), bin2hex(random_bytes(12))],
        'log' => [[], []],
        'updated' => time(),
    ];
    if (@file_put_contents(matchFile($id), json_encode($match, JSON_STYLE), LOCK_EX) === false) refuse('storage');
    reply(['ok' => true, 'id' => $id, 'tokens' => $match->tokens]);
}

/** New name or picture; the loadout stays as at the start, and a default name given by the game replaces nothing. */
function renameSeat(object $known, object $fresh): bool {
    $before = json_encode($known);
    if (preg_match('/^Player\d{4}$/D', $fresh->name) !== 1) $known->name = $fresh->name;
    if (isset($fresh->avatar)) $known->avatar = $fresh->avatar;
    return json_encode($known) !== $before;
}

function joinMatch(object $body): never {
    [$handle, $match] = openMatch($body->id ?? null);
    $seat = seatOf($match, $body->token ?? null);
    $fresh = cleanSeat($body->seat ?? null, $seat === 0 ? 'a' : 'b');
    if ($seat === 1 && !$match->joined) {
        $match->roster[1] = $fresh;
        $match->joined = true;
        saveMatch($handle, $match);
        fclose($handle);
        replyThen(['ok' => true], static fn() => mustAlert($match, 0) && alertSeat($body->id, $match, 0));
    } elseif (renameSeat($match->roster[$seat], $fresh)) saveMatch($handle, $match);
    reply(['ok' => true]);
}

/** Adds the moves sent; a repeated send counts only once. */
function append(object $match, int $seat, int $from, array $messages): bool {
    $known = count($match->log[$seat]);
    if ($from < 0 || $from > $known) refuse('stale');
    foreach ($messages as $i => $message) {
        if (!in_array($message->type ?? null, KINDS, true) || !is_int($message->round ?? null)) refuse('bad-request');
        if ($from + $i >= $known) $match->log[$seat][] = $message;
        elseif ($match->log[$seat][$from + $i] != $message) refuse('stale');
    }
    return count($match->log[$seat]) > $known;
}

/** A game chat message, or null: short text or a picture picked from its list. */
function cleanChat(mixed $line): ?object {
    $item = $line->item ?? null;
    if (!is_string($line->key ?? null) || preg_match('/^[a-f0-9]{16}$/D', $line->key) !== 1) return null;
    if (($item->kind ?? null) === 'emote' && is_string($item->id ?? null) && preg_match('/^[a-z0-9-]{1,30}$/D', $item->id) === 1) return (object) ['kind' => 'emote', 'id' => $item->id];
    if (($item->kind ?? null) !== 'text' || !is_string($item->text ?? null)) return null;
    $text = mb_substr(trim(preg_replace('/\p{Cc}+/u', ' ', $item->text) ?? ''), 0, CHAT_TEXT);
    return $text === '' ? null : (object) ['kind' => 'text', 'text' => $text];
}

/** Keeps the messages, seen by the other right away or when they return; a repeated send counts only once. */
function addChat(object $match, int $seat, array $lines): bool {
    $chat = $match->chat ?? [];
    $known = count($chat) ? end($chat)->seq : 0;
    $next = $known;
    foreach (array_slice($lines, 0, 10) as $line) {
        $item = cleanChat($line);
        if ($item && !in_array($line->key, array_column($chat, 'key'), true)) $chat[] = (object) ['seq' => ++$next, 'seat' => $seat, 'key' => $line->key, 'item' => $item];
    }
    $match->chat = array_slice($chat, -CHAT_LINES);
    return $next > $known;
}

/** Receives this seat's moves, then returns everything it can see beyond "have". */
function syncMatch(object $body): never {
    [$handle, $match] = openMatch($body->id ?? null);
    $seat = seatOf($match, $body->token ?? null);
    $sent = is_array($body->messages ?? null) ? $body->messages : [];
    $waited = !mustAlert($match, 1 - $seat);
    $played = $sent && append($match, $seat, (int) ($body->from ?? -1), $sent);
    $spoken = addChat($match, $seat, is_array($body->chat ?? null) ? $body->chat : []);
    if ($played || $spoken) saveMatch($handle, $match);
    $answer = ['ok' => true, 'seat' => $seat, 'count' => count($match->log[$seat])] + summary($match, $seat);
    $answer['theirs'] = array_slice(visibleLog($match, $seat), max(0, (int) ($body->have ?? 0)));
    $heard = (int) ($body->heard ?? 0);
    $answer['chat'] = array_values(array_filter($match->chat, static fn($line) => $line->seq > $heard));
    if (!empty($body->full)) {
        $answer['mine'] = $match->log[$seat];
        foreach (['version', 'contentHash', 'seed', 'settings', 'roster'] as $field) $answer[$field] = $match->$field;
        if ($seat === 0) $answer['invite'] = $match->tokens[1];
    }
    fclose($handle);
    replyThen($answer, static fn() => $waited && mustAlert($match, 1 - $seat) && alertSeat($body->id, $match, 1 - $seat));
}

/** Reopens a turn already sent: possible while the opponent has not finished theirs, so has seen nothing of this round. */
function reopenTurn(object $body): never {
    [$handle, $match] = openMatch($body->id ?? null);
    $seat = seatOf($match, $body->token ?? null);
    $last = end($match->log[$seat]);
    $round = endedRound($match->log[$seat]);
    if (isOver($match) || !$last || $round < 1 || ($last->action->kind ?? '') !== 'endDeployment' || endedRound($match->log[1 - $seat]) >= $round) refuse('too-late');
    array_pop($match->log[$seat]);
    saveMatch($handle, $match);
    reply(['ok' => true, 'round' => $round]);
}

function listMatches(object $body): never {
    $found = [];
    foreach (array_slice(is_array($body->matches ?? null) ? $body->matches : [], 0, 50) as $wanted) {
        $id = $wanted->id ?? null;
        if (!is_string($id) || preg_match('/^[a-f0-9]{16}$/D', $id) !== 1) continue;
        $match = json_decode((string) readShared(matchFile($id)));
        $seat = $match ? array_search($wanted->token ?? null, $match->tokens, true) : false;
        if ($seat !== false) $found[] = ['id' => $id] + summary($match, $seat) + ($seat === 0 ? ['invite' => $match->tokens[1]] : []);
    }
    reply(['ok' => true, 'matches' => $found]);
}

/** Number of ongoing matches, so the game is not updated under them. */
function countActive(): never {
    $count = 0;
    foreach (glob(store() . '/*.json') ?: [] as $file) {
        $match = json_decode((string) readShared($file));
        if ($match && !isOver($match)) $count++;
    }
    reply(['ok' => true, 'active' => $count]);
}

$action = $_GET['action'] ?? '';
if ($action === 'active') countActive();
if ($_SERVER['REQUEST_METHOD'] !== 'POST') refuse('bad-request');
$raw = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
if (strlen($raw) > MAX_BODY) refuse('too-big');
$body = json_decode($raw);
if (!is_object($body)) refuse('bad-request');
match ($action) {
    'create' => createMatch($body),
    'join' => joinMatch($body),
    'sync' => syncMatch($body),
    'reopen' => reopenTurn($body),
    'list' => listMatches($body),
    'pushKey' => sendPublicKey(),
    'subscribe' => subscribe($body),
    'pushTest' => testPush($body),
    default => refuse('bad-request'),
};
