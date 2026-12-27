<?php
/**
 * Browser notifications (Web Push): signed (VAPID) and encrypted for the one device (RFC 8291), the service carrying them reads nothing.
 * Library loaded by async.php; called alone, it answers nothing.
 */
// jmt17: the address Google gives to Chromium
const PUSH_HOSTS = '/(^|\.)(fcm\.googleapis\.com|jmt17\.google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/D';
// a turn has no time limit: the longest Google accepts
const PUSH_TTL = 28 * 24 * 3600;
const PUSH_TIMEOUT = 3;
const PUSH_GONE = [404, 410];
const PUSH_PAUSES = [0, 2, 10];
const POINT_HEADER = '3059301306072a8648ce3d020106082a8648ce3d030107034200';

function base64Url(string $bytes): string {
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

/** Browser services only: a player must not be able to make the server call another address. */
function isPushEndpoint(mixed $endpoint): bool {
    if (!is_string($endpoint) || strlen($endpoint) > 1000 || preg_match('/[\s\x00-\x1f]/', $endpoint) === 1) return false;
    $url = parse_url($endpoint);
    return is_array($url) && ($url['scheme'] ?? '') === 'https' && !isset($url['port']) && !isset($url['user'])
        && preg_match(PUSH_HOSTS, strtolower($url['host'] ?? '')) === 1;
}

function fromBase64Url(mixed $text): string {
    return is_string($text) ? (string) base64_decode(strtr($text, '-_', '+/'), true) : '';
}

/** A device's public key: 65 bytes, a point on the P-256 curve. */
function devicePublicKey(string $point): OpenSSLAsymmetricKey|false {
    if (strlen($point) !== 65) return false;
    return openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(POINT_HEADER) . $point), 64, "\n") . '-----END PUBLIC KEY-----');
}

/** The subscription sent by the browser, checked; null if it is not suitable. */
function cleanDevice(object $body): ?object {
    $p256dh = $body->keys->p256dh ?? null;
    $auth = $body->keys->auth ?? null;
    if (!isPushEndpoint($body->endpoint ?? null) || !devicePublicKey(fromBase64Url($p256dh)) || strlen(fromBase64Url($auth)) !== 16) return null;
    return (object) ['endpoint' => $body->endpoint, 'p256dh' => $p256dh, 'auth' => $auth];
}

/** Ongoing matches keep devices from before encryption: a plain address. */
function endpointOf(object|string $device): string {
    return is_string($device) ? $device : $device->endpoint;
}

function newKey(): OpenSSLAsymmetricKey {
    return openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
}

function publicPoint(OpenSSLAsymmetricKey $key): string {
    $point = openssl_pkey_get_details($key)['ec'];
    return "\x04" . str_pad($point['x'], 32, "\0", STR_PAD_LEFT) . str_pad($point['y'], 32, "\0", STR_PAD_LEFT);
}

/** "aes128gcm" encryption (RFC 8291), throwaway key for each send; $once and $salt: forced by the test only. */
function encryptPush(string $text, object $device, ?OpenSSLAsymmetricKey $once = null, ?string $salt = null): string {
    $once ??= newKey();
    $salt ??= random_bytes(16);
    $theirs = fromBase64Url($device->p256dh);
    $ours = publicPoint($once);
    $shared = openssl_pkey_derive(devicePublicKey($theirs), $once) ?: throw new RuntimeException("device key refused");
    $secret = hash_hkdf('sha256', $shared, 32, "WebPush: info\0$theirs$ours", fromBase64Url($device->auth));
    $key = hash_hkdf('sha256', $secret, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $secret, 12, "Content-Encoding: nonce\0", $salt);
    $sealed = openssl_encrypt("$text\x02", 'aes-128-gcm', $key, OPENSSL_RAW_DATA, $nonce, $tag);
    return $salt . pack('N', 4096) . chr(strlen($ours)) . $ours . $sealed . $tag;
}

