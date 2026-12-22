<?php
declare(strict_types=1);
// Admin session: not readable from scripts, not sent cross-site, and sent only over HTTPS when the site uses it
session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Strict']);
ini_set('session.use_strict_mode', '1'); // only session ids this server issued are accepted
session_start();
// Signed out after two hours without a request, so a forgotten open tab is not left logged in
if (!empty($_SESSION['auth'])) {
    if (time() - (int) ($_SESSION['seen'] ?? 0) > 7200) {
        $_SESSION = [];
    }
    $_SESSION['seen'] = time();
}
require __DIR__ . '/../db.php';
require __DIR__ . '/../theme.php';
require __DIR__ . '/lang.php';

// Language switch: remembered in this browser for a year, then back to the same page without the parameter
if (isset($_GET['lang']) && in_array($_GET['lang'], ADMIN_LANGS, true)) {
    setcookie(ADMIN_LANG_COOKIE, (string) $_GET['lang'], ['expires' => time() + 31536000, 'path' => '/admin/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => false, 'samesite' => 'Lax']);
    $query = $_GET;
    unset($query['lang']);
    header('Location: index.php' . ($query ? '?' . http_build_query($query) : ''));
    exit;
}

if (!is_file(__DIR__ . '/../config.php')) {
    exit(t('login.no_config'));
}
$config = require __DIR__ . '/../config.php';
$pdo = db();

/** Default admin username, used until one is set from the Password tab. */
const ADMIN_USERNAME = 'sureiamdiamond';

/** Admin account: username and password hash. Kept in data/ once changed from the panel, otherwise config.php (old password still works). */
function admin_account(array $config): array {
    $file = DATA_DIR . '/admin_hash.php';
    if (is_file($file)) {
        $saved = require $file;
        if (is_array($saved) && !empty($saved['admin_hash'])) {
            return [
                'username' => (string) ($saved['username'] ?? ADMIN_USERNAME),
                'admin_hash' => (string) $saved['admin_hash'],
                'totp_secret' => (string) ($saved['totp_secret'] ?? ''),
                'totp_last' => (int) ($saved['totp_last'] ?? 0),
                'recovery' => array_values(array_filter((array) ($saved['recovery'] ?? []), 'is_string')),
            ];
        }
    }
    return ['username' => ADMIN_USERNAME, 'admin_hash' => (string) $config['admin_hash'], 'totp_secret' => '', 'totp_last' => 0, 'recovery' => []];
}

/**
 * Two-step login is on when a secret is saved. Escape hatch for a lost phone and lost recovery codes:
 * in the host's File Manager create an empty file named 2fa-off in the data folder; the code step is then skipped until it is deleted.
 */
function totp_on(array $account): bool {
    return $account['totp_secret'] !== '' && !is_file(DATA_DIR . '/2fa-off');
}

/** A new random secret in Base32 (160 bits), as authenticator apps expect it. */
function totp_new_secret(): string {
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = '';
    foreach (str_split(random_bytes(20)) as $byte) {
        $bits .= str_pad(decbin(ord($byte)), 8, '0', STR_PAD_LEFT);
    }
    $out = '';
    foreach (str_split($bits, 5) as $chunk) {
        $out .= $alphabet[bindec(str_pad($chunk, 5, '0'))];
    }
    return $out;
}

function base32_decode_secret(string $b32): string {
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = '';
    foreach (str_split(strtoupper(preg_replace('/[^A-Za-z2-7]/', '', $b32) ?? '')) as $ch) {
        $bits .= str_pad(decbin((int) strpos($alphabet, $ch)), 5, '0', STR_PAD_LEFT);
    }
    $out = '';
    foreach (str_split($bits, 8) as $byte) {
        if (strlen($byte) === 8) {
            $out .= chr(bindec($byte));
        }
    }
    return $out;
}

/** The six-digit code for one 30-second step (RFC 6238, SHA-1, as Google Authenticator uses). */
function totp_code(string $secret, int $step): string {
    $hash = hash_hmac('sha1', pack('N2', 0, $step), base32_decode_secret($secret), true);
    $offset = ord($hash[19]) & 0x0F;
    $value = ((ord($hash[$offset]) & 0x7F) << 24) | (ord($hash[$offset + 1]) << 16) | (ord($hash[$offset + 2]) << 8) | ord($hash[$offset + 3]);
    return str_pad((string) ($value % 1000000), 6, '0', STR_PAD_LEFT);
}

/** The step a typed code matches (this step, or one before or after for clock drift), only if newer than $last so a code works once. Null if none. */
function totp_match(string $secret, string $typed, int $last): ?int {
    $typed = preg_replace('/\D/', '', $typed) ?? '';
    if (strlen($typed) !== 6) {
        return null;
    }
    $now = intdiv(time(), 30);
    foreach ([0, -1, 1] as $drift) {
        $step = $now + $drift;
        if ($step > $last && hash_equals(totp_code($secret, $step), $typed)) {
            return $step;
        }
    }
    return null;
}

/** Ten one-time recovery codes like ab12c-3de45. Returns [plain codes to show once, their hashes to store]. */
function new_recovery_codes(): array {
    $plain = [];
    $hashes = [];
    for ($i = 0; $i < 10; $i++) {
        $raw = bin2hex(random_bytes(5));
        $code = substr($raw, 0, 5) . '-' . substr($raw, 5);
        $plain[] = $code;
        $hashes[] = password_hash($code, PASSWORD_DEFAULT);
    }
    return [$plain, $hashes];
}

/** Checks a typed code as an app code or a recovery code. On success the account is saved (code used up) and true is returned. */
function second_factor_ok(array $account, string $typed): bool {
    if (($step = totp_match($account['totp_secret'], $typed, $account['totp_last'])) !== null) {
        $account['totp_last'] = $step;
        save_admin_account($account);
        return true;
    }
    $clean = strtolower(preg_replace('/[^0-9a-fA-F]/', '', $typed) ?? '');
    if (strlen($clean) === 10) {
        $clean = substr($clean, 0, 5) . '-' . substr($clean, 5);
        foreach ($account['recovery'] as $i => $hash) {
            if (password_verify($clean, $hash)) {
                unset($account['recovery'][$i]);
                $account['recovery'] = array_values($account['recovery']);
                save_admin_account($account);
                return true;
            }
        }
    }
    return false;
}

/**
 * Streams a zip of the whole site folder: code, a consistent copy of the database, uploads, config.php and data/.
 * Skips the live database file (its snapshot goes in instead), SQLite temp files, the FTP deploy state and logs.
 */
function send_site_backup(): void {
    @set_time_limit(0);
    @ignore_user_abort(true);
    $root = realpath(__DIR__ . '/..');
    $tmpDir = DATA_DIR . '/backup-tmp';
    if (!is_dir($tmpDir) && !mkdir($tmpDir, 0700, true)) {
        throw new RuntimeException(t('backup.failed'));
    }
    foreach (glob($tmpDir . '/*') ?: [] as $old) {
        @unlink($old);
    }
    @file_put_contents($tmpDir . '/.htaccess', "Require all denied\n");
    $stamp = date('Y-m-d_His');
    // The temporary files get an unguessable name and are removed however the request ends (even a cancelled download)
    $rand = bin2hex(random_bytes(12));
    $snap = $tmpDir . '/site-' . $rand . '.db';
    register_shutdown_function(static function () use ($tmpDir, $rand): void {
        foreach (glob($tmpDir . '/*' . $rand . '*') ?: [] as $left) {
            @unlink($left);
        }
    });
    db()->exec('VACUUM INTO ' . db()->quote($snap));
    $skip = static function (string $rel): bool {
        return $rel === 'data/site.db'
            || str_starts_with($rel, 'data/backup-tmp/')
            || preg_match('~(^|/)(\.git|\.well-known)(/|$)~', $rel)
            || preg_match('~\.(db-wal|db-shm|db-journal)$~', $rel)
            || preg_match('~(^|/)(error_log|\.ftp-deploy-sync-state\.json)$~', $rel);
    };
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
    $stored = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'zip', 'gz', 'mp4', 'mp3', 'woff', 'woff2', '3mf'];
    $prefix = 'parsabanitaba-site/';
    if (class_exists('ZipArchive')) {
        $out = $tmpDir . '/backup-' . $rand . '.zip';
        $zip = new ZipArchive();
        if ($zip->open($out, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException(t('backup.failed'));
        }
        foreach ($files as $f) {
            if (!$f->isFile() || !$f->isReadable()) {
                continue;
            }
            $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($root) + 1));
            if ($skip($rel)) {
                continue;
            }
            $zip->addFile($f->getPathname(), $prefix . $rel);
            if (in_array(strtolower($f->getExtension()), $stored, true)) {
                $zip->setCompressionName($prefix . $rel, ZipArchive::CM_STORE);
            }
        }
        $zip->addFile($snap, $prefix . 'data/site.db');
        if (!$zip->close()) {
            throw new RuntimeException(t('backup.failed'));
        }
        $name = 'parsabanitaba-backup-' . $stamp . '.zip';
        $type = 'application/zip';
    } else {
        $out = $tmpDir . '/backup-' . $rand . '.tar';
        $tar = new PharData($out);
        foreach ($files as $f) {
            if (!$f->isFile() || !$f->isReadable()) {
                continue;
            }
            $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($root) + 1));
            if (!$skip($rel)) {
                $tar->addFile($f->getPathname(), $prefix . $rel);
            }
        }
        $tar->addFile($snap, $prefix . 'data/site.db');
        unset($tar);
        $name = 'parsabanitaba-backup-' . $stamp . '.tar';
        $type = 'application/x-tar';
    }
    @unlink($snap);
    while (ob_get_level()) {
        ob_end_clean();
    }
    header('Content-Type: ' . $type);
    header('Content-Disposition: attachment; filename="' . $name . '"');
    header('Content-Length: ' . filesize($out));
    header('Cache-Control: no-store');
    readfile($out);
    @unlink($out);
    exit;
}

/** Stores the account in data/, which deploys never overwrite and the web cannot read. */
function save_admin_account(array $account): void {
    $file = DATA_DIR . '/admin_hash.php';
    $tmp = $file . '.tmp';
    $keep = [
        'username' => (string) $account['username'],
        'admin_hash' => (string) $account['admin_hash'],
        'totp_secret' => (string) ($account['totp_secret'] ?? ''),
        'totp_last' => (int) ($account['totp_last'] ?? 0),
        'recovery' => array_values((array) ($account['recovery'] ?? [])),
    ];
    $body = "<?php\n// Written by the admin panel. Do not share this file.\nreturn " . var_export($keep, true) . ";\n";
    if (file_put_contents($tmp, $body, LOCK_EX) === false || !rename($tmp, $file)) {
        throw new RuntimeException(t('err.save_failed'));
    }
    @chmod($file, 0600);
    // PHP's code cache could otherwise keep serving the old file for a while (old password, used codes)
    if (function_exists('opcache_invalidate')) {
        @opcache_invalidate($file, true);
    }
}

/** Failed logins per IP: five wrong passwords block that IP for 15 minutes. */
const LOGIN_LIMIT_FILE = DATA_DIR . '/login_limit.json';

function login_limits(): array {
    $all = is_file(LOGIN_LIMIT_FILE) ? (json_decode((string) file_get_contents(LOGIN_LIMIT_FILE), true) ?: []) : [];
    // Entries of IPs that are no longer blocked and were last seen over a day ago are dropped, so the file does not grow forever
    return array_filter(is_array($all) ? $all : [], static fn($e) => is_array($e) && (($e['until'] ?? 0) > time() || ($e['last'] ?? 0) > time() - 86400));
}

function login_blocked(string $ip): bool {
    $entry = login_limits()[$ip] ?? null;
    return $entry !== null && ($entry['until'] ?? 0) > time();
}

function login_failed(string $ip): void {
    $all = login_limits();
    $fails = (int) ($all[$ip]['fails'] ?? 0) + 1;
    $all[$ip] = $fails >= 5 ? ['fails' => 0, 'until' => time() + 900, 'last' => time()] : ['fails' => $fails, 'until' => 0, 'last' => time()];
    @file_put_contents(LOGIN_LIMIT_FILE, json_encode($all), LOCK_EX);
}

function login_succeeded(string $ip): void {
    $all = login_limits();
    unset($all[$ip]);
    @file_put_contents(LOGIN_LIMIT_FILE, json_encode($all), LOCK_EX);
}

const TYPES = [
    'projects' => ['label' => 'Projects', 'fields' => ['title', 'title_fa', 'kind', 'summary', 'summary_fa', 'tags', 'url', 'github_url', 'owner', 'owner_fa', 'subtitle', 'subtitle_fa', 'appstore_url', 'playstore_url', 'bazaar_url', 'extra_links', 'sort'], 'long' => ['summary', 'summary_fa', 'extra_links'], 'files' => []],
    'papers' => ['label' => 'Research', 'fields' => ['title', 'title_fa', 'venue', 'year', 'doi', 'sort'], 'long' => [], 'files' => ['pdf']],
    'presentations' => ['label' => 'Slides', 'fields' => ['title', 'title_fa', 'event', 'year', 'view_url', 'sort'], 'long' => [], 'files' => ['pptx', 'pdf']],
    'timeline' => ['label' => 'Education & experience', 'fields' => ['kind', 'title', 'title_fa', 'org', 'org_fa', 'city', 'city_fa', 'period', 'period_fa', 'website', 'bullets', 'bullets_fa', 'details', 'details_fa', 'sort'], 'long' => ['bullets', 'bullets_fa', 'details', 'details_fa'], 'files' => []],
];
const PROFILE_FIELDS = ['name', 'name_fa', 'headline', 'headline_fa', 'about', 'about_fa', 'email', 'phone', 'location', 'location_fa', 'linkedin', 'github', 'skills', 'skills_fa', 'languages', 'languages_fa', 'meta_description', 'footer_text'];
const PROFILE_LONG = ['about', 'about_fa', 'skills', 'skills_fa', 'languages', 'languages_fa', 'meta_description'];

/** The skill names of a list, in order (lowercase). */
function skill_names_order(string $text): array {
    $names = [];
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        $name = strtolower(trim(explode('|', $line)[0]));
        if ($name !== '') {
            $names[] = $name;
        }
    }
    return $names;
}

/** The slave list in the master's order: each master skill keeps the slave's line for it (or the master's line when the slave lacks it), then the slave's other skills follow. */
function reorder_skill_lines(string $master, string $slave): string {
    $slaveLines = [];
    foreach (preg_split('/\R/u', $slave) ?: [] as $line) {
        $name = strtolower(trim(explode('|', $line)[0]));
        if (trim($line) !== '' && $name !== '' && !isset($slaveLines[$name])) {
            $slaveLines[$name] = rtrim($line);
        }
    }
    $out = [];
    foreach (preg_split('/\R/u', $master) ?: [] as $line) {
        $name = strtolower(trim(explode('|', $line)[0]));
        if (trim($line) === '' || $name === '' || isset($out[$name])) {
            continue;
        }
        $out[$name] = $slaveLines[$name] ?? rtrim($line);
        unset($slaveLines[$name]);
    }
    return implode("\n", array_merge(array_values($out), array_values($slaveLines)));
}