/** The server key, created once. Losing it forces every player to turn notifications on again. */
function pushKey(string $file): OpenSSLAsymmetricKey {
    $handle = fopen($file, 'c+');
    if (!$handle) throw new RuntimeException('notification key not accessible');
    chmod($file, 0600);
    flock($handle, LOCK_EX);
    $pem = stream_get_contents($handle);
    if ($pem === '') {
        openssl_pkey_export(newKey(), $pem);
        fwrite($handle, $pem);
    }
    fclose($handle);
    return openssl_pkey_get_private($pem) ?: throw new RuntimeException('notification key unreadable');
}

/** The public key, as the browser expects it to subscribe. */
function pushPublicKey(OpenSSLAsymmetricKey $key): string {
    return base64Url(publicPoint($key));
}

/** openssl DER signature to the 64 bytes (r then s) ES256 wants. */
function rawSignature(string $der): string {
    $raw = '';
    $at = 2;
    for ($part = 0; $part < 2; $part++) {
        $length = ord($der[$at + 1]);
        $raw .= str_pad(ltrim(substr($der, $at + 2, $length), "\0"), 32, "\0", STR_PAD_LEFT);
        $at += 2 + $length;
    }
    return $raw;
}

function pushHeaders(string $endpoint, OpenSSLAsymmetricKey $key, string $contact, int $now, string $topic, string $sealed): array {
    $claims = ['aud' => 'https://' . parse_url($endpoint, PHP_URL_HOST), 'exp' => $now + 12 * 3600, 'sub' => $contact];
    $signed = base64Url('{"typ":"JWT","alg":"ES256"}') . '.' . base64Url(json_encode($claims, JSON_UNESCAPED_SLASHES));
    openssl_sign($signed, $der, $key, OPENSSL_ALGO_SHA256);
    return [
        'Authorization: vapid t=' . $signed . '.' . base64Url(rawSignature($der)) . ', k=' . pushPublicKey($key),
        'TTL: ' . PUSH_TTL, 'Urgency: high', "Topic: $topic",
        'Content-Length: ' . strlen($sealed), ...($sealed === '' ? [] : ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm']),
    ];
}

/** "sent", "gone" (the caller forgets the device), "later" (failure: retry) or "refused". */
function sendPush(object|string $device, array $content, string $topic, OpenSSLAsymmetricKey $key, string $contact): string {
    $endpoint = endpointOf($device);
    $sealed = is_string($device) ? '' : encryptPush(json_encode($content, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $device);
    $context = stream_context_create(['http' => [
        'method' => 'POST', 'header' => pushHeaders($endpoint, $key, $contact, time(), $topic, $sealed), 'content' => $sealed,
        'timeout' => PUSH_TIMEOUT, 'ignore_errors' => true, 'follow_location' => 0,
    ]]);
    $stream = @fopen($endpoint, 'r', false, $context);
    if (!$stream) return 'later';
    $status = (int) (explode(' ', stream_get_meta_data($stream)['wrapper_data'][0] ?? '')[1] ?? 0);
    fclose($stream);
    if ($status >= 200 && $status < 300) return 'sent';
    if (in_array($status, PUSH_GONE, true)) return 'gone';
    error_log("notification: status $status from " . parse_url($endpoint, PHP_URL_HOST));
    return $status === 0 || $status === 429 || $status >= 500 ? 'later' : 'refused';
}

/** The address the push services require: a setting of config.php. */
function pushContact(): string {
    $file = __DIR__ . '/config.php';
    $settings = is_file($file) ? require $file : [];
    return $settings['push_contact'] ?? 'https://example.com';
}

/** Notifies each device, retries failures, and returns the addresses that are gone. */
function sendToAll(array $devices, array $content, string $topic, OpenSSLAsymmetricKey $key, string $contact): array {
    $gone = [];
    foreach (PUSH_PAUSES as $pause) {
        if (!$devices) break;
        sleep($pause);
        $left = [];
        foreach ($devices as $device) {
            $result = sendPush($device, $content, $topic, $key, $contact);
            if ($result === 'gone') $gone[] = endpointOf($device);
            if ($result === 'later') $left[] = $device;
        }
        $devices = $left;
    }
    return $gone;
}