/** Both language lists get the same skills in the same order. The list whose order changed since the last save is the master; the other follows it. Skills missing from a list are added at its end. */
function sync_skill_languages(string $en, string $fa, string $prevEn = '', string $prevFa = ''): array {
    if (trim($en) === '' || trim($fa) === '') {
        return [$en, $fa];
    }
    if (skill_names_order($en) !== skill_names_order($prevEn)) {
        $fa = reorder_skill_lines($en, $fa);
    } else {
        $en = reorder_skill_lines($fa, $en);
    }
    $missingFrom = static function (string $from, string $to): string {
        $have = [];
        foreach (skill_names_order($to) as $name) {
            $have[$name] = true;
        }
        $extra = [];
        foreach (preg_split('/\R/u', $from) ?: [] as $line) {
            $name = strtolower(trim(explode('|', $line)[0]));
            if ($name !== '' && !isset($have[$name])) {
                $extra[] = rtrim($line);
                $have[$name] = true;
            }
        }
        return implode("\n", array_merge([rtrim($to)], $extra));
    };
    return [$missingFrom($fa, $en), $missingFrom($en, $fa)];
}
// Sections of the public page that can be hidden; stored as '1' (shown) or '0' (hidden)
const SECTION_SWITCHES = [
    'show_journey' => 'Education & experience',
    'show_projects' => 'Projects',
    'show_research' => 'Research',
    'show_slides' => 'Slides',
];

/** Values typed on the Info page, with the kind of each field. */
const HOST_INFO_FIELDS = [
    'provider' => 'text', 'plan' => 'text', 'ram' => 'text', 'cores' => 'text', 'storage' => 'text', 'bandwidth' => 'text',
    'host_expires' => 'date', 'domain' => 'text', 'registrar' => 'text', 'domain_expires' => 'date', 'ssl_expires' => 'date', 'notes' => 'notes',
];

/** Days left until the HTTPS certificate of this site expires, read from the server itself. Null when it cannot be read. */
function ssl_days_left(string $host, int $port = 443): ?array {
    $ctx = stream_context_create(['ssl' => ['capture_peer_cert' => true, 'verify_peer' => false, 'verify_peer_name' => false, 'peer_name' => $host]]);
    $client = @stream_socket_client('ssl://' . $host . ':' . $port, $errno, $errstr, 5, STREAM_CLIENT_CONNECT, $ctx);
    if (!$client) {
        return null;
    }
    $cert = stream_context_get_params($client)['options']['ssl']['peer_certificate'] ?? null;
    fclose($client);
    $info = $cert ? openssl_x509_parse($cert) : false;
    if (!$info || empty($info['validTo_time_t'])) {
        return null;
    }
    return ['days' => (int) floor(($info['validTo_time_t'] - time()) / 86400), 'expires' => gmdate('Y-m-d', (int) $info['validTo_time_t'])];
}

/** Human label for a field; Persian fields are marked so the admin knows where to type them. */
function label(string $field): string {
    $key = 'field.' . $field;
    return isset(ADMIN_STRINGS['en'][$key]) ? t($key) : ucfirst(str_replace('_', ' ', $field));
}

/** Fields that hold addresses, codes or English-only values are typed left to right. */
function ltr_attr(string $field): string {
    return preg_match('/(url|doi|email|phone|linkedin|github|path)$/', $field) ? ' dir="ltr"' : '';
}

/** The "(current)" marker follows the published value; "(default)" marks the factory setting. */
function marker(string $value, string $published, ?string $default): string {
    return ($default !== null && $value === $default ? ' ' . t('marker.default') : '') . ($value === $published ? ' ' . t('marker.current') : '');
}

/** Links that switch the admin language, keeping the current page. */
function admin_lang_links(): string {
    $links = [];
    foreach (ADMIN_LANGS as $code) {
        $on = $code === admin_lang();
        $href = 'index.php?' . http_build_query(array_merge($_GET, ['lang' => $code]));
        $links[] = '<a href="' . e($href) . '" lang="' . $code . '"' . ($on ? ' class="on" aria-current="true"' : '') . '>' . e(t('lang.' . $code)) . '</a>';
    }
    return implode(' ', $links);
}

$error = null;
$notice = null;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    try {
        if (($_POST['action'] ?? '') === 'login') {
            csrf_check();
            $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
            if (login_blocked($ip)) {
                throw new RuntimeException(t('err.locked'));
            }
            usleep(500000); // slows down password guessing
            $account = admin_account($config);
            $typed = strtolower(trim((string) ($_POST['username'] ?? '')));
            if (hash_equals(strtolower($account['username']), $typed) && password_verify((string) ($_POST['password'] ?? ''), $account['admin_hash'])) {
                session_regenerate_id(true);
                if (totp_on($account)) {
                    // Password is right; the code from the phone is asked next, within five minutes
                    $_SESSION['pending_2fa'] = time();
                    header('Location: index.php');
                    exit;
                }
                login_succeeded($ip);
                $_SESSION['auth'] = true;
                $_SESSION['seen'] = time();
                header('Location: index.php');
                exit;
            }
            login_failed($ip);
            $error = t('login.wrong');
        } elseif (($_POST['action'] ?? '') === 'login_2fa' || ($_POST['action'] ?? '') === 'login_2fa_cancel') {
            csrf_check();
            $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
            $pendingOk = time() - (int) ($_SESSION['pending_2fa'] ?? 0) <= 300;
            if ($_POST['action'] === 'login_2fa_cancel' || !$pendingOk) {
                unset($_SESSION['pending_2fa']);
                if (!$pendingOk && $_POST['action'] === 'login_2fa') {
                    $error = t('tfa.expired');
                } else {
                    header('Location: index.php');
                    exit;
                }
            } elseif (login_blocked($ip)) {
                throw new RuntimeException(t('err.locked'));
            } else {
                usleep(300000);
                if (second_factor_ok(admin_account($config), (string) ($_POST['code'] ?? ''))) {
                    login_succeeded($ip);
                    unset($_SESSION['pending_2fa']);
                    session_regenerate_id(true);
                    $_SESSION['auth'] = true;
                    $_SESSION['seen'] = time();
                    header('Location: index.php');
                    exit;
                }
                login_failed($ip);
                $error = t('tfa.wrong');
            }
        } elseif (empty($_SESSION['auth'])) {
            http_response_code(403);
            exit(t('login.not_logged_in'));
        } else {
            csrf_check();
            $action = $_POST['action'] ?? '';

            if ($action === 'logout') {
                session_destroy();
                header('Location: index.php');
                exit;
            }

            if ($action === 'password') {
                $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
                if (login_blocked($ip)) {
                    throw new RuntimeException(t('err.locked'));
                }
                $new = (string) ($_POST['new'] ?? '');
                $account = admin_account($config);
                if (!password_verify((string) ($_POST['current'] ?? ''), $account['admin_hash'])) {
                    login_failed($ip);
                    throw new RuntimeException(t('err.wrong_current'));
                }
                if (strlen($new) < 12) {
                    throw new RuntimeException(t('err.pw_short'));
                }
                if (!hash_equals($new, (string) ($_POST['repeat'] ?? ''))) {
                    throw new RuntimeException(t('err.pw_mismatch'));
                }
                $account['admin_hash'] = password_hash($new, PASSWORD_DEFAULT);
                save_admin_account($account);
                login_succeeded($ip);
                session_regenerate_id(true);
                header('Location: index.php?t=password&changed=1');
                exit;
            }

            // Two-step login: start (new secret kept in the session until a code from the app confirms it), enable, disable, new recovery codes
            if ($action === 'tfa_start') {
                $_SESSION['tfa_setup'] = totp_new_secret();
                header('Location: index.php?t=password#tfa');
                exit;
            }
            if ($action === 'tfa_enable') {
                $secret = (string) ($_SESSION['tfa_setup'] ?? '');
                if ($secret === '') {
                    throw new RuntimeException(t('tfa.setup_expired'));
                }
                $step = totp_match($secret, (string) ($_POST['code'] ?? ''), 0);
                if ($step === null) {
                    throw new RuntimeException(t('tfa.wrong'));
                }
                [$plain, $hashes] = new_recovery_codes();
                $account = admin_account($config);
                $account['totp_secret'] = $secret;
                $account['totp_last'] = $step;
                $account['recovery'] = $hashes;
                save_admin_account($account);
                unset($_SESSION['tfa_setup']);
                $_SESSION['tfa_show_codes'] = $plain;
                header('Location: index.php?t=password&tfa=on#tfa');
                exit;
            }
            if ($action === 'tfa_disable' || $action === 'tfa_codes') {
                $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
                if (login_blocked($ip)) {
                    throw new RuntimeException(t('err.locked'));
                }
                $account = admin_account($config);
                if (!password_verify((string) ($_POST['current'] ?? ''), $account['admin_hash'])) {
                    login_failed($ip);
                    throw new RuntimeException(t('err.wrong_current'));
                }
                if ($account['totp_secret'] !== '' && !second_factor_ok($account, (string) ($_POST['code'] ?? ''))) {
                    login_failed($ip);
                    throw new RuntimeException(t('tfa.wrong'));
                }
                $account = admin_account($config);
                if ($action === 'tfa_disable') {
                    $account['totp_secret'] = '';
                    $account['totp_last'] = 0;
                    $account['recovery'] = [];
                    save_admin_account($account);
                    header('Location: index.php?t=password&tfa=off#tfa');
                    exit;
                }
                [$plain, $account['recovery']] = new_recovery_codes();
                save_admin_account($account);
                $_SESSION['tfa_show_codes'] = $plain;
                header('Location: index.php?t=password&tfa=codes#tfa');
                exit;
            }

            if ($action === 'theme_draft' || $action === 'theme_publish') {
                $settings = theme_clean($_POST);
                $published = theme_published($pdo);
                // A new background image is saved as soon as it is chosen; the old draft image is removed once replaced
                if ($upload = save_file_upload('file_bg', ['png', 'webp', 'jpg', 'jpeg'])) {
                    $settings['theme_bg_image'] = $upload['path'];
                } elseif (!empty($_POST['theme_bg_clear'])) {
                    $settings['theme_bg_image'] = '';
                }
                $draftImage = ((theme_draft() ?? [])['settings'] ?? [])['theme_bg_image'] ?? '';
                if ($draftImage !== '' && $draftImage !== $settings['theme_bg_image'] && $draftImage !== $published['theme_bg_image']) {
                    remove_upload($draftImage);
                }
                if ($action === 'theme_draft') {
                    // The preview reads the draft through a random token; nothing changes on the public site yet
                    $token = bin2hex(random_bytes(16));
                    $body = json_encode(['token' => $token, 'created' => time(), 'settings' => $settings], JSON_UNESCAPED_UNICODE);
                    if (file_put_contents(THEME_DRAFT_FILE . '.tmp', $body, LOCK_EX) === false || !rename(THEME_DRAFT_FILE . '.tmp', THEME_DRAFT_FILE)) {
                        throw new RuntimeException(t('err.draft_failed'));
                    }
                    header('Content-Type: application/json; charset=utf-8');
                    echo json_encode([
                        'token' => $token,
                        'warnings' => theme_warnings($settings),
                        'bg_image' => $settings['theme_bg_image'],
                        'hero' => theme_hero_background($settings, '../'),
                    ], JSON_UNESCAPED_UNICODE);
                    exit;
                }
                if ($published['theme_bg_image'] !== '' && $published['theme_bg_image'] !== $settings['theme_bg_image']) {
                    remove_upload($published['theme_bg_image']);
                }
                foreach ($settings as $key => $value) {
                    $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$key, $value]);
                }
                @unlink(THEME_DRAFT_FILE);
                header('Location: index.php?t=theme&published=1');
                exit;
            }

            if ($action === 'theme_reset') {
                remove_upload(theme_published($pdo)['theme_bg_image']);
                remove_upload(((theme_draft() ?? [])['settings'] ?? [])['theme_bg_image'] ?? null);
                $pdo->exec("DELETE FROM profile WHERE k LIKE 'theme_%'");
                @unlink(THEME_DRAFT_FILE);
                header('Location: index.php?t=theme&reset=1');
                exit;
            }

            if ($action === 'username') {
                $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
                if (login_blocked($ip)) {
                    throw new RuntimeException(t('err.locked'));
                }
                $account = admin_account($config);
                if (!password_verify((string) ($_POST['current'] ?? ''), $account['admin_hash'])) {
                    login_failed($ip);
                    throw new RuntimeException(t('err.wrong_current'));
                }
                $username = strtolower(trim((string) ($_POST['username'] ?? '')));
                if (!preg_match('/^[a-z0-9._-]{3,40}$/', $username)) {
                    throw new RuntimeException(t('err.username_format'));
                }
                $account['username'] = $username;
                save_admin_account($account);
                header('Location: index.php?t=password&renamed=1');
                exit;
            }

            if ($action === 'profile') {
                $prevSkills = (string) ($pdo->query("SELECT v FROM profile WHERE k = 'skills'")->fetchColumn() ?: '');
                $prevSkillsFa = (string) ($pdo->query("SELECT v FROM profile WHERE k = 'skills_fa'")->fetchColumn() ?: '');
                foreach (PROFILE_FIELDS as $field) {
                    $stmt = $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)');
                    $stmt->execute([$field, trim($_POST[$field] ?? '')]);
                }
                // A skill added in one language's editor also appears in the other language's list
                [$skillsEn, $skillsFa] = sync_skill_languages(trim($_POST['skills'] ?? ''), trim($_POST['skills_fa'] ?? ''), $prevSkills, $prevSkillsFa);
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skills', ?)")->execute([$skillsEn]);
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skills_fa', ?)")->execute([$skillsFa]);
                // Skill logos are kept per skill name, so an upload in either language's editor applies to both
                $skillLogos = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logos'")->fetchColumn() ?: '[]'), true);
                $skillLogos = is_array($skillLogos) ? $skillLogos : [];
                $skillLogoOpts = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logo_opts'")->fetchColumn() ?: '[]'), true);
                $skillLogoOpts = is_array($skillLogoOpts) ? $skillLogoOpts : [];
                foreach (array_keys($_POST) as $field) {
                    if (!str_starts_with((string) $field, 'skill_logo_name_')) {
                        continue;
                    }
                    $key = substr((string) $field, strlen('skill_logo_name_'));
                    $name = strtolower(trim((string) $_POST[$field]));
                    if ($name === '') {
                        continue;
                    }
                    $old = $skillLogos[$name] ?? null;
                    if ($old && isset($_POST['skill_logo_clear_' . $key])) {
                        remove_upload($old);
                        unset($skillLogos[$name]);
                        unset($skillLogoOpts[$name]);
                    }
                    // Size (percent) and invert are kept only when they differ from the defaults
                    $size = max(60, min(140, (int) ($_POST['skill_logo_size_' . $key] ?? 100)));
                    $invert = isset($_POST['skill_logo_invert_' . $key]);
                    if ($size !== 100 || $invert) {
                        $skillLogoOpts[$name] = ['size' => $size, 'invert' => $invert];
                    } else {
                        unset($skillLogoOpts[$name]);
                    }
                    if ($logo = save_file_upload('skill_logo_file_' . $key, ['png', 'webp', 'jpg', 'jpeg'])) {
                        if ($old && $old !== $logo['path']) {
                            remove_upload($old);
                        }
                        $skillLogos[$name] = $logo['path'];
                    }
                }
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logos', ?)")->execute([json_encode($skillLogos, JSON_UNESCAPED_UNICODE)]);
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logo_opts', ?)")->execute([json_encode($skillLogoOpts ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
                foreach (array_keys(SECTION_SWITCHES) as $switch) {
                    $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$switch, isset($_POST[$switch]) ? '1' : '0']);
                }
                // Two resumes, Persian and English: a new upload replaces that language's PDF on the site's CV buttons
                foreach (['cv_fa', 'cv_en'] as $cvKey) {
                    if ($cv = save_upload('file_' . $cvKey, 'pdf')) {
                        $old = $pdo->query("SELECT v FROM profile WHERE k = '$cvKey'")->fetchColumn();
                        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)")->execute([$cvKey, $cv]);
                        if ($old && !upload_in_use($pdo, $old)) {
                            remove_upload($old);
                        }
                    }
                }
                if ($photo = save_file_upload('file_photo', ['png', 'webp'])) {
                    $old = $pdo->query("SELECT v FROM profile WHERE k = 'hero_photo'")->fetchColumn();
                    remove_upload($old ?: null);
                    $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('hero_photo', ?)")->execute([$photo['path']]);
                }
                $notice = t('profile.saved');
            }

            if ($action === 'save') {
                $type = $_POST['type'] ?? '';
                if (!isset(TYPES[$type])) {
                    throw new RuntimeException(t('err.unknown_section'));
                }
                $spec = TYPES[$type];
                $id = (int) ($_POST['id'] ?? 0);
                $data = [];
                foreach ($spec['fields'] as $field) {
                    $data[$field] = trim((string) ($_POST[$field] ?? ''));
                }
                // An entry needs a title: when the English one is empty the Persian one is used, and both empty is refused
                if (array_key_exists('title', $data)) {
                    if ($data['title'] === '') {
                        $data['title'] = $data['title_fa'] ?? '';
                    }
                    if ($data['title'] === '') {
                        throw new RuntimeException(t('ve.need_title'));
                    }
                }
                // Store and website links are saved clean (no invisible characters from a paste, https:// on a bare domain)
                if ($type === 'projects') {
                    foreach (['url', 'github_url', 'appstore_url', 'playstore_url', 'bazaar_url'] as $linkField) {
                        $data[$linkField] = clean_link($data[$linkField]);
                    }
                    $extra = json_decode($data['extra_links'], true);
                    if (is_array($extra)) {
                        foreach ($extra as $i => $link) {
                            if (is_array($link)) {
                                $extra[$i]['url'] = clean_link((string) ($link['url'] ?? ''));
                            }
                        }
                        $data['extra_links'] = json_encode($extra, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                    }
                }
                foreach ($spec['files'] as $ext) {
                    if ($path = save_upload('file_' . $ext, $ext)) {
                        $data[$ext] = $path;
                    }
                }
                // Education and experience entries can have a logo; without one the site shows initials
                if ($type === 'timeline' && ($logo = save_file_upload('file_logo', ['png', 'webp', 'jpg', 'jpeg']))) {
                    if ($id > 0) {
                        $old = $pdo->prepare('SELECT logo FROM timeline WHERE id = ?');
                        $old->execute([$id]);
                        remove_upload($old->fetchColumn() ?: null);
                    }
                    $data['logo'] = $logo['path'];
                }
                // Projects can have their own icon; without one the site shows a generated tile
                if ($type === 'projects' && ($icon = save_file_upload('file_icon', ['png', 'webp', 'jpg', 'jpeg']))) {
                    if ($id > 0) {
                        $old = $pdo->prepare('SELECT icon FROM projects WHERE id = ?');
                        $old->execute([$id]);
                        remove_upload($old->fetchColumn() ?: null);
                    }
                    $data['icon'] = $icon['path'];
                }
                if ($id > 0) {
                    $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($data)));
                    $stmt = $pdo->prepare("UPDATE $type SET $sets WHERE id = ?");
                    $stmt->execute([...array_values($data), $id]);
                } else {
                    $cols = implode(', ', array_keys($data));
                    $marks = implode(', ', array_fill(0, count($data), '?'));
                    $pdo->prepare("INSERT INTO $type ($cols) VALUES ($marks)")->execute(array_values($data));
                }
                $notice = t('common.saved');
                header('Location: index.php?t=' . $type . '&saved=1');
                exit;
            }

            if ($action === 'folder_create') {
                $name = clean_name((string) ($_POST['name'] ?? ''));
                $parent = ($_POST['parent_id'] ?? '') === '' ? null : (int) $_POST['parent_id'];
                if ($parent !== null && !$pdo->query("SELECT 1 FROM folders WHERE id = $parent")->fetchColumn()) {
                    throw new RuntimeException(t('err.parent_missing'));
                }
                $pdo->prepare('INSERT INTO folders (parent_id, name, sort) VALUES (?, ?, 0)')->execute([$parent, $name]);
                header('Location: index.php?t=files&saved=1');
                exit;
            }

            if ($action === 'file_upload') {
                $folder = ($_POST['folder_id'] ?? '') === '' ? null : (int) $_POST['folder_id'];
                if ($folder !== null && !$pdo->query("SELECT 1 FROM folders WHERE id = $folder")->fetchColumn()) {
                    throw new RuntimeException(t('err.folder_missing'));
                }
                $saved = save_file_upload('file_upload');
                if ($saved === null) {
                    throw new RuntimeException(t('err.choose_file'));
                }
                $preview = save_file_upload('file_preview', ['pdf']);
                $pdo->prepare('INSERT INTO files (folder_id, name, path, ext, size, preview, sort) VALUES (?, ?, ?, ?, ?, ?, 0)')
                    ->execute([$folder, $saved['name'], $saved['path'], $saved['ext'], $saved['size'], $preview['path'] ?? null]);
                header('Location: index.php?t=files&saved=1');
                exit;
            }

            if ($action === 'rename') {
                $name = clean_name((string) ($_POST['name'] ?? ''));
                $id = (int) ($_POST['id'] ?? 0);
                $table = ($_POST['kind'] ?? '') === 'folder' ? 'folders' : (($_POST['kind'] ?? '') === 'file' ? 'files' : null);
                if ($table === null) {
                    throw new RuntimeException(t('err.unknown_item'));
                }
                $pdo->prepare("UPDATE $table SET name = ? WHERE id = ?")->execute([$name, $id]);
                header('Location: index.php?t=files&saved=1');
                exit;
            }

            if ($action === 'delete_file') {
                $id = (int) ($_POST['id'] ?? 0);
                $stmt = $pdo->prepare('SELECT path, preview FROM files WHERE id = ?');
                $stmt->execute([$id]);
                $row = $stmt->fetch();
                if ($row) {
                    $pdo->prepare('DELETE FROM files WHERE id = ?')->execute([$id]);
                    foreach (['path', 'preview'] as $col) {
                        if (!empty($row[$col]) && !upload_in_use($pdo, $row[$col])) {
                            remove_upload($row[$col]);
                        }
                    }
                }
                header('Location: index.php?t=files');
                exit;
            }

            if ($action === 'pf_save') {
                $project = (int) ($_POST['project_id'] ?? 0);
                $path = trim((string) ($_POST['path'] ?? ''));
                $content = str_replace("\r\n", "\n", (string) ($_POST['content'] ?? ''));
                if (!$pdo->query("SELECT 1 FROM projects WHERE id = $project")->fetchColumn()) {
                    throw new RuntimeException(t('err.project_missing'));
                }
                if (!valid_project_path($path)) {
                    throw new RuntimeException(t('err.bad_path'));
                }
                if (strlen($content) > 512 * 1024) {
                    throw new RuntimeException(t('err.too_large'));
                }
                $pdo->prepare('DELETE FROM project_files WHERE project_id = ? AND path = ?')->execute([$project, $path]);
                $pdo->prepare('INSERT INTO project_files (project_id, path, content) VALUES (?, ?, ?)')->execute([$project, $path, $content]);
                header('Location: index.php?t=pfiles&project=' . $project . '&saved=1');
                exit;
            }

            if ($action === 'pf_delete') {
                $id = (int) ($_POST['id'] ?? 0);
                $project = (int) $pdo->query("SELECT project_id FROM project_files WHERE id = $id")->fetchColumn();
                $pdo->prepare('DELETE FROM project_files WHERE id = ?')->execute([$id]);
                header('Location: index.php?t=pfiles&project=' . $project);
                exit;
            }

            if ($action === 'media_upload') {
                $project = (int) ($_POST['project_id'] ?? 0);
                if (!$pdo->query("SELECT 1 FROM projects WHERE id = $project")->fetchColumn()) {
                    throw new RuntimeException(t('err.project_missing'));
                }
                $saved = save_file_upload('file_image', ['png', 'jpg', 'jpeg', 'webp']);
                if ($saved === null) {
                    throw new RuntimeException(t('err.choose_image'));
                }
                $pdo->prepare('INSERT INTO project_media (project_id, path, sort) VALUES (?, ?, 0)')->execute([$project, $saved['path']]);
                header('Location: index.php?t=pfiles&project=' . $project . '&saved=1');
                exit;
            }

            if ($action === 'media_delete') {
                $id = (int) ($_POST['id'] ?? 0);
                $stmt = $pdo->prepare('SELECT project_id, path FROM project_media WHERE id = ?');
                $stmt->execute([$id]);
                $row = $stmt->fetch();
                if ($row) {
                    $pdo->prepare('DELETE FROM project_media WHERE id = ?')->execute([$id]);
                    if (!upload_in_use($pdo, $row['path'])) {
                        remove_upload($row['path']);
                    }
                    header('Location: index.php?t=pfiles&project=' . (int) $row['project_id']);
                    exit;
                }
                header('Location: index.php?t=pfiles');
                exit;
            }

            if ($action === 'delete_folder') {
                $id = (int) ($_POST['id'] ?? 0);
                $hasChildren = $pdo->query("SELECT (SELECT COUNT(*) FROM folders WHERE parent_id = $id) + (SELECT COUNT(*) FROM files WHERE folder_id = $id)")->fetchColumn();
                if ((int) $hasChildren > 0) {
                    throw new RuntimeException(t('err.folder_not_empty'));
                }
                $pdo->prepare('DELETE FROM folders WHERE id = ?')->execute([$id]);
                header('Location: index.php?t=files');
                exit;
            }

            // Full backup: the whole site folder (code, database snapshot, uploads, config) as one zip, for moving to another host
            if ($action === 'backup') {
                send_site_backup();
            }

            // Info page: plan values and renewal dates that PHP cannot read from the server
            if ($action === 'host_info') {
                $info = [];
                foreach (HOST_INFO_FIELDS as $field => $kind) {
                    $v = trim((string) ($_POST[$field] ?? ''));
                    if ($kind === 'date' && $v !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) {
                        $v = '';
                    }
                    $info[$field] = mb_substr($v, 0, $kind === 'notes' ? 2000 : 120);
                }
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('host_info', ?)")->execute([json_encode($info, JSON_UNESCAPED_UNICODE)]);
                header('Location: index.php?t=info&saved=1');
                exit;
            }

            // Hide or show one project on the public site; the project and its files are kept
            if ($action === 'toggle_hidden') {
                $id = (int) ($_POST['id'] ?? 0);
                $pdo->prepare("UPDATE projects SET hidden = CASE WHEN COALESCE(hidden, '') = '1' THEN '' ELSE '1' END WHERE id = ?")->execute([$id]);
                $notice = t('common.saved');
            }

            if ($action === 'delete') {
                $type = $_POST['type'] ?? '';
                if (!isset(TYPES[$type])) {
                    throw new RuntimeException(t('err.unknown_section'));
                }
                $id = (int) ($_POST['id'] ?? 0);
                foreach (TYPES[$type]['files'] as $ext) {
                    $stmt = $pdo->prepare("SELECT $ext FROM $type WHERE id = ?");
                    $stmt->execute([$id]);
                    remove_upload($stmt->fetchColumn() ?: null);
                }
                if ($type === 'projects') {
                    $stmt = $pdo->prepare('SELECT icon FROM projects WHERE id = ?');
                    $stmt->execute([$id]);
                    remove_upload($stmt->fetchColumn() ?: null);
                }
                $pdo->prepare("DELETE FROM $type WHERE id = ?")->execute([$id]);
                header('Location: index.php?t=' . $type);
                exit;
            }
        }
    } catch (Throwable $ex) {
        // The live preview reads errors as JSON; the other forms show them on the page
        if (($_POST['action'] ?? '') === 'theme_draft') {
            http_response_code(422);
            header('Content-Type: application/json; charset=utf-8');
            exit(json_encode(['error' => $ex->getMessage()], JSON_UNESCAPED_UNICODE));
        }
        $error = $ex->getMessage();
    }
}

$loggedIn = !empty($_SESSION['auth']);
$tab = $_GET['t'] ?? 'profile';

// Download of a project file saved in the panel (its text lives in the database)
if ($loggedIn && isset($_GET['dl_pf'])) {
    $stmt = $pdo->prepare('SELECT path, content FROM project_files WHERE id = ?');
    $stmt->execute([(int) $_GET['dl_pf']]);
    if ($pf = $stmt->fetch()) {
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . str_replace('"', '', basename((string) $pf['path'])) . '"');
        echo (string) $pf['content'];
        exit;
    }
}

/** Every file the site serves from its own folders, for the Library tab: [group => [[path, size, mtime]]]. */
function site_library(): array {
    $root = dirname(__DIR__);
    $groups = ['uploads' => 'uploads', 'assets/cv' => 'assets/cv', 'assets/slides' => 'assets/slides', 'assets/research' => 'assets/research', 'assets/img' => 'assets/img'];
    $out = [];
    foreach ($groups as $label => $dir) {
        $full = $root . '/' . $dir;
        if (!is_dir($full)) {
            continue;
        }
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($full, FilesystemIterator::SKIP_DOTS));
        foreach ($it as $file) {
            if (!$file->isFile() || str_starts_with($file->getFilename(), '.') || preg_match('/\.(php\d?|phtml|phar|htaccess)$/i', $file->getFilename())) {
                continue;
            }
            $rel = ltrim(str_replace('\\', '/', substr($file->getPathname(), strlen($root))), '/');
            $out[$label][] = [$rel, $file->getSize(), $file->getMTime()];
        }
        if (!empty($out[$label])) {
            usort($out[$label], fn($a, $b) => $b[2] <=> $a[2]);
        }
    }
    return $out;
}

/** Where each stored path is used (table or setting), so the Library shows what a file belongs to. */
function library_usage(PDO $pdo): array {
    $use = [];
    $add = function (?string $path, string $what) use (&$use) {
        if ($path) {
            $use[$path][] = $what;
        }
    };
    foreach ($pdo->query('SELECT name, path, preview FROM files') as $r) { $add($r['path'], 'Files: ' . $r['name']); $add($r['preview'], 'Files (preview): ' . $r['name']); }
    foreach ($pdo->query('SELECT title, pdf, cover, files FROM papers') as $r) {
        $add($r['pdf'], 'Research: ' . $r['title']);
        $add($r['cover'] ?? null, 'Research cover: ' . $r['title']);
        foreach (json_decode((string) ($r['files'] ?? ''), true) ?: [] as $f) { $add($f['path'] ?? null, 'Research file: ' . $r['title']); }
    }
    foreach ($pdo->query('SELECT title, pptx, pdf, cover FROM presentations') as $r) { $add($r['pptx'], 'Slides: ' . $r['title']); $add($r['pdf'], 'Slides PDF: ' . $r['title']); $add($r['cover'] ?? null, 'Slides cover: ' . $r['title']); }
    foreach ($pdo->query('SELECT title, logo FROM timeline') as $r) { $add($r['logo'], 'Timeline logo: ' . $r['title']); }
    foreach ($pdo->query('SELECT title, icon FROM projects') as $r) { $add($r['icon'], 'Project icon: ' . $r['title']); }
    foreach ($pdo->query('SELECT p.title, m.path FROM project_media m LEFT JOIN projects p ON p.id = m.project_id') as $r) { $add($r['path'], 'Screenshot: ' . $r['title']); }
    foreach (json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logos'")->fetchColumn() ?: '[]'), true) ?: [] as $name => $path) { $add($path, 'Skill logo: ' . $name); }
    foreach ($pdo->query("SELECT k, v FROM profile WHERE v LIKE 'uploads/%' OR v LIKE 'assets/%'") as $r) { $add($r['v'], 'Setting: ' . $r['k']); }
    return $use;
}

function human_size(int $bytes): string {
    $units = ['B', 'KB', 'MB', 'GB'];
    $i = 0;
    $n = (float) $bytes;
    while ($n >= 1024 && $i < 3) { $n /= 1024; $i++; }
    return ($i ? number_format($n, 1) : (string) $bytes) . ' ' . $units[$i];
}

/** What the server itself tells PHP: memory, processor, disk, PHP limits. Missing values are left out (shared hosts often hide them). */
function server_stats(PDO $pdo): array {
    $s = [];
    $mem = @file_get_contents('/proc/meminfo');
    if ($mem && preg_match('/MemTotal:\s+(\d+)/', $mem, $m)) {
        $s['mem_total'] = (int) $m[1] * 1024;
        if (preg_match('/MemAvailable:\s+(\d+)/', $mem, $m)) {
            $s['mem_avail'] = (int) $m[1] * 1024;
        }
    }
    // Container or CloudLinux limit for this account, when the host exposes one
    foreach (['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'] as $f) {
        $v = trim((string) @file_get_contents($f));
        if (ctype_digit($v) && (int) $v < 1 << 50) {
            $s['mem_limit'] = (int) $v;
            break;
        }
    }
    $cpu = @file_get_contents('/proc/cpuinfo');
    if ($cpu) {
        $s['cores'] = preg_match_all('/^processor\s*:/m', $cpu) ?: null;
        if (preg_match('/^model name\s*:\s*(.+)$/m', $cpu, $m)) {
            $s['cpu_model'] = preg_replace('/\s+/', ' ', trim($m[1]));
        }
    }
    $quota = trim((string) @file_get_contents('/sys/fs/cgroup/cpu.max'));
    if (preg_match('/^(\d+)\s+(\d+)$/', $quota, $m) && (int) $m[2] > 0) {
        $s['cpu_limit'] = round((int) $m[1] / (int) $m[2], 2);
    }
    if (function_exists('sys_getloadavg') && ($load = @sys_getloadavg())) {
        $s['load'] = array_map(fn($x) => round((float) $x, 2), $load);
    }
    $up = (float) @file_get_contents('/proc/uptime');
    if ($up > 0) {
        $s['uptime_days'] = (int) floor($up / 86400);
    }
    $root = dirname(__DIR__);
    if (function_exists('disk_total_space') && ($t = @disk_total_space($root))) {
        $s['disk_total'] = (int) $t;
        $s['disk_free'] = function_exists('disk_free_space') ? (int) @disk_free_space($root) : null;
    }
    $s['php'] = PHP_VERSION;
    $s['php_limits'] = ['memory_limit' => ini_get('memory_limit'), 'upload_max_filesize' => ini_get('upload_max_filesize'), 'post_max_size' => ini_get('post_max_size'), 'max_execution_time' => ini_get('max_execution_time') . ' s'];
    $s['software'] = (string) ($_SERVER['SERVER_SOFTWARE'] ?? '');
    $s['os'] = function_exists('php_uname') ? @php_uname('s') . ' ' . @php_uname('r') : PHP_OS;
    $s['sqlite'] = (string) $pdo->query('SELECT sqlite_version()')->fetchColumn();
    $s['ip'] = (string) ($_SERVER['SERVER_ADDR'] ?? '');
    return $s;
}

/** Size of the site folder and its main parts: [total, [folder => bytes], files]. Stops counting after 200k files. */
function site_usage(): array {
    $root = dirname(__DIR__);
    $parts = [];
    $total = 0;
    $files = 0;
    try {
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::LEAVES_ONLY, RecursiveIteratorIterator::CATCH_GET_CHILD);
        foreach ($it as $file) {
            if (++$files > 200000) {
                break;
            }
            if (!$file->isFile()) {
                continue;
            }
            $rel = ltrim(str_replace('\\', '/', substr($file->getPathname(), strlen($root))), '/');
            $top = str_contains($rel, '/') ? strstr($rel, '/', true) : '(root)';
            if ($top[0] === '.') {
                continue; // .git and similar are not part of the deployed site
            }
            $size = $file->getSize();
            $parts[$top] = ($parts[$top] ?? 0) + $size;
            $total += $size;
        }
    } catch (Throwable $e) {
    }
    arsort($parts);
    return [$total, $parts, $files];
}


/** A translated line with its values kept left to right (sizes, numbers), escaped for HTML. */
function t_ltr(string $key, array $vars): string {
    $marks = [];
    foreach ($vars as $k => $v) {
        $marks[$k] = "\u{E000}$k\u{E001}";
    }
    $out = e(t($key, $marks));
    foreach ($vars as $k => $v) {
        $out = str_replace(e($marks[$k]), '<bdi dir="ltr">' . e((string) $v) . '</bdi>', $out);
    }
    return $out;
}

/** Whole days from today until a YYYY-MM-DD date (negative once it has passed). */
function days_until(string $date): ?int {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
        return null;
    }
    $to = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
    return $to ? (int) (new DateTimeImmutable('today'))->diff($to)->format('%r%a') : null;
}

/** The same date in the Persian calendar for the Persian panel, when PHP has intl. */
function jalali(string $date): string {
    if (admin_lang() !== 'fa' || !class_exists('IntlDateFormatter') || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
        return '';
    }
    $fmt = new IntlDateFormatter('fa_IR@calendar=persian', IntlDateFormatter::LONG, IntlDateFormatter::NONE, 'UTC', IntlDateFormatter::TRADITIONAL);
    return (string) $fmt->format(new DateTime($date . ' 00:00:00', new DateTimeZone('UTC')));
}

/** Bytes from a typed size such as "10 GB" or "512MB" (no unit means GB). */
function parse_size(string $text): ?int {
    if (!preg_match('/([\d.]+)\s*(t|g|m|k)?/i', strtr($text, '۰۱۲۳۴۵۶۷۸۹', '0123456789'), $m)) {
        return null;
    }
    $mult = ['t' => 1 << 40, 'g' => 1 << 30, 'm' => 1 << 20, 'k' => 1 << 10][strtolower($m[2] ?? 'g') ?: 'g'];
    return (int) ((float) $m[1] * $mult);
}

$edit = null;
if (isset(TYPES[$tab], $_GET['id'])) {
    $stmt = $pdo->prepare("SELECT * FROM $tab WHERE id = ?");
    $stmt->execute([(int) $_GET['id']]);
    $edit = $stmt->fetch() ?: null;
}
$profile = [];
if ($loggedIn) {
    foreach ($pdo->query('SELECT k, v FROM profile') as $row) {
        $profile[$row['k']] = $row['v'];
    }
}
?>
<!doctype html>
<html lang="<?= admin_lang() ?>" dir="<?= admin_lang() === 'fa' ? 'rtl' : 'ltr' ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<script>(function(){try{var t=localStorage.getItem("admin-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t);}catch(e){}})();</script>
<title><?= e(t('login.title')) ?></title>
<link rel="stylesheet" href="admin.css?v=<?= substr(md5((string) @file_get_contents(__DIR__ . '/admin.css')), 0, 8) ?>">
<script>const ADMIN_T = <?= json_encode(['photo' => t('profile.photo_hint'), 'cv' => t('profile.cv_label'), 'kb' => 'KB', 'previewFailed' => t('theme.preview_failed')], JSON_HEX_TAG | JSON_UNESCAPED_UNICODE) ?>;</script>
</head>
<body<?= $loggedIn ? '' : ' class="login-page"' ?>>
<main class="<?= $loggedIn ? 'shell' : 'login' ?>">
<?php if (!$loggedIn): ?>
  <div class="login-head">
    <nav class="lang-nav" aria-label="<?= e(t('lang.label')) ?>"><?= admin_lang_links() ?></nav>
    <h1><img src="../assets/img/admin/spider-logo.png" alt="<?= e(t('login.title')) ?>" width="147" height="192"></h1>
  </div>
  <?php if ($error): ?><div class="msg err"><?= e($error) ?></div><?php endif; ?>
  <?php if (time() - (int) ($_SESSION['pending_2fa'] ?? 0) <= 300): ?>
  <form method="post" autocomplete="off">
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <input type="hidden" name="action" value="login_2fa">
    <label for="code"><?= e(t('tfa.login_label')) ?></label>
    <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" maxlength="16" required autofocus>
    <p class="muted"><?= e(t('tfa.login_hint')) ?></p>
    <p><button type="submit"><?= e(t('login.submit')) ?></button> <button type="submit" name="action" value="login_2fa_cancel" formnovalidate class="ghost"><?= e(t('tfa.cancel')) ?></button></p>
  </form>
  <?php else: ?>
  <form method="post">
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <input type="hidden" name="action" value="login">
    <label for="user"><?= e(t('login.username')) ?></label>
    <input id="user" name="username" autocomplete="username" dir="ltr" required autofocus>
    <label for="pw"><?= e(t('login.password')) ?></label>
    <input id="pw" type="password" name="password" autocomplete="current-password" dir="ltr" required>
    <p><button type="submit"><?= e(t('login.submit')) ?></button></p>
  </form>
  <?php endif; ?>
<?php else: ?>
  <?php
  // Side menu (top bar with scrolling tabs on a phone). Each entry: tab key, label, icon path data.
  $navIcons = [
      'profile' => 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0',
      'projects' => 'M3 7h18v13H3zM8 7V4h8v3',
      'timeline' => 'M4 6h16M4 12h16M4 18h10',
      'papers' => 'M6 3h9l4 4v14H6zM14 3v5h5',
      'presentations' => 'M3 4h18v12H3zM8 20h8M12 16v4',
      'files' => 'M3 6h6l2 2h10v12H3z',
      'info' => 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 11v6M12 7.5v.5',
      'library' => 'M4 4h4v16H4zM10 4h4v16h-4zM16 5l4 1-3 14-4-1z',
      'pfiles' => 'M8 9l-4 3 4 3M16 9l4 3-4 3M13 6l-2 12',
      'theme' => 'M12 3a9 9 0 1 0 0 18c1 0 2-1 1-2-1-2 0-3 2-3h3a3 3 0 0 0 3-3 9 9 0 0 0-9-10z',
      'password' => 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  ];
  $navItems = [['profile', t('nav.profile')]];
  foreach (TYPES as $key => $spec) {
      $navItems[] = [$key, t('type.' . $key)];
  }
  array_push($navItems, ['info', t('nav.info')], ['library', t('nav.library')], ['files', t('nav.files')], ['pfiles', t('nav.pfiles')], ['theme', t('nav.theme')], ['password', t('nav.password')]);
  ?>
  <aside class="side">
    <a class="brand" href="index.php"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg></span><span><?= e(t('nav.panel')) ?></span></a>
    <nav class="side-nav" aria-label="<?= e(t('login.title')) ?>">
      <?php foreach ($navItems as [$key, $label]): ?>
        <a href="index.php?t=<?= $key ?>" class="<?= $tab === $key ? 'on' : '' ?>"<?= $tab === $key ? ' aria-current="page"' : '' ?>><svg viewBox="0 0 24 24" aria-hidden="true"><path d="<?= $navIcons[$key] ?? 'M4 12h16' ?>"/></svg><span><?= e($label) ?></span></a>
      <?php endforeach; ?>
    </nav>
    <div class="side-actions">
      <a class="button primary" href="../index.php?edit=1" target="_blank"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16zM14 6l4 4"/></svg><span><?= e(t('nav.visual')) ?></span></a>
      <a class="button" href="../index.php" target="_blank"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M19 14v6H4V5h6"/></svg><span><?= e(t('nav.view_site')) ?></span></a>
      <div class="side-foot">
        <button type="button" class="icon-btn theme-toggle" id="admin-theme" aria-label="<?= e(t('panel.theme')) ?>" title="<?= e(t('panel.theme')) ?>">
          <svg data-mode="system" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
          <svg data-mode="light" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
          <svg data-mode="dark" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
        </button>
        <details class="lang-menu">
          <summary class="icon-btn" aria-label="<?= e(t('lang.label')) ?>" title="<?= e(t('lang.label')) ?>"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg></summary>
          <div class="lang-menu-list" role="menu"><?= admin_lang_links() ?></div>
        </details>
        <form method="post" class="inline">
          <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
          <button name="action" value="logout" type="submit" class="ghost"><?= e(t('nav.logout')) ?></button>
        </form>
      </div>
    </div>
  </aside>
  <div class="content">

  <?php if ($error): ?><div class="msg err"><?= e($error) ?></div><?php endif; ?>
  <?php if ($notice || isset($_GET['saved'])): ?><div class="msg"><?= e(t('common.saved')) ?></div><?php endif; ?>

  <?php if ($tab === 'theme'): ?>
    <?php $current = theme_published($pdo); ?>
    <?php if (isset($_GET['published'])): ?><div class="msg"><?= e(t('theme.published')) ?></div><?php endif; ?>
    <?php if (isset($_GET['reset'])): ?><div class="msg"><?= e(t('theme.reset_done')) ?></div><?php endif; ?>
    <div class="split">
    <form id="theme-form" method="post" autocomplete="off" enctype="multipart/form-data">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="theme_publish">
      <h2><?= e(t('theme.heading')) ?></h2>
      <label for="t-preset"><?= e(t('theme.preset')) ?></label>
      <select id="t-preset" name="theme_preset">
        <?php foreach (THEME_PRESETS as $key => $preset): ?>
          <option value="<?= e($key) ?>" <?= $current['theme_preset'] === $key ? 'selected' : '' ?>><?= e(t('preset.' . $key) . marker($key, $current['theme_preset'], 'electric')) ?></option>
        <?php endforeach; ?>
      </select>
      <div class="swatches" role="group" aria-label="<?= e(t('theme.preset')) ?>">
        <?php foreach (THEME_PRESETS as $key => $preset): if ($key === 'custom') continue; ?>
          <button type="button" class="swatch" data-preset="<?= e($key) ?>" aria-pressed="<?= $current['theme_preset'] === $key ? 'true' : 'false' ?>" title="<?= e(t('preset.' . $key)) ?>" aria-label="<?= e(t('preset.' . $key)) ?>" style="background:linear-gradient(135deg,<?= e($preset['light']) ?>,<?= e($preset['accent']) ?>)"></button>
        <?php endforeach; ?>
      </div>
      <label for="t-primary"><?= e(t('theme.primary')) ?></label>
      <input id="t-primary" type="color" name="theme_primary" value="<?= e(strtolower($current['theme_primary'])) ?>">
      <label for="t-accent"><?= e(t('theme.accent')) ?></label>
      <input id="t-accent" type="color" name="theme_accent" value="<?= e(strtolower($current['theme_accent'])) ?>">
      <label for="t-radius"><?= e(t('theme.radius')) ?></label>
      <select id="t-radius" name="theme_radius">
        <?php foreach (['sharp' => t('theme.radius_sharp'), 'soft' => t('theme.radius_soft'), 'round' => t('theme.radius_round')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_radius'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_radius'], 'soft')) ?></option>
        <?php endforeach; ?>
      </select>
      <label for="t-density"><?= e(t('theme.density')) ?></label>
      <select id="t-density" name="theme_density">
        <?php foreach (['compact' => t('theme.density_compact'), 'comfortable' => t('theme.density_comfortable'), 'airy' => t('theme.density_airy')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_density'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_density'], 'comfortable')) ?></option>
        <?php endforeach; ?>
      </select>
      <label for="t-mode"><?= e(t('theme.mode')) ?></label>
      <select id="t-mode" name="theme_mode">
        <?php foreach (['system' => t('theme.mode_system'), 'light' => t('theme.mode_light'), 'dark' => t('theme.mode_dark')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_mode'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_mode'], 'system')) ?></option>
        <?php endforeach; ?>
      </select>
      <label class="check"><input type="checkbox" name="theme_motion" value="on" <?= $current['theme_motion'] === 'on' ? 'checked' : '' ?>> <?= e(t('theme.motion')) ?></label>
      <label class="check"><input type="checkbox" name="theme_glass" value="on" <?= $current['theme_glass'] === 'on' ? 'checked' : '' ?>> <?= e(t('theme.glass')) ?></label>
      <label for="t-glass-intensity"><?= e(t('theme.glass_intensity')) ?></label>
      <select id="t-glass-intensity" name="theme_glass_intensity">
        <?php foreach (['soft' => t('theme.glass_soft'), 'medium' => t('theme.glass_medium'), 'strong' => t('theme.glass_strong')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_glass_intensity'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_glass_intensity'], 'medium')) ?></option>
        <?php endforeach; ?>
      </select>
      <h2><?= e(t('theme.bg_heading')) ?></h2>
      <label for="t-bg-preset"><?= e(t('theme.bg_preset')) ?></label>
      <select id="t-bg-preset" name="theme_bg_preset">
        <?php foreach (HERO_PRESETS as $key => $preset): ?>
          <option value="<?= e($key) ?>" <?= $current['theme_bg_preset'] === $key ? 'selected' : '' ?>><?= e(t('hero.' . $key) . marker($key, $current['theme_bg_preset'], 'blue')) ?></option>
        <?php endforeach; ?>
        <option value="custom" <?= $current['theme_bg_preset'] === 'custom' ? 'selected' : '' ?>><?= e(t('theme.bg_custom') . marker('custom', $current['theme_bg_preset'], null)) ?></option>
      </select>
      <label for="t-bg-type"><?= e(t('theme.bg_type')) ?></label>
      <select id="t-bg-type" name="theme_bg_type">
        <?php foreach (['radial' => t('theme.bg_radial'), 'linear' => t('theme.bg_linear'), 'mesh' => t('theme.bg_mesh'), 'solid' => t('theme.bg_solid')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_bg_type'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_bg_type'], 'radial')) ?></option>
        <?php endforeach; ?>
      </select>
      <label for="t-bg-c1"><?= e(t('theme.bg_c1')) ?></label>
      <input id="t-bg-c1" type="color" name="theme_bg_c1" value="<?= e(strtolower($current['theme_bg_c1'])) ?>">
      <label for="t-bg-c2"><?= e(t('theme.bg_c2')) ?></label>
      <input id="t-bg-c2" type="color" name="theme_bg_c2" value="<?= e(strtolower($current['theme_bg_c2'])) ?>">
      <label for="t-bg-c3"><?= e(t('theme.bg_c3')) ?></label>
      <input id="t-bg-c3" type="color" name="theme_bg_c3" value="<?= e(strtolower($current['theme_bg_c3'])) ?>">
      <label for="t-bg-angle"><?= e(t('theme.bg_angle')) ?> <span id="t-bg-angle-out"><?= (int) $current['theme_bg_angle'] ?></span>°</label>
      <input id="t-bg-angle" type="range" name="theme_bg_angle" min="0" max="360" value="<?= (int) $current['theme_bg_angle'] ?>">
      <label for="t-bg-x"><?= e(t('theme.bg_x')) ?> <span id="t-bg-x-out"><?= (int) $current['theme_bg_x'] ?></span>%</label>
      <input id="t-bg-x" type="range" name="theme_bg_x" min="0" max="100" value="<?= (int) $current['theme_bg_x'] ?>">
      <label for="t-bg-y"><?= e(t('theme.bg_y')) ?> <span id="t-bg-y-out"><?= (int) $current['theme_bg_y'] ?></span>%</label>
      <input id="t-bg-y" type="range" name="theme_bg_y" min="0" max="100" value="<?= (int) $current['theme_bg_y'] ?>">
      <label for="t-bg-pattern"><?= e(t('theme.bg_pattern')) ?></label>
      <select id="t-bg-pattern" name="theme_bg_pattern">
        <?php foreach (['none' => t('theme.pattern_none'), 'dots' => t('theme.pattern_dots'), 'grid' => t('theme.pattern_grid'), 'noise' => t('theme.pattern_noise')] as $key => $label): ?>
          <option value="<?= $key ?>" <?= $current['theme_bg_pattern'] === $key ? 'selected' : '' ?>><?= e($label . marker($key, $current['theme_bg_pattern'], 'none')) ?></option>
        <?php endforeach; ?>
      </select>
      <label for="t-bg-file"><?= e(t('theme.bg_image')) ?></label>
      <input id="t-bg-file" type="file" name="file_bg" accept=".png,.webp,.jpg,.jpeg">
      <label class="check"><input type="checkbox" name="theme_bg_clear" value="1"> <?= e(t('theme.bg_clear')) ?></label>
      <input type="hidden" id="t-bg-image" name="theme_bg_image" value="<?= e($current['theme_bg_image']) ?>">
      <div id="t-warnings" class="msg err" hidden></div>
      <p class="savebar"><button type="submit"><?= e(t('theme.publish')) ?></button></p>
    </form>
    <aside class="preview">
      <h3><?= e(t('theme.live')) ?></h3>
      <div class="pv-toolbar" role="group" aria-label="<?= e(t('theme.live')) ?>">
        <button type="button" data-width="100%" aria-pressed="true"><?= e(t('theme.desktop')) ?></button>
        <button type="button" data-width="390px" aria-pressed="false"><?= e(t('theme.phone')) ?></button>
        <a class="button" id="t-open" href="../index.php" target="_blank"><?= e(t('theme.open_tab')) ?></a>
      </div>
      <div class="frame-wrap"><iframe id="t-frame" title="<?= e(t('theme.frame_title')) ?>" src="../index.php?preview=none"></iframe></div>
      <p class="muted"><?= e(t('theme.help')) ?></p>
      <h3><?= e(t('theme.photo_card')) ?></h3>
      <div id="t-hero-mini" class="hero-mini"></div>
      <form method="post" onsubmit="return confirm('<?= e(t('theme.reset_confirm')) ?>')">
        <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
        <input type="hidden" name="action" value="theme_reset">
        <button class="danger" type="submit"><?= e(t('theme.reset_button')) ?></button>
      </form>
    </aside>
    </div>
    <script>
      // Each change saves a draft and reloads the preview with it (the public page only shows drafts through a random token)
      (function () {
        const form = document.getElementById('theme-form');
        const frame = document.getElementById('t-frame');
        const open = document.getElementById('t-open');
        const warnings = document.getElementById('t-warnings');
        const heroMini = document.getElementById('t-hero-mini');
        const bgPreset = document.getElementById('t-bg-preset');
        const bgFile = document.getElementById('t-bg-file');
        const bgImage = document.getElementById('t-bg-image');
        const bgClear = form.theme_bg_clear;
        const heroPresets = <?= json_encode(HERO_PRESETS, JSON_HEX_TAG | JSON_UNESCAPED_UNICODE) ?>;
        const bgFields = ['theme_bg_type', 'theme_bg_c1', 'theme_bg_c2', 'theme_bg_c3', 'theme_bg_angle', 'theme_bg_x', 'theme_bg_y'];
        let timer = null;
        // Picking a preset fills the fields; editing a field by hand switches the preset to "Custom"
        bgPreset.addEventListener('change', () => {
          const p = heroPresets[bgPreset.value];
          if (!p) return;
          form.theme_bg_type.value = p.type;
          form.theme_bg_c1.value = p.c1;
          form.theme_bg_c2.value = p.c2;
          form.theme_bg_c3.value = p.c3;
          form.theme_bg_angle.value = p.angle;
          form.theme_bg_x.value = p.x;
          form.theme_bg_y.value = p.y;
        });
        bgFields.forEach((name) => form[name].addEventListener('input', () => { bgPreset.value = 'custom'; }));
        // The palette drives the hero behind the photo: picking a colour (swatch or custom) sets the hero gradient from it
        const palettes = <?= json_encode(THEME_PRESETS, JSON_HEX_TAG | JSON_UNESCAPED_UNICODE) ?>;
        const darker = (hex, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.substr(i, 2), 16) * (1 - k)).toString(16).padStart(2, '0')).join('');
        const syncHero = (light, accent) => {
          form.theme_bg_c1.value = accent;
          form.theme_bg_c2.value = light;
          form.theme_bg_c3.value = darker(light, 0.45);
          form.theme_bg_type.value = 'radial';
          bgPreset.value = 'custom';
        };
        const changed = () => form.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelectorAll('.swatch').forEach((btn) => btn.addEventListener('click', () => {
          const p = palettes[btn.dataset.preset];
          if (!p) return;
          form.theme_preset.value = btn.dataset.preset;
          form.theme_primary.value = p.light;
          form.theme_accent.value = p.accent;
          syncHero(p.light, p.accent);
          document.querySelectorAll('.swatch').forEach((other) => other.setAttribute('aria-pressed', String(other === btn)));
          changed();
        }));
        form.theme_preset.addEventListener('change', () => {
          const p = palettes[form.theme_preset.value];
          if (!p) return;
          form.theme_primary.value = p.light;
          form.theme_accent.value = p.accent;
          syncHero(p.light, p.accent);
          document.querySelectorAll('.swatch').forEach((other) => other.setAttribute('aria-pressed', String(other.dataset.preset === form.theme_preset.value)));
          changed();
        });
        // Custom colours: the hero follows them too
        const customColour = () => {
          form.theme_preset.value = 'custom';
          syncHero(form.theme_primary.value, form.theme_accent.value);
          document.querySelectorAll('.swatch').forEach((other) => other.setAttribute('aria-pressed', 'false'));
          changed();
        };
        form.theme_primary.addEventListener('input', customColour);
        form.theme_accent.addEventListener('input', customColour);
        form.theme_bg_angle.addEventListener('input', () => { document.getElementById('t-bg-angle-out').textContent = form.theme_bg_angle.value; });
        form.theme_bg_x.addEventListener('input', () => { document.getElementById('t-bg-x-out').textContent = form.theme_bg_x.value; });
        form.theme_bg_y.addEventListener('input', () => { document.getElementById('t-bg-y-out').textContent = form.theme_bg_y.value; });
        bgFile.addEventListener('change', () => { bgClear.checked = false; });
        bgClear.addEventListener('change', () => { if (bgClear.checked) bgFile.value = ''; });
        const update = () => {
          const body = new FormData(form);
          body.set('action', 'theme_draft');
          body.set('theme_motion', form.theme_motion.checked ? 'on' : 'off');
          body.set('theme_glass', form.theme_glass.checked ? 'on' : 'off');
          body.set('theme_bg_clear', bgClear.checked ? '1' : '');
          fetch('index.php?t=theme', { method: 'POST', body, headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' })
            .then((r) => r.json().then((data) => ({ ok: r.ok, data })).catch(() => ({ ok: false, data: {} })))
            .then(({ ok, data }) => {
              if (!ok) { warnings.hidden = false; warnings.textContent = data.error || ADMIN_T.previewFailed; return; }
              frame.src = '../index.php?preview=' + data.token;
              open.href = '../index.php?preview=' + data.token;
              warnings.hidden = data.warnings.length === 0;
              warnings.textContent = data.warnings.join(' ');
              // The uploaded image is now part of the draft; clear the picker so the next change does not upload it again
              bgImage.value = data.bg_image;
              bgFile.value = '';
              bgClear.checked = false;
              heroMini.style.setProperty('--hero-bg', data.hero);
            })
            .catch(() => { warnings.hidden = false; warnings.textContent = ADMIN_T.previewFailed; });
        };
        form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(update, 350); });
        form.addEventListener('change', () => { clearTimeout(timer); timer = setTimeout(update, 0); });
        // Desktop fills the preview column; phone is a centred 390px frame. The pressed button shows which one is active.
        const sizeButtons = document.querySelectorAll('[data-width]');
        sizeButtons.forEach((btn) => btn.addEventListener('click', () => {
          frame.classList.toggle('phone', btn.dataset.width !== '100%');
          sizeButtons.forEach((other) => other.setAttribute('aria-pressed', String(other === btn)));
        }));
        update();
      })();
    </script>
  <?php elseif ($tab === 'password'): ?>
    <?php if (isset($_GET['changed'])): ?><div class="msg"><?= e(t('password.changed')) ?></div><?php endif; ?>
    <?php $ssl = ssl_days_left(preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? ''))); ?>
    <h2><?= e(t('ssl.heading')) ?></h2>
    <?php if ($ssl): ?>
      <p class="<?= $ssl['days'] < 30 ? 'msg' : 'muted' ?>"><?= e(t('ssl.left', ['days' => $ssl['days']])) ?> <span dir="ltr">(<?= e($ssl['expires']) ?>)</span></p>
    <?php else: ?>
      <p class="muted"><?= e(t('ssl.unknown')) ?></p>
    <?php endif; ?>
    <form method="post" autocomplete="off">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="password">
      <h2><?= e(t('password.heading')) ?></h2>
      <label for="pw-current"><?= e(t('password.current')) ?></label>
      <input id="pw-current" type="password" name="current" autocomplete="current-password" required>
      <label for="pw-new"><?= e(t('password.new')) ?></label>
      <input id="pw-new" type="password" name="new" autocomplete="new-password" minlength="12" required>
      <label for="pw-repeat"><?= e(t('password.repeat')) ?></label>
      <input id="pw-repeat" type="password" name="repeat" autocomplete="new-password" minlength="12" required>
      <p><button type="submit"><?= e(t('password.submit')) ?></button></p>
    </form>
    <?php if (isset($_GET['renamed'])): ?><div class="msg"><?= e(t('password.username_changed')) ?></div><?php endif; ?>
    <form method="post" autocomplete="off">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="username">
      <h2><?= e(t('password.username_heading')) ?></h2>
      <p class="muted"><?= e(t('password.current_username')) ?> <strong><?= e(admin_account($config)['username']) ?></strong></p>
      <label for="us-new"><?= e(t('password.new_username')) ?></label>
      <input id="us-new" name="username" pattern="[A-Za-z0-9._-]{3,40}" dir="ltr" required>
      <label for="us-current"><?= e(t('password.current')) ?></label>
      <input id="us-current" type="password" name="current" autocomplete="current-password" required>
      <p><button type="submit"><?= e(t('password.username_submit')) ?></button></p>
    </form>
    <?php
    $tfaAccount = admin_account($config);
    $tfaSetup = (string) ($_SESSION['tfa_setup'] ?? '');
    $tfaCodes = $_SESSION['tfa_show_codes'] ?? null;
    unset($_SESSION['tfa_show_codes']);
    ?>
    <section id="tfa" class="tfa">
      <h2><?= e(t('tfa.heading')) ?></h2>
      <?php if (($_GET['tfa'] ?? '') === 'off'): ?><div class="msg"><?= e(t('tfa.turned_off')) ?></div><?php endif; ?>
      <?php if (is_array($tfaCodes)): ?>
        <div class="msg"><?= e(t(($_GET['tfa'] ?? '') === 'codes' ? 'tfa.new_codes' : 'tfa.turned_on')) ?></div>
        <p><strong><?= e(t('tfa.codes_save')) ?></strong></p>
        <pre class="tfa-codes" dir="ltr"><?= e(implode("\n", $tfaCodes)) ?></pre>
      <?php endif; ?>
      <?php if ($tfaAccount['totp_secret'] !== ''): ?>
        <p class="muted"><?= e(t('tfa.status_on', ['n' => count($tfaAccount['recovery'])])) ?></p>
        <?php if (is_file(DATA_DIR . '/2fa-off')): ?><div class="msg err"><?= e(t('tfa.escape_active')) ?></div><?php endif; ?>
        <form method="post" autocomplete="off">
          <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
          <label for="tfa-pw"><?= e(t('password.current')) ?></label>
          <input id="tfa-pw" type="password" name="current" autocomplete="current-password" required>
          <label for="tfa-code"><?= e(t('tfa.code_or_recovery')) ?></label>
          <input id="tfa-code" name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" maxlength="16" required>
          <p><button type="submit" name="action" value="tfa_codes"><?= e(t('tfa.regen')) ?></button> <button type="submit" name="action" value="tfa_disable" class="ghost"><?= e(t('tfa.disable')) ?></button></p>
        </form>
      <?php elseif ($tfaSetup !== ''): ?>
        <?php $tfaUri = 'otpauth://totp/' . rawurlencode('parsabanitaba.ir:' . $tfaAccount['username']) . '?secret=' . $tfaSetup . '&issuer=' . rawurlencode('parsabanitaba.ir') . '&digits=6&period=30'; ?>
        <p><?= e(t('tfa.step1')) ?></p>
        <div class="tfa-qr" id="tfa-qr" data-uri="<?= e($tfaUri) ?>"></div>
        <p class="muted"><?= e(t('tfa.manual')) ?> <code dir="ltr" class="tfa-key"><?= e(trim(chunk_split($tfaSetup, 4, ' '))) ?></code></p>
        <form method="post" autocomplete="off">
          <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
          <input type="hidden" name="action" value="tfa_enable">
          <label for="tfa-new"><?= e(t('tfa.step2')) ?></label>
          <input id="tfa-new" name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" maxlength="8" required>
          <p><button type="submit"><?= e(t('tfa.enable')) ?></button></p>
        </form>
        <script src="qrcode.js"></script>
        <script>
          (() => {
            const box = document.getElementById('tfa-qr');
            if (!box || typeof qrcode !== 'function') return;
            const qr = qrcode(0, 'M');
            qr.addData(box.dataset.uri);
            qr.make();
            box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 4, scalable: true });
          })();
        </script>
      <?php else: ?>
        <p class="muted"><?= e(t('tfa.intro')) ?></p>
        <form method="post">
          <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
          <input type="hidden" name="action" value="tfa_start">
          <p><button type="submit"><?= e(t('tfa.start')) ?></button></p>
        </form>
      <?php endif; ?>
    </section>
  <?php elseif ($tab === 'profile'): ?>
    <div class="split">
    <form method="post" enctype="multipart/form-data">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="profile">
      <?php foreach (PROFILE_FIELDS as $field): ?>
        <label for="p-<?= $field ?>"><?= e(label($field)) ?></label>
        <?php if (in_array($field, ['skills', 'skills_fa'], true)): ?>
          <div class="skill-editor" data-source="p-<?= $field ?>" data-labels="<?= e(json_encode(['name' => t('skills.name'), 'icon' => t('skills.icon'), 'parent' => t('skills.parent'), 'none' => t('skills.none'), 'remove' => t('skills.remove'), 'up' => t('skills.up'), 'down' => t('skills.down'), 'logo' => t('skills.logo'), 'logoRemove' => t('skills.logo_remove'), 'logoSize' => t('skills.logo_size'), 'logoInvert' => t('skills.logo_invert')], JSON_UNESCAPED_UNICODE)) ?>" data-logos="<?= e((string) ($profile['skill_logos'] ?? '{}')) ?>" data-logo-opts="<?= e((string) ($profile['skill_logo_opts'] ?? '{}')) ?>">
            <p class="muted"><?= e(t('skills.hint')) ?></p>
            <div class="se-rows"></div>
            <p><button type="button" class="se-add"><?= e(t('skills.add')) ?></button></p>
          </div>
          <textarea id="p-<?= $field ?>" name="<?= $field ?>"><?= e($profile[$field] ?? '') ?></textarea>
        <?php elseif (in_array($field, PROFILE_LONG, true)): ?>
          <textarea id="p-<?= $field ?>" name="<?= $field ?>"><?= e($profile[$field] ?? '') ?></textarea>
        <?php else: ?>
          <input id="p-<?= $field ?>" name="<?= $field ?>"<?= ltr_attr($field) ?> value="<?= e($profile[$field] ?? '') ?>">
        <?php endif; ?>
      <?php endforeach; ?>
      <fieldset>
        <legend><?= e(t('profile.sections')) ?></legend>
        <?php foreach (SECTION_SWITCHES as $switch => $title): ?>
          <label class="check"><input type="checkbox" name="<?= $switch ?>" <?= ($profile[$switch] ?? '1') !== '0' ? 'checked' : '' ?>> <?= e(t('section.' . $switch)) ?></label>
        <?php endforeach; ?>
      </fieldset>
      <?php foreach (['cv_fa' => 'profile.cv_fa', 'cv_en' => 'profile.cv_en'] as $cvKey => $cvLabel): $cvPath = cv_path($profile, substr($cvKey, 3)); ?>
      <label for="<?= $cvKey ?>"><?= e(t($cvLabel)) ?></label>
      <input id="<?= $cvKey ?>" class="cv-input" type="file" name="file_<?= $cvKey ?>" accept="application/pdf,.pdf">
      <p class="muted"><?= e(t('profile.current_cv')) ?> <a href="../<?= e($cvPath) ?>" target="_blank"><?= e(t('common.open')) ?></a></p>
      <?php endforeach; ?>
      <label for="photo"><?= e(t('profile.photo')) ?></label>
      <input id="photo" type="file" name="file_photo" accept="image/png,image/webp,.png,.webp">
      <p class="muted"><?= e(t('profile.current_photo')) ?> <?= !empty($profile['hero_photo']) ? '<a href="../' . e($profile['hero_photo']) . '" target="_blank">' . e(t('common.open')) . '</a>' : e(t('common.built_in')) ?></p>
      <p class="savebar"><button type="submit"><?= e(t('profile.save')) ?></button> <a class="button" href="../index.php" target="_blank"><?= e(t('profile.preview_saved')) ?></a></p>
    </form>
    <aside class="preview" aria-label="Live preview">
      <h3><?= e(t('profile.live')) ?></h3>
      <p class="muted"><?= e(t('profile.live_help')) ?></p>
      <div class="pv-card">
        <p class="pv-pill" id="pv-headline"><?= e($profile['headline'] ?? '') ?></p>
        <h4 id="pv-name"><?= e($profile['name'] ?? '') ?></h4>
        <p class="pv-about" id="pv-about"><?= nl2br(e($profile['about'] ?? '')) ?></p>
        <p class="pv-photo"><img id="pv-photo" alt="" hidden></p>
      </div>
      <div class="pv-card" dir="rtl">
        <p class="pv-pill" id="pv-headline-fa"><?= e($profile['headline_fa'] ?? '') ?></p>
        <h4 id="pv-name-fa"><?= e($profile['name_fa'] ?? '') ?></h4>
        <p class="pv-about" id="pv-about-fa"><?= nl2br(e($profile['about_fa'] ?? '')) ?></p>
      </div>
      <p class="muted" id="pv-file"></p>
    </aside>
    </div>
    <script>
      // Skills editor: each row is name, icon key and parent. It writes the same "name | icon | parent:Name" lines the page reads, into the textarea that is saved
      (function () {
        document.querySelectorAll('.skill-editor').forEach((box) => {
          const ta = document.getElementById(box.dataset.source);
          const rowsBox = box.querySelector('.se-rows');
          const L = JSON.parse(box.dataset.labels);
          if (!ta || !rowsBox) return;
          const parse = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
            const parts = line.split('|').map((x) => x.trim());
            let parent = '';
            parts.slice(2).forEach((flag) => { if (/^parent:/i.test(flag)) parent = flag.slice(7).trim(); });
            return { name: parts[0], icon: (parts[1] || ''), parent };
          }).filter((r) => r.name);
          const logos = JSON.parse(box.dataset.logos || '{}') || {};
          const logoOpts = JSON.parse(box.dataset.logoOpts || '{}') || {};
          let nextKey = 0;
          // Row keys carry the editor's field name, so the two language editors never post the same file field
          let rows = parse(ta.value).map((r) => Object.assign(r, { key: box.dataset.source + '-' + nextKey++ }));
          const commit = () => {
            ta.value = rows.filter((r) => r.name.trim()).map((r) => {
              const name = r.name.trim(), icon = r.icon.trim(), parent = r.parent.trim();
              if (!icon && !parent) return name;
              return name + ' | ' + icon + (parent ? ' | parent:' + parent : '');
            }).join('\n');
          };
          const names = () => [...new Set(rows.map((r) => r.name.trim()).filter(Boolean))];
          const render = () => {
            rowsBox.innerHTML = '';
            rows.forEach((row, i) => {
              const el = document.createElement('div');
              el.className = 'se-row';
              const k = row.key;
              el.innerHTML = '<input type="text" aria-label="' + L.name + '" class="se-name"><input type="text" aria-label="' + L.icon + '" class="se-icon" dir="ltr"><select aria-label="' + L.parent + '" class="se-parent"></select><span class="se-actions"><button type="button" class="se-up" aria-label="' + L.up + '">▲</button><button type="button" class="se-down" aria-label="' + L.down + '">▼</button><button type="button" class="danger se-remove"></button></span>'
                + '<div class="se-logo"><img class="se-preview" alt="" width="30" height="30" hidden><input type="file" class="se-file" accept=".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg" aria-label="' + L.logo + '" name="skill_logo_file_' + k + '"><label class="check se-clear-wrap" hidden><input type="checkbox" class="se-clear" name="skill_logo_clear_' + k + '"> ' + L.logoRemove + '</label><label class="se-opt" hidden>' + L.logoSize + ' <input type="number" class="se-size" min="60" max="140" step="1" value="100" name="skill_logo_size_' + k + '"> %</label><label class="check se-opt" hidden><input type="checkbox" class="se-invert" name="skill_logo_invert_' + k + '"> ' + L.logoInvert + '</label><input type="hidden" class="se-logo-name" name="skill_logo_name_' + k + '"></div>';
              const logoName = el.querySelector('.se-logo-name'), preview = el.querySelector('.se-preview');
              const clearWrap = el.querySelector('.se-clear-wrap');
              const sizeIn = el.querySelector('.se-size'), invertIn = el.querySelector('.se-invert');
              const optWraps = el.querySelectorAll('.se-opt');
              const showLogo = () => {
                const id = (row.name || '').trim().toLowerCase();
                const path = logos[id] || '';
                const opts = logoOpts[id] || {};
                logoName.value = row.name.trim();
                preview.hidden = !path;
                if (path) preview.src = '../' + path;
                clearWrap.hidden = !path;
                optWraps.forEach((w) => { w.hidden = !path; });
                sizeIn.value = opts.size || 100;
                invertIn.checked = !!opts.invert;
              };
              const nameIn = el.querySelector('.se-name'), iconIn = el.querySelector('.se-icon');
              const sel = el.querySelector('.se-parent'), del = el.querySelector('.se-remove');
              nameIn.value = row.name; iconIn.value = row.icon; del.textContent = L.remove;
              // Up and down move the row past its nearest sibling (same parent), so a sub-skill stays under its parent
              const siblingAt = (dir) => { for (let j = i + dir; j >= 0 && j < rows.length; j += dir) { if (rows[j].parent.trim() === row.parent.trim()) return j; } return -1; };
              const up = el.querySelector('.se-up'), down = el.querySelector('.se-down');
              up.disabled = siblingAt(-1) < 0; down.disabled = siblingAt(1) < 0;
              const move = (dir) => { const j = siblingAt(dir); if (j < 0) return; [rows[i], rows[j]] = [rows[j], rows[i]]; commit(); render(); };
              up.addEventListener('click', () => move(-1));
              down.addEventListener('click', () => move(1));
              nameIn.addEventListener('input', () => {
                const old = row.name.trim(), now = nameIn.value;
                rows.forEach((r) => { if (old && r.parent === old) r.parent = now; });
                row.name = now; commit(); refreshSelects(); showLogo();
              });
              iconIn.addEventListener('input', () => { row.icon = iconIn.value; commit(); });
              sel.addEventListener('change', () => { row.parent = sel.value; commit(); });
              del.addEventListener('click', () => { rows.splice(i, 1); commit(); render(); });
              rowsBox.appendChild(el);
            showLogo();
            });
            refreshSelects();
          };
          const refreshSelects = () => {
            const list = names();
            rowsBox.querySelectorAll('.se-row').forEach((el, i) => {
              const sel = el.querySelector('.se-parent'), row = rows[i];
              const options = [['', L.none]].concat(list.filter((n) => n !== row.name.trim()).map((n) => [n, n]));
              if (row.parent && !options.some((o) => o[0] === row.parent)) options.push([row.parent, row.parent]);
              sel.innerHTML = '';
              options.forEach(([value, text]) => { const o = document.createElement('option'); o.value = value; o.textContent = text; if (value === row.parent) o.selected = true; sel.appendChild(o); });
            });
          };
          const addBtn = box.querySelector('.se-add');
          addBtn.addEventListener('click', () => {
            rows.push({ name: '', icon: '', parent: '', key: box.dataset.source + '-' + nextKey++ });
            commit(); render();
            const last = rowsBox.querySelector('.se-row:last-child .se-name');
            if (last) last.focus();
          });
          ta.hidden = true;
          commit();
          render();
        });
      })();
    </script>
    <script>
      // Live preview of the profile text and the chosen photo, before anything is uploaded
      (function () {
        const pairs = { 'p-name': 'pv-name', 'p-name_fa': 'pv-name-fa', 'p-headline': 'pv-headline', 'p-headline_fa': 'pv-headline-fa' };
        Object.keys(pairs).forEach((id) => {
          const input = document.getElementById(id), target = document.getElementById(pairs[id]);
          if (input && target) input.addEventListener('input', () => { target.textContent = input.value; });
        });
        const about = document.getElementById('p-about'), aboutOut = document.getElementById('pv-about');
        if (about && aboutOut) about.addEventListener('input', () => { aboutOut.textContent = about.value; });
        const aboutFa = document.getElementById('p-about_fa'), aboutFaOut = document.getElementById('pv-about-fa');
        if (aboutFa && aboutFaOut) aboutFa.addEventListener('input', () => { aboutFaOut.textContent = aboutFa.value; });
        const photo = document.getElementById('photo'), img = document.getElementById('pv-photo'), file = document.getElementById('pv-file');
        if (photo) photo.addEventListener('change', () => {
          const f = photo.files[0];
          if (!f) { img.hidden = true; file.textContent = ''; return; }
          img.src = URL.createObjectURL(f); img.hidden = false;
          file.textContent = f.name + ' · ' + Math.round(f.size / 1024) + ' ' + ADMIN_T.kb + ' (' + ADMIN_T.photo + ')';
        });
        document.querySelectorAll('.cv-input').forEach((cv) => cv.addEventListener('change', () => {
          const f = cv.files[0];
          file.textContent = f ? ADMIN_T.cv + ' ' + f.name + ' · ' + Math.round(f.size / 1024) + ' ' + ADMIN_T.kb : '';
        }));
      })();
    </script>
  <?php elseif ($tab === 'info'): ?>
    <?php
    $hi = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'host_info'")->fetchColumn() ?: '{}'), true) ?: [];
    $hv = fn(string $k) => (string) ($hi[$k] ?? '');
    $host = preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? ''));
    $domain = $hv('domain') !== '' ? $hv('domain') : preg_replace('/^www\./', '', $host);
    $ssl = $host !== '' && !in_array($host, ['localhost', '127.0.0.1'], true) ? ssl_days_left($host) : null;
    $st = server_stats($pdo);
    [$siteBytes, $siteParts, $siteFiles] = site_usage();
    $dbFile = DATA_DIR . '/site.db';
    $dbBytes = is_file($dbFile) ? (int) filesize($dbFile) : 0;
    $quota = $hv('storage') !== '' ? parse_size($hv('storage')) : null;
    // Renewal cards: SSL read from the server (or typed), domain and hosting typed by hand
    $renewals = [
        ['ssl', $ssl ? $ssl['expires'] : $hv('ssl_expires'), $ssl ? t('info.auto') : t('info.manual')],
        ['domain', $hv('domain_expires'), $domain],
        ['host', $hv('host_expires'), trim($hv('provider') . ' ' . $hv('plan'))],
    ];
    $pct = fn(float $used, float $all) => $all > 0 ? max(0, min(100, (int) round($used * 100 / $all))) : 0;
    ?>
    <h2><?= e(t('info.heading')) ?></h2>
    <p class="muted"><?= e(t('info.hint')) ?></p>

    <div class="info-grid info-renew">
      <?php foreach ($renewals as [$key, $date, $sub]): $d = days_until((string) $date); $cls = $d === null ? 'unk' : ($d < 0 ? 'bad' : ($d <= 30 ? 'warn' : 'ok')); ?>
        <div class="card stat <?= $cls ?>">
          <span class="stat-label"><?= e(t('info.renew_' . $key)) ?></span>
          <?php if ($d === null): ?>
            <span class="stat-big">—</span>
            <span class="muted"><?= e(t('info.no_date')) ?></span>
          <?php else: ?>
            <span class="stat-big"><?= e($d < 0 ? t('info.expired') : t('info.days', ['n' => (string) $d])) ?></span>
            <span class="muted"><span dir="ltr"><?= e((string) $date) ?></span><?php if ($j = jalali((string) $date)): ?> · <?= e($j) ?><?php endif; ?></span>
          <?php endif; ?>
          <?php if ($sub !== ''): ?><span class="muted stat-sub"><bdi><?= e($sub) ?></bdi></span><?php endif; ?>
        </div>
      <?php endforeach; ?>
    </div>

    <h3><?= e(t('info.resources')) ?></h3>
    <div class="info-grid">
      <div class="card stat">
        <span class="stat-label"><?= e(t('info.storage')) ?></span>
        <span class="stat-big" dir="ltr"><?= human_size($siteBytes) ?><?php if ($quota): ?> <small>/ <?= human_size($quota) ?></small><?php endif; ?></span>
        <?php if ($quota): ?><span class="bar"><i style="width: <?= $pct($siteBytes, $quota) ?>%"></i></span><span class="muted"><?= e(t('info.used_pct', ['p' => (string) $pct($siteBytes, $quota)])) ?></span><?php endif; ?>
        <span class="muted"><?= t_ltr('info.site_files', ['n' => number_format($siteFiles)]) ?></span>
      </div>
      <div class="card stat">
        <span class="stat-label"><?= e(t('info.ram')) ?></span>
        <?php if ($hv('ram') !== ''): ?><span class="stat-big" dir="auto"><?= e($hv('ram')) ?></span><span class="muted"><?= e(t('info.plan_value')) ?></span><?php endif; ?>
        <?php if (!empty($st['mem_limit'])): ?><span class="muted" dir="auto"><?= e(t('info.account_limit')) ?>: <span dir="ltr"><?= human_size($st['mem_limit']) ?></span></span><?php endif; ?>
        <?php if (!empty($st['mem_total'])): ?>
          <?php if ($hv('ram') === ''): ?><span class="stat-big" dir="ltr"><?= human_size($st['mem_total']) ?></span><?php endif; ?>
          <span class="muted"><?= t_ltr('info.server_mem', ['total' => human_size($st['mem_total']), 'free' => human_size((int) ($st['mem_avail'] ?? 0))]) ?></span>
        <?php elseif ($hv('ram') === ''): ?><span class="stat-big">—</span><span class="muted"><?= e(t('info.hidden')) ?></span><?php endif; ?>
      </div>
      <div class="card stat">
        <span class="stat-label"><?= e(t('info.cpu')) ?></span>
        <?php if ($hv('cores') !== ''): ?><span class="stat-big" dir="auto"><?= e($hv('cores')) ?></span><span class="muted"><?= e(t('info.plan_value')) ?></span><?php endif; ?>
        <?php if (!empty($st['cpu_limit'])): ?><span class="muted"><?= e(t('info.account_limit')) ?>: <?= e((string) $st['cpu_limit']) ?></span><?php endif; ?>
        <?php if (!empty($st['cores'])): ?>
          <?php if ($hv('cores') === ''): ?><span class="stat-big"><?= (int) $st['cores'] ?></span><?php endif; ?>
          <span class="muted"><?= e(t('info.server_cores', ['n' => (string) $st['cores']])) ?></span>
        <?php elseif ($hv('cores') === ''): ?><span class="stat-big">—</span><span class="muted"><?= e(t('info.hidden')) ?></span><?php endif; ?>
        <?php if (!empty($st['cpu_model'])): ?><span class="muted" dir="ltr"><?= e($st['cpu_model']) ?></span><?php endif; ?>
        <?php if (!empty($st['load'])): ?><span class="muted"><?= e(t('info.load')) ?>: <span dir="ltr" class="nowrap"><?= e(implode(' · ', $st['load'])) ?></span></span><?php endif; ?>
      </div>
      <div class="card stat">
        <span class="stat-label"><?= e(t('info.disk')) ?></span>
        <?php if (!empty($st['disk_total'])): $usedDisk = $st['disk_total'] - (int) ($st['disk_free'] ?? 0); ?>
          <span class="stat-big" dir="ltr"><?= human_size((int) ($st['disk_free'] ?? 0)) ?></span>
          <span class="bar"><i style="width: <?= $pct($usedDisk, $st['disk_total']) ?>%"></i></span>
          <span class="muted"><?= t_ltr('info.disk_free', ['total' => human_size($st['disk_total'])]) ?></span>
        <?php else: ?><span class="stat-big">—</span><span class="muted"><?= e(t('info.hidden')) ?></span><?php endif; ?>
      </div>
    </div>

    <div class="split info-split">
      <div class="card">
        <h3><?= e(t('info.breakdown')) ?></h3>
        <?php foreach (array_slice($siteParts, 0, 10, true) as $part => $bytes): ?>
          <div class="info-row"><span dir="ltr"><?= e($part) ?></span><span class="bar"><i style="width: <?= $pct($bytes, max(1, $siteBytes)) ?>%"></i></span><b dir="ltr"><?= human_size($bytes) ?></b></div>
        <?php endforeach; ?>
        <div class="info-row"><span><?= e(t('info.database')) ?></span><span></span><b dir="ltr"><?= human_size($dbBytes) ?></b></div>
        <h3><?= e(t('info.server')) ?></h3>
        <dl class="info-dl">
          <dt><?= e(t('info.domain')) ?></dt><dd dir="ltr"><?= e($domain) ?></dd>
          <?php if ($st['ip'] !== ''): ?><dt>IP</dt><dd dir="ltr"><?= e($st['ip']) ?></dd><?php endif; ?>
          <dt>PHP</dt><dd dir="ltr"><?= e($st['php']) ?></dd>
          <dt>SQLite</dt><dd dir="ltr"><?= e($st['sqlite']) ?></dd>
          <?php if ($st['software'] !== ''): ?><dt><?= e(t('info.webserver')) ?></dt><dd dir="ltr"><?= e($st['software']) ?></dd><?php endif; ?>
          <dt><?= e(t('info.os')) ?></dt><dd dir="ltr"><?= e($st['os']) ?></dd>
          <?php if (isset($st['uptime_days'])): ?><dt><?= e(t('info.uptime')) ?></dt><dd><?= e(t('info.days', ['n' => (string) $st['uptime_days']])) ?></dd><?php endif; ?>
          <?php foreach ($st['php_limits'] as $k => $v): ?><dt dir="ltr"><?= e($k) ?></dt><dd dir="ltr"><?= e((string) $v) ?></dd><?php endforeach; ?>
        </dl>
      </div>

      <form method="post" class="card">
        <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
        <input type="hidden" name="action" value="backup">
        <h3><?= e(t('backup.heading')) ?></h3>
        <p class="muted"><?= e(t('backup.hint')) ?></p>
        <p><button type="submit" class="primary"><?= e(t('backup.button')) ?></button></p>
      </form>

      <form method="post" class="card" autocomplete="off">
        <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
        <input type="hidden" name="action" value="host_info">
        <h3><?= e(t('info.manual_heading')) ?></h3>
        <p class="muted"><?= e(t('info.manual_hint')) ?></p>
        <div class="info-form">
          <?php foreach (HOST_INFO_FIELDS as $field => $kind): ?>
            <label class="<?= $kind === 'notes' ? 'wide' : '' ?>"><span><?= e(t('info.f_' . $field)) ?></span>
              <?php if ($kind === 'notes'): ?>
                <textarea name="<?= $field ?>" rows="3"><?= e($hv($field)) ?></textarea>
              <?php else: ?>
                <input name="<?= $field ?>" type="<?= $kind === 'date' ? 'date' : 'text' ?>" value="<?= e($hv($field)) ?>" placeholder="<?= e(t('info.p_' . $field)) ?>"<?= $kind === 'date' || in_array($field, ['domain', 'ram', 'storage', 'bandwidth'], true) ? ' dir="ltr"' : '' ?>>
              <?php endif; ?>
            </label>
          <?php endforeach; ?>
        </div>
        <p><button type="submit" class="primary"><?= e(t('common.save')) ?></button></p>
      </form>
    </div>

  <?php elseif ($tab === 'library'): ?>
    <?php $library = site_library(); $usage = library_usage($pdo); $total = 0; $count = 0;
      foreach ($library as $list) { foreach ($list as $f) { $total += $f[1]; $count++; } } ?>
    <h2><?= e(t('library.heading')) ?></h2>
    <p class="muted"><?= e(t('library.hint', ['count' => (string) $count, 'size' => human_size($total)])) ?></p>
    <input type="search" class="lib-search" placeholder="<?= e(t('library.search')) ?>" aria-label="<?= e(t('library.search')) ?>">
    <?php foreach ($library as $group => $list): $groupSize = array_sum(array_column($list, 1)); ?>
      <details class="card lib-group" open>
        <summary><strong dir="ltr"><?= e($group) ?></strong> <span class="muted"><?= count($list) ?> · <?= human_size($groupSize) ?></span></summary>
        <ul class="lib-list">
          <?php foreach ($list as [$path, $size, $mtime]): $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION)); $isImg = in_array($ext, ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'], true); ?>
            <li class="lib-item" data-q="<?= e(strtolower($path . ' ' . implode(' ', $usage[$path] ?? []))) ?>">
              <span class="lib-thumb"><?php if ($isImg): ?><img src="../<?= e($path) ?>" alt="" loading="lazy"><?php else: ?><span class="lib-ext"><?= e(strtoupper($ext ?: '?')) ?></span><?php endif; ?></span>
              <span class="lib-info">
                <span class="lib-name" dir="ltr"><?= e(basename($path)) ?></span>
                <span class="muted" dir="ltr"><?= human_size($size) ?> · <?= date('Y-m-d', $mtime) ?></span>
                <?php if (!empty($usage[$path])): ?><span class="lib-use"><?= e(implode(' · ', array_unique($usage[$path]))) ?></span><?php elseif ($group === 'uploads'): ?><span class="lib-use lib-unused"><?= e(t('library.unused')) ?></span><?php endif; ?>
              </span>
              <span class="lib-acts">
                <a class="button" href="../<?= e($path) ?>" target="_blank" rel="noopener"><?= e(t('common.open')) ?></a>
                <a class="button primary" href="../<?= e($path) ?>" download="<?= e(basename($path)) ?>"><?= e(t('library.download')) ?></a>
              </span>
            </li>
          <?php endforeach; ?>
        </ul>
      </details>
    <?php endforeach; ?>
    <script>
      // Filter the list by name or by what the file is used for
      (() => {
        const box = document.querySelector('.lib-search');
        box.addEventListener('input', () => {
          const q = box.value.trim().toLowerCase();
          document.querySelectorAll('.lib-item').forEach((li) => { li.hidden = q !== '' && !li.dataset.q.includes(q); });
        });
      })();
    </script>

  <?php elseif ($tab === 'files'): ?>
    <?php
      $folders = $pdo->query('SELECT * FROM folders ORDER BY sort, id')->fetchAll();
      $files = $pdo->query('SELECT * FROM files ORDER BY folder_id, sort, id')->fetchAll();
      // Full path of each folder, e.g. "Papers / 2025"
      $paths = [];
      $pathOf = function (?int $id) use (&$pathOf, &$paths, $folders): string {
          if ($id === null) return '';
          if (isset($paths[$id])) return $paths[$id];
          foreach ($folders as $f) {
              if ((int) $f['id'] === $id) {
                  $parent = $f['parent_id'] === null ? null : (int) $f['parent_id'];
                  $prefix = $parent === null ? '' : $pathOf($parent) . ' / ';
                  return $paths[$id] = $prefix . $f['name'];
              }
          }
          return '';
      };
      foreach ($folders as $f) { $pathOf((int) $f['id']); }
    ?>
    <h2><?= e(t('files.heading')) ?></h2>
    <p class="muted"><?= e(t('files.help')) ?></p>

    <form method="post">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="folder_create">
      <h3><?= e(t('files.new_folder')) ?></h3>
      <label for="fc-name"><?= e(t('files.name')) ?></label>
      <input id="fc-name" name="name" required maxlength="120">
      <label for="fc-parent"><?= e(t('files.inside')) ?></label>
      <select id="fc-parent" name="parent_id">
        <option value=""><?= e(t('files.root')) ?></option>
        <?php foreach ($folders as $f): ?><option value="<?= (int) $f['id'] ?>"><?= e($paths[(int) $f['id']]) ?></option><?php endforeach; ?>
      </select>
      <p><button type="submit"><?= e(t('files.create_folder')) ?></button></p>
    </form>

    <form method="post" enctype="multipart/form-data">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="file_upload">
      <h3><?= e(t('files.upload_heading')) ?></h3>
      <label for="fu-folder"><?= e(t('files.folder')) ?></label>
      <select id="fu-folder" name="folder_id">
        <option value=""><?= e(t('files.root')) ?></option>
        <?php foreach ($folders as $f): ?><option value="<?= (int) $f['id'] ?>"><?= e($paths[(int) $f['id']]) ?></option><?php endforeach; ?>
      </select>
      <label for="fu-file"><?= e(t('files.file')) ?></label>
      <input id="fu-file" type="file" name="file_upload" required>
      <label for="fu-preview"><?= e(t('files.pdf_preview')) ?></label>
      <input id="fu-preview" type="file" name="file_preview" accept=".pdf">
      <p><button type="submit"><?= e(t('common.upload')) ?></button></p>
    </form>

    <div class="card">
      <h3><?= e(t('files.folders')) ?></h3>
      <?php foreach ($folders as $f): ?>
        <div class="row">
          <span><?= e($paths[(int) $f['id']]) ?>/</span>
          <span>
            <form method="post" class="inline">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="rename"><input type="hidden" name="kind" value="folder"><input type="hidden" name="id" value="<?= (int) $f['id'] ?>">
              <input name="name" value="<?= e($f['name']) ?>" maxlength="120" aria-label="<?= e(t('files.folder_name')) ?>" class="inline-input">
              <button type="submit"><?= e(t('common.rename')) ?></button>
            </form>
            <form method="post" class="inline" onsubmit="return confirm('<?= e(t('files.delete_folder')) ?>')">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="delete_folder"><input type="hidden" name="id" value="<?= (int) $f['id'] ?>">
              <button class="danger" type="submit"><?= e(t('common.delete')) ?></button>
            </form>
          </span>
        </div>
      <?php endforeach; ?>
      <?php if (!$folders): ?><p class="muted"><?= e(t('files.no_folders')) ?></p><?php endif; ?>
    </div>

    <div class="card">
      <h3><?= e(t('files.files')) ?></h3>
      <?php foreach ($files as $fl): ?>
        <div class="row">
          <span>
            <?= e($fl['folder_id'] ? ($paths[(int) $fl['folder_id']] . ' / ') : '') ?><?= e($fl['name']) ?>
            <span class="muted"><?= e(strtoupper($fl['ext'])) ?><?= $fl['preview'] ? ' ' . t('common.with_preview') : '' ?></span>
          </span>
          <span>
            <form method="post" class="inline">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="rename"><input type="hidden" name="kind" value="file"><input type="hidden" name="id" value="<?= (int) $fl['id'] ?>">
              <input name="name" value="<?= e($fl['name']) ?>" maxlength="120" aria-label="<?= e(t('files.file_name')) ?>" class="inline-input">
              <button type="submit"><?= e(t('common.rename')) ?></button>
            </form>
            <a href="../<?= e($fl['path']) ?>" target="_blank"><?= e(t('common.open')) ?></a>
            <a href="../<?= e($fl['path']) ?>" download="<?= e($fl['name']) ?>"><?= e(t('library.download')) ?></a>
            <form method="post" class="inline" onsubmit="return confirm('<?= e(t('files.delete_file')) ?>')">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="delete_file"><input type="hidden" name="id" value="<?= (int) $fl['id'] ?>">
              <button class="danger" type="submit"><?= e(t('common.delete')) ?></button>
            </form>
          </span>
        </div>
      <?php endforeach; ?>
      <?php if (!$files): ?><p class="muted"><?= e(t('files.no_files')) ?></p><?php endif; ?>
    </div>

  <?php elseif ($tab === 'pfiles'): ?>
    <?php
      $projectList = $pdo->query('SELECT id, title FROM projects ORDER BY sort, id')->fetchAll();
      $pid = (int) ($_GET['project'] ?? ($projectList[0]['id'] ?? 0));
      $overrides = [];
      $media = [];
      if ($pid > 0) {
          $stmt = $pdo->prepare('SELECT id, path, length(content) AS size FROM project_files WHERE project_id = ? ORDER BY path');
          $stmt->execute([$pid]);
          $overrides = $stmt->fetchAll();
          $stmt = $pdo->prepare('SELECT id, path FROM project_media WHERE project_id = ? ORDER BY sort, id');
          $stmt->execute([$pid]);
          $media = $stmt->fetchAll();
      }
      $templatePaths = ['README.md', 'pubspec.yaml', 'main.dart', 'analysis_options.yaml', '.gitignore', 'links.md'];
    ?>
    <h2><?= e(t('pfiles.heading')) ?></h2>
    <p class="muted"><?= e(t('pfiles.help')) ?></p>

    <form method="get">
      <input type="hidden" name="t" value="pfiles">
      <label for="pf-project"><?= e(t('pfiles.project')) ?></label>
      <select id="pf-project" name="project">
        <?php foreach ($projectList as $pr): ?>
          <option value="<?= (int) $pr['id'] ?>" <?= (int) $pr['id'] === $pid ? 'selected' : '' ?>><?= e($pr['title']) ?></option>
        <?php endforeach; ?>
      </select>
      <p><button type="submit"><?= e(t('common.show')) ?></button></p>
    </form>

    <?php if ($pid > 0): ?>
    <form method="post">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="pf_save">
      <input type="hidden" name="project_id" value="<?= $pid ?>">
      <h3><?= e(t('pfiles.set_heading')) ?></h3>
      <label for="pf-path"><?= t('pfiles.path') ?></label>
      <input id="pf-path" dir="ltr" name="path" list="pf-paths" required maxlength="200" placeholder="lib/screens/home.dart">
      <datalist id="pf-paths"><?php foreach ($templatePaths as $tp): ?><option value="<?= e($tp) ?>"><?php endforeach; ?></datalist>
      <label for="pf-content"><?= e(t('pfiles.contents')) ?></label>
      <textarea id="pf-content" name="content" rows="14"></textarea>
      <p><button type="submit"><?= e(t('pfiles.save_file')) ?></button></p>
    </form>

    <div class="card">
      <h3><?= e(t('pfiles.saved_heading')) ?></h3>
      <?php foreach ($overrides as $ov): ?>
        <div class="row">
          <span><?= e($ov['path']) ?> <span class="muted"><?= (int) $ov['size'] ?> <?= e(t('common.bytes')) ?></span></span>
          <span><a href="index.php?dl_pf=<?= (int) $ov['id'] ?>"><?= e(t('library.download')) ?></a>
          <form method="post" class="inline" onsubmit="return confirm('<?= e(t('pfiles.remove_confirm')) ?>')">
            <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
            <input type="hidden" name="action" value="pf_delete"><input type="hidden" name="id" value="<?= (int) $ov['id'] ?>">
            <button class="danger" type="submit"><?= e(t('common.remove')) ?></button>
          </form></span>
        </div>
      <?php endforeach; ?>
      <?php if (!$overrides): ?><p class="muted"><?= e(t('pfiles.none_saved')) ?></p><?php endif; ?>
    </div>

    <form method="post" enctype="multipart/form-data">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="media_upload">
      <input type="hidden" name="project_id" value="<?= $pid ?>">
      <h3><?= e(t('pfiles.screenshot_heading')) ?></h3>
      <label for="pm-file"><?= e(t('pfiles.image')) ?></label>
      <input id="pm-file" type="file" name="file_image" accept=".png,.jpg,.jpeg,.webp" required>
      <p><button type="submit"><?= e(t('pfiles.upload_screenshot')) ?></button></p>
    </form>

    <div class="card">
      <h3><?= e(t('pfiles.screenshots')) ?></h3>
      <?php foreach ($media as $m): ?>
        <div class="row">
          <span class="lib-row-shot"><img src="../<?= e($m['path']) ?>" alt="" loading="lazy"> assets/images/<?= e(basename($m['path'])) ?></span>
          <span><a href="../<?= e($m['path']) ?>" target="_blank"><?= e(t('common.open')) ?></a> <a href="../<?= e($m['path']) ?>" download><?= e(t('library.download')) ?></a>
          <form method="post" class="inline" onsubmit="return confirm('<?= e(t('pfiles.delete_screenshot')) ?>')">
            <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
            <input type="hidden" name="action" value="media_delete"><input type="hidden" name="id" value="<?= (int) $m['id'] ?>">
            <button class="danger" type="submit"><?= e(t('common.delete')) ?></button>
          </form></span>
        </div>
      <?php endforeach; ?>
      <?php if (!$media): ?><p class="muted"><?= e(t('pfiles.no_screenshots')) ?></p><?php endif; ?>
    </div>
    <?php endif; ?>

  <?php else: ?>
    <?php $spec = TYPES[$tab]; ?>
    <?php
      $rows = $pdo->query("SELECT * FROM $tab ORDER BY id DESC")->fetchAll();
    ?>
    <h2><?= e(t('type.' . $tab)) ?></h2>
    <div class="card">
      <?php foreach ($rows as $row): ?>
        <div class="row">
          <?php $isHidden = $tab === 'projects' && ($row['hidden'] ?? '') === '1'; ?>
          <?php $rowTitle = trim((string) ($row['title'] ?? '')) ?: trim((string) ($row['title_fa'] ?? '')) ?: '#' . (int) $row['id']; ?>
          <span<?= $isHidden ? ' style="opacity:.55"' : '' ?>><?= e($rowTitle) ?> <span class="muted"><?= e((string) ($row['year'] ?? $row['kind'] ?? '')) ?></span><?php if ($isHidden): ?> <span class="muted">(<?= e(t('project.hidden')) ?>)</span><?php endif; ?></span>
          <span>
            <?php if ($tab === 'projects'): ?>
            <form method="post" class="inline">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="toggle_hidden">
              <input type="hidden" name="id" value="<?= (int) $row['id'] ?>">
              <button type="submit"><?= e(t($isHidden ? 'project.show' : 'project.hide')) ?></button>
            </form>
            <?php endif; ?>
            <a href="index.php?t=<?= $tab ?>&id=<?= (int) $row['id'] ?>"><?= e(t('common.edit')) ?></a>
            <form method="post" class="inline" onsubmit="return confirm('<?= e(t('common.confirm_delete')) ?>')">
              <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
              <input type="hidden" name="action" value="delete">
              <input type="hidden" name="type" value="<?= e($tab) ?>">
              <input type="hidden" name="id" value="<?= (int) $row['id'] ?>">
              <button class="danger" type="submit"><?= e(t('common.delete')) ?></button>
            </form>
          </span>
        </div>
      <?php endforeach; ?>
      <?php if (!$rows): ?><p class="muted"><?= e(t('common.nothing_yet')) ?></p><?php endif; ?>
    </div>

    <form method="post" enctype="multipart/form-data">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="action" value="save">
      <input type="hidden" name="type" value="<?= e($tab) ?>">
      <input type="hidden" name="id" value="<?= (int) ($edit['id'] ?? 0) ?>">
      <h3><?= $edit ? e(t('item.edit')) : e(t('item.add')) ?></h3>
      <div class="fields">
      <?php foreach ($spec['fields'] as $field): $isLong = in_array($field, $spec['long'], true); ?>
        <div class="fld<?= $isLong ? ' fld-wide' : '' ?>">
        <label for="f-<?= $field ?>"><?= e(label($field)) ?></label>
        <?php if ($isLong): ?>
          <textarea id="f-<?= $field ?>" name="<?= $field ?>"><?= e($edit[$field] ?? '') ?></textarea>
        <?php else: ?>
          <input id="f-<?= $field ?>" name="<?= $field ?>"<?= ltr_attr($field) ?> value="<?= e((string) ($edit[$field] ?? '')) ?>">
        <?php endif; ?>
        </div>
      <?php endforeach; ?>
      </div>
      <?php foreach ($spec['files'] as $ext): ?>
        <label for="f-<?= $ext ?>"><?= e(t('common.file_of', ['ext' => strtoupper($ext)])) ?></label>
        <input id="f-<?= $ext ?>" type="file" name="file_<?= $ext ?>" accept=".<?= $ext ?>">
        <p class="muted"><?= e(t('common.current')) ?>: <?= !empty($edit[$ext]) ? e($edit[$ext]) : e(t('common.none')) ?></p>
      <?php endforeach; ?>
      <?php if ($tab === 'timeline'): ?>
        <label for="f-logo"><?= e(t('item.logo')) ?></label>
        <input id="f-logo" type="file" name="file_logo" accept=".png,.webp,.jpg,.jpeg">
        <p class="muted"><?= e(t('common.current')) ?>: <?= !empty($edit['logo']) ? e($edit['logo']) : e(t('common.none')) ?></p>
      <?php endif; ?>
      <?php if ($tab === 'projects'): ?>
        <label for="f-icon"><?= e(t('item.icon')) ?></label>
        <input id="f-icon" type="file" name="file_icon" accept=".png,.webp,.jpg,.jpeg">
        <p class="muted"><?= e(t('common.current')) ?>: <?= !empty($edit['icon']) ? e($edit['icon']) : e(t('common.generated_tile')) ?></p>
      <?php endif; ?>
      <p class="savebar"><button type="submit"><?= e(t('common.save')) ?></button>
        <?php if ($edit): ?><a href="index.php?t=<?= $tab ?>"><?= e(t('common.cancel')) ?></a><?php endif; ?></p>
    </form>

  <?php endif; ?>
  </div>
  <script>
    // Admin theme: system (default), light or dark; the choice is remembered in this browser
    (() => {
      const btn = document.getElementById('admin-theme');
      const modes = ['system', 'light', 'dark'];
      const current = () => document.documentElement.getAttribute('data-theme') || 'system';
      const show = () => { const m = current(); btn.dataset.mode = m; btn.querySelectorAll('svg').forEach((s) => { s.hidden = s.dataset.mode !== m; }); };
      btn.addEventListener('click', () => {
        const next = modes[(modes.indexOf(current()) + 1) % modes.length];
        if (next === 'system') { document.documentElement.removeAttribute('data-theme'); localStorage.removeItem('admin-theme'); }
        else { document.documentElement.setAttribute('data-theme', next); localStorage.setItem('admin-theme', next); }
        show();
      });
      show();
    })();
  </script>
  <script>
    // Two-column pages (form + preview): drag the bar between them (or focus it and use the arrow keys) to set the form's width.
    // The width is kept in this browser for each page; a double click goes back to the default.
    (() => {
      const tab = new URLSearchParams(location.search).get('t') || 'profile';
      document.querySelectorAll('.split').forEach((split, index) => {
        if (split.children.length !== 2) return;
        const key = 'admin-split:' + tab + ':' + index;
        const bar = document.createElement('div');
        bar.className = 'split-handle';
        bar.tabIndex = 0;
        bar.setAttribute('role', 'separator');
        bar.setAttribute('aria-orientation', 'vertical');
        bar.title = <?= json_encode(t('split.resize'), JSON_UNESCAPED_UNICODE) ?>;
        bar.setAttribute('aria-label', bar.title);
        split.children[0].after(bar);
        const set = (px) => {
          const rect = split.getBoundingClientRect();
          const width = Math.round(Math.max(320, Math.min(rect.width - 320, px)));
          split.style.setProperty('--split-a', width + 'px');
          return width;
        };
        const saved = Number(localStorage.getItem(key));
        if (saved) set(saved);
        const rtl = () => getComputedStyle(split).direction === 'rtl';
        const fromPointer = (ev) => { const r = split.getBoundingClientRect(); return rtl() ? r.right - ev.clientX : ev.clientX - r.left; };
        bar.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          bar.setPointerCapture(ev.pointerId);
          document.documentElement.classList.add('split-dragging');
          let width = 0;
          const move = (e) => { width = set(fromPointer(e)); };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            document.documentElement.classList.remove('split-dragging');
            if (width) localStorage.setItem(key, String(width));
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
        });
        bar.addEventListener('keydown', (ev) => {
          const dir = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
          if (!dir) return;
          ev.preventDefault();
          const now = split.children[0].getBoundingClientRect().width;
          localStorage.setItem(key, String(set(now + dir * (rtl() ? -24 : 24))));
        });
        bar.addEventListener('dblclick', () => { split.style.removeProperty('--split-a'); localStorage.removeItem(key); });
      });
    })();
  </script>
<?php endif; ?>
</main>
</body>
</html>
