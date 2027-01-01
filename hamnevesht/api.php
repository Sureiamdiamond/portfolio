<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
// Errors go to the log, never to the visitor: they can carry paths and queries.
ini_set('display_errors', '0');
set_exception_handler(function (Throwable $e): void {
  error_log('hamnevesht: ' . $e->getMessage());
  http_response_code(500);
  echo json_encode(['ok' => false, 'error' => 'این کار انجام نشد. دوباره امتحان کن.'], JSON_UNESCAPED_UNICODE);
});

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
  || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');

session_set_cookie_params([
  'lifetime' => 60 * 60 * 24 * 30,
  'path' => '/',
  'httponly' => true,
  'secure' => $isHttps,
  'samesite' => 'Lax',
]);
session_start();

function respond(array $data, int $status = 200): void {
  http_response_code($status);
  echo json_encode($data, JSON_UNESCAPED_UNICODE);
  exit;
}

if (!file_exists(__DIR__ . '/config.php')) {
  respond(['ok' => false, 'error' => 'سایت الان در دسترس نیست. کمی بعد دوباره امتحان کن.'], 500);
}

require_once __DIR__ . '/config.php';

try {
  $pdo = new PDO(
    'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4',
    DB_USER,
    DB_PASS,
    [
      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]
  );
} catch (Throwable $e) {
  respond(['ok' => false, 'error' => 'سایت الان در دسترس نیست. کمی بعد دوباره امتحان کن.'], 500);
}

function readJsonBody(): array {
  $raw = file_get_contents('php://input');
  if (!$raw) return [];
  $decoded = json_decode($raw, true);
  return is_array($decoded) ? $decoded : [];
}

function formatUserRow(array $row): array {
  $ach = json_decode($row['unlocked_achievements'] ?? '[]', true);
  return [
    'id' => (int)$row['id'],
    'identifier' => $row['identifier'],
    'email' => $row['email'] ?? '',
    'name' => $row['name'],
    'bio' => $row['bio'],
    'avatar' => $row['avatar'],
    'isPrivate' => !empty($row['is_private']),
    'masked' => !empty($row['masked']),
    'unlockedAchievements' => is_array($ach) ? $ach : [],
    'createdAt' => (int)$row['created_at'],
    'updatedAt' => (int)$row['updated_at'],
  ];
}

function fetchUserHistory(PDO $pdo, int $userId): array {
  $stmt = $pdo->prepare('SELECT * FROM hamghalam_rooms WHERE user_id = ? ORDER BY updated_at DESC');
  $stmt->execute([$userId]);
  $rows = $stmt->fetchAll();
  $history = [];
  foreach ($rows as $r) {
    $chapters = json_decode($r['chapters_json'] ?? '[]', true);
    $history[] = [
      'roomCode' => $r['room_code'],
      'mode' => $r['mode'],
      'myName' => $r['my_name'],
      'oppName' => $r['opp_name'],
      'selectedTopic' => $r['selected_topic'],
      'wordGoal' => (int)$r['word_goal'],
      'durationMin' => (int)$r['duration_min'],
      'rule' => $r['writing_rule'] ?? null,
      'matchStarted' => (bool)$r['match_started'],
      'endTime' => $r['end_time'] !== null ? (int)$r['end_time'] : null,
      'bookTitle' => $r['book_title'],
      'chapters' => is_array($chapters) ? $chapters : [],
      'activeChapterId' => (int)$r['active_chapter_id'],
      'myWords' => (int)$r['my_words'],
      'oppWords' => (int)$r['opp_words'],
      'status' => $r['status'],
      'updatedAt' => (int)$r['updated_at'],
    ];
  }
  return $history;
}

// Columns the admin panel needs: a block flag and when the account was last used.
function ensureUserSchema(PDO $pdo): void {
  static $ready = false;
  if ($ready) return;
  ensureResetSchema($pdo);
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_users LIKE 'blocked'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_users ADD COLUMN blocked TINYINT(1) NOT NULL DEFAULT 0');
  }
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_users LIKE 'last_seen'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_users ADD COLUMN last_seen INT UNSIGNED NOT NULL DEFAULT 0');
  }
  // Set by the user: others then see only the name, picture and bio.
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_users LIKE 'is_private'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_users ADD COLUMN is_private TINYINT(1) NOT NULL DEFAULT 0');
  }
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_users LIKE 'masked'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_users ADD COLUMN masked TINYINT(1) NOT NULL DEFAULT 0');
  }
  ensureFlagColumns($pdo, 'hamghalam_users');
  $ready = true;
}

const RULE_BLOCKED = 'این حساب مسدود شده است.';

// Changing the password changes this value, which signs out every other session of the account.
function passwordMark(string $hash): string {
  return hash('sha256', $hash);
}

function startUserSession(array $user): void {
  global $pdo;
  ensureUserSchema($pdo);
  $pdo->prepare('UPDATE hamghalam_users SET last_seen = ? WHERE id = ?')->execute([time(), (int)$user['id']]);
  session_regenerate_id(true);
  $_SESSION['hamghalam_user_id'] = (int)$user['id'];
  $_SESSION['hamghalam_pw'] = passwordMark($user['password_hash']);
}

function currentUserId(): ?int {
  global $pdo;
  static $checked = false;
  if (!isset($_SESSION['hamghalam_user_id'])) return null;
  $uid = (int)$_SESSION['hamghalam_user_id'];
  if (!$checked) {
    ensureUserSchema($pdo);
    $stmt = $pdo->prepare('SELECT password_hash, blocked, last_seen FROM hamghalam_users WHERE id = ?');
    $stmt->execute([$uid]);
    $row = $stmt->fetch();
    $hash = $row && !$row['blocked'] ? $row['password_hash'] : false;
    $mark = $hash === false ? '' : passwordMark((string)$hash);
    // Sessions from before this check existed have no mark yet: adopt them.
    if ($hash === false || !hash_equals($mark, $_SESSION['hamghalam_pw'] ?? $mark)) {
      unset($_SESSION['hamghalam_user_id'], $_SESSION['hamghalam_pw']);
      return null;
    }
    $_SESSION['hamghalam_pw'] = $mark;
    if (time() - (int)$row['last_seen'] > 600) {
      $pdo->prepare('UPDATE hamghalam_users SET last_seen = ? WHERE id = ?')->execute([time(), $uid]);
    }
    $checked = true;
  }
  return $uid;
}

// ---- Password reset by email ----
const RESET_TTL = 30 * 60;           // a link works for 30 minutes
const RESET_MAX_PER_USER = 25;        // links per account per hour
const RESET_MAX_PER_IP = 30;         // requests per address per hour

function ensureResetSchema(PDO $pdo): void {
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_users LIKE 'email'")->fetch()) {
    $pdo->exec("ALTER TABLE hamghalam_users ADD COLUMN email VARCHAR(190) NOT NULL DEFAULT '', ADD KEY idx_hamghalam_email (email)");
  }
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_resets (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED DEFAULT NULL,
    token_hash CHAR(64) DEFAULT NULL UNIQUE,
    ip_hash CHAR(64) NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    KEY idx_user_time (user_id, created_at),
    KEY idx_ip_time (ip_hash, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

// ---- Limits on repeated tries ----
function clientIp(): string {
  return (string)($_SERVER['REMOTE_ADDR'] ?? '');
}

// Records the try first and counts afterwards, so requests sent at the same moment can't slip past.
// Returns [row id, number of tries in the window including this one].
function noteTry(PDO $pdo, string $what, int $window): array {
  static $ready = false;
  if (!$ready) {
    $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_attempts (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      what CHAR(64) NOT NULL,
      created_at INT UNSIGNED NOT NULL,
      KEY idx_what_time (what, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $pdo->prepare('DELETE FROM hamghalam_attempts WHERE created_at < ?')->execute([time() - 86400]);
    $ready = true;
  }
  $key = hash('sha256', 'hamnevesht|' . $what);
  $pdo->prepare('INSERT INTO hamghalam_attempts (what, created_at) VALUES (?, ?)')->execute([$key, time()]);
  $id = (int)$pdo->lastInsertId();
  $count = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_attempts WHERE what = ? AND created_at > ?');
  $count->execute([$key, time() - $window]);
  return [$id, (int)$count->fetchColumn()];
}

function forgetTry(PDO $pdo, int $id): void {
  $pdo->prepare('DELETE FROM hamghalam_attempts WHERE id = ?')->execute([$id]);
}

function forgetAllTries(PDO $pdo, string $what): void {
  $pdo->prepare('DELETE FROM hamghalam_attempts WHERE what = ?')->execute([hash('sha256', 'hamnevesht|' . $what)]);
}

const RULE_PASSWORD = 'رمز عبور باید حداقل ۸ کاراکتر و شامل یک حرف بزرگ و یک حرف کوچک انگلیسی باشد.';

function cleanEmail($value): ?string {
  $email = mb_strtolower(trim((string)$value));
  if ($email === '') return '';
  return mb_strlen($email) <= 190 && filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : null;
}

function resetMailFrom(): string {
  if (defined('MAIL_FROM')) return MAIL_FROM;
  // A real mailbox on the host: mail from an address without one never arrived.
  return 'noreply@hamnevesht.ir';
}

function sendResetMail(string $to, string $username, string $token): bool {
  // Fixed address, never the request's Host header. The token sits after # so it stays out of server logs.
  $base = defined('SITE_URL') ? SITE_URL : 'https://hamnevesht.ir/';
  $link = $base . '#reset=' . $token;
  // Usernames are free text: only a plain word may appear in a mail we send.
  $who = preg_match('/^[\p{L}\p{N}_-]{1,40}$/u', $username) ? $username : '';
  $lines = [
    'سلام،',
    'برای حساب هم‌نوشت' . ($who !== '' ? " «{$who}»" : '') . ' رمز موقت خواسته شده است.',
    'رمز موقت تو:',
  ];
  $how = 'در صفحهٔ ورود، ایمیلت و همین رمز موقت را بنویس تا رمز تازه بسازی. یا دکمهٔ زیر را بزن.';
  $end = 'این رمز ۳۰ دقیقه اعتبار دارد و یک بار کار می‌کند. اگر درخواست از تو نبوده، این ایمیل را نادیده بگیر. رمزت عوض نمی‌شود.';
  $text = implode("\n\n", $lines) . "\n\n" . $token . "\n\n" . $how . "\n\n" . $link . "\n\n" . $end . "\n";
  $html = '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.9;color:#1b2a4a;max-width:480px">'
    . implode('', array_map(fn($l) => '<p>' . htmlspecialchars($l) . '</p>', $lines))
    . '<p dir="ltr" style="font-family:monospace;font-size:26px;letter-spacing:3px;background:#eef2fc;border-radius:10px;padding:12px 16px;text-align:center">' . $token . '</p>'
    . '<p>' . $how . '</p>'
    . '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0"><tr>'
    . '<td bgcolor="#1f3fae" style="background:#1f3fae;border-radius:10px;padding:13px 28px;text-align:center">'
    . '<a href="' . $link . '" style="color:#ffffff;font-weight:bold;text-decoration:none">انتخاب رمز تازه</a></td></tr></table>'
    . '<p style="font-size:14px;color:#5b6680">' . $end . '</p></div>';
  return sendSiteMail($to, 'رمز موقت هم‌نوشت', $text, $html);
}

function sendSiteMail(string $to, string $title, string $text, string $html): bool {
  $from = resetMailFrom();
  $boundary = 'hn' . bin2hex(random_bytes(12));
  $part = fn(string $type, string $body) => "--{$boundary}\r\nContent-Type: {$type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($body));
  $headers = [
    'From' => '=?UTF-8?B?' . base64_encode('هم‌نوشت') . '?= <' . $from . '>',
    'MIME-Version' => '1.0',
    'Content-Type' => 'multipart/alternative; boundary="' . $boundary . '"',
    'Message-ID' => '<' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($from, '@'), 1) . '>',
    'Auto-Submitted' => 'auto-generated',
  ];
  $subject = '=?UTF-8?B?' . base64_encode($title) . '?=';
  $message = $part('text/plain', $text) . $part('text/html', $html) . "--{$boundary}--\r\n";
  // The server's own SMTP first: it is the only route here that answers with a queue id.
  // mail() on this host fails or reports nothing, so it is the last resort.
  $raw = 'Date: ' . date('r') . "\r\nTo: {$to}\r\nSubject: {$subject}\r\n";
  foreach ($headers as $name => $value) $raw .= "{$name}: {$value}\r\n";
  $raw .= "\r\n" . $message;
  $smtp = sendViaLocalSmtp($from, $to, $raw, 'tcp://127.0.0.1:25', $accepted);
  if ($smtp === '') {
    error_log('hamnevesht: mail handed to smtp: ' . $accepted);
    return true;
  }
  $sendmail = sendViaSendmail($from, $raw);
  if ($sendmail === '') {
    error_log("hamnevesht: reset mail handed to sendmail (smtp: {$smtp})");
    return true;
  }
  if (@mail($to, $subject, $message, $headers, '-f' . $from) || @mail($to, $subject, $message, $headers)) {
    error_log("hamnevesht: reset mail handed to mail() (smtp: {$smtp}; sendmail: {$sendmail})");
    return true;
  }
  error_log('hamnevesht: no way to send mail. PHP ' . PHP_VERSION . "; smtp: {$smtp}; sendmail: {$sendmail}");
  return false;
}

// ---- Codes that prove an email address belongs to the person asking ----
const CODE_TTL = 15 * 60;
const CODE_TRIES = 5;   // wrong guesses before a code dies

function ensureCodeTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_codes (
    what CHAR(64) NOT NULL PRIMARY KEY,
    code_hash CHAR(64) NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    tries TINYINT UNSIGNED NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

function sendEmailCode(PDO $pdo, string $what, string $email): void {
  ensureCodeTable($pdo);
  if (noteTry($pdo, 'code-mail|' . $email, 3600)[1] > 5 || noteTry($pdo, 'code-ip|' . clientIp(), 3600)[1] > 30) {
    respond(['ok' => false, 'error' => 'کدهای زیادی فرستاده شد. یک ساعت دیگر دوباره امتحان کن.'], 429);
  }
  $code = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
  $pdo->prepare('DELETE FROM hamghalam_codes WHERE created_at < ?')->execute([time() - CODE_TTL]);
  $pdo->prepare('REPLACE INTO hamghalam_codes (what, code_hash, created_at, tries) VALUES (?, ?, ?, 0)')
    ->execute([hash('sha256', $what), hash('sha256', $code), time()]);
  $end = 'این کد ۱۵ دقیقه اعتبار دارد. آن را به کسی نده. اگر درخواست از تو نبوده، این ایمیل را نادیده بگیر.';
  $text = "سلام،\n\nکد تأیید ایمیل تو در هم‌نوشت:\n\n{$code}\n\n{$end}\n";
  $html = '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.9;color:#1b2a4a;max-width:480px">'
    . '<p>سلام،</p><p>کد تأیید ایمیل تو در هم‌نوشت:</p>'
    . '<p dir="ltr" style="font-family:monospace;font-size:30px;letter-spacing:6px;background:#eef2fc;border-radius:10px;padding:12px 16px;text-align:center">' . $code . '</p>'
    . '<p style="font-size:14px;color:#5b6680">' . $end . '</p></div>';
  if (!sendSiteMail($email, 'کد تأیید هم‌نوشت', $text, $html)) {
    respond(['ok' => false, 'error' => 'ایمیل فرستاده نشد. کمی بعد دوباره امتحان کن.'], 503);
  }
}

// Each try is counted before the comparison, so guesses sent at once can't slip past.
function checkEmailCode(PDO $pdo, string $what, string $code): void {
  ensureCodeTable($pdo);
  $code = strtr($code, ['۰'=>'0','۱'=>'1','۲'=>'2','۳'=>'3','۴'=>'4','۵'=>'5','۶'=>'6','۷'=>'7','۸'=>'8','۹'=>'9','٠'=>'0','١'=>'1','٢'=>'2','٣'=>'3','٤'=>'4','٥'=>'5','٦'=>'6','٧'=>'7','٨'=>'8','٩'=>'9']);
  $key = hash('sha256', $what);
  $take = $pdo->prepare('UPDATE hamghalam_codes SET tries = tries + 1 WHERE what = ? AND created_at > ? AND tries < ?');
  $take->execute([$key, time() - CODE_TTL, CODE_TRIES]);
  $found = false;
  if ($take->rowCount() === 1) {
    $get = $pdo->prepare('SELECT code_hash FROM hamghalam_codes WHERE what = ?');
    $get->execute([$key]);
    $found = hash_equals((string)$get->fetchColumn(), hash('sha256', trim($code)));
  }
  if (!$found) respond(['ok' => false, 'error' => 'کد درست نیست یا منقضی شده. کد تازه بگیر.'], 400);
  $pdo->prepare('DELETE FROM hamghalam_codes WHERE what = ?')->execute([$key]);
}

// Both return '' when the server took the message, otherwise why not.
function sendViaSendmail(string $from, string $raw): string {
  $bin = '/usr/sbin/sendmail';
  if (!function_exists('proc_open')) return 'proc_open is off';
  $proc = @proc_open([$bin, '-t', '-i', '-f', $from], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
  if (!is_resource($proc)) return 'could not start';
  fwrite($pipes[0], str_replace("\r\n", "\n", $raw));
  fclose($pipes[0]);
  $out = trim(stream_get_contents($pipes[1]) . ' ' . stream_get_contents($pipes[2]));
  fclose($pipes[1]);
  fclose($pipes[2]);
  $code = proc_close($proc);
  return $code === 0 ? '' : "exit {$code} " . substr($out, 0, 200);
}

function sendViaLocalSmtp(string $from, string $to, string $raw, string $server = 'tcp://127.0.0.1:25', ?string &$accepted = null): string {
  $socket = @stream_socket_client($server, $errno, $error, 8);
  if (!$socket) return "connect: {$error}";
  stream_set_timeout($socket, 8);
  $say = function (?string $line, string $want) use ($socket, &$accepted): string {
    if ($line !== null) fwrite($socket, $line . "\r\n");
    do { $reply = (string)fgets($socket, 1024); } while (isset($reply[3]) && $reply[3] === '-');
    if (!str_starts_with($reply, $want)) return trim($reply ?: 'no reply');
    $accepted = trim($reply);
    return '';
  };
  $body = preg_replace('/^\./m', '..', rtrim($raw, "\r\n"));
  $steps = [[null, '220'], ['EHLO hamnevesht.ir', '250'], ["MAIL FROM:<{$from}>", '250'], ["RCPT TO:<{$to}>", '25'], ['DATA', '354'], [$body . "\r\n.", '250']];
  foreach ($steps as [$line, $want]) {
    $bad = $say($line, $want);
    if ($bad !== '') { fclose($socket); return substr($bad, 0, 200); }
  }
  fwrite($socket, "QUIT\r\n");
  fclose($socket);
  return '';
}

// Easy to type from a mail: no 0/O or 1/l/I. About 57 bits.
function temporaryPassword(): string {
  $abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  $out = '';
  for ($i = 0; $i < 10; $i++) $out .= $abc[random_int(0, strlen($abc) - 1)];
  return $out;
}

// Answers the browser first, so the reply takes the same time whether or not the account exists.
function respondThenContinue(array $data): void {
  $out = json_encode($data, JSON_UNESCAPED_UNICODE);
  ignore_user_abort(true);
  session_write_close();
  echo $out;
  if (function_exists('fastcgi_finish_request')) {
    fastcgi_finish_request();
  } elseif (function_exists('litespeed_finish_request')) {
    litespeed_finish_request();
  }
}

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// Suggested writing rules the admin turns on and off. No row yet means the first four; the paper starts off.
const WRITING_RULES = ['free' => 'آزاد', 'tiny' => '۳ تا ۱۰ کلمه‌ای', 'memory' => 'خاطره', 'confession' => 'اعترافی', 'paper' => 'مقاله علمی'];

function enabledRules(PDO $pdo): array {
  try {
    $value = $pdo->query("SELECT value FROM hamghalam_settings WHERE name = 'rules'")->fetchColumn();
  } catch (PDOException $e) {
    $value = false; // the table appears with the first change
  }
  if ($value === false) return ['free', 'tiny', 'memory', 'confession'];
  return array_values(array_intersect(array_keys(WRITING_RULES), json_decode((string)$value, true) ?: []));
}

// Parts of the site the admin controls. Anything not saved keeps the value here.
const SITE_SWITCHES = [
  'ownRule' => 'قانون دلخواه میزبان', 'ownWords' => 'ورود دستی تعداد کلمه', 'ownTime' => 'ورود دستی زمان', 'ownTopic' => 'موضوع دلخواه',
  'chat' => 'گفتگوی اتاق', 'twist' => 'چالش ناگهانی',
  'rooms' => 'ساخت اتاق', 'solo' => 'فردنویسی', 'signup' => 'ثبت‌نام', 'publish' => 'انتشار در گالری', 'likes' => 'لایک گالری',
  'filter' => 'فیلتر کلمه‌ها', 'report' => 'گزارش کاربران',
];
// name => [label, smallest, largest, value until the admin changes it]
const SITE_LIMITS = ['maxWords' => ['سقف کلمه', 100, 10000, 5000], 'maxDays' => ['سقف زمان (روز)', 1, 30, 7],
  'reports' => ['تعداد گزارش برای پنهان شدن', 2, 20, 5]];

function siteSettings(PDO $pdo): array {
  try {
    $saved = json_decode((string)$pdo->query("SELECT value FROM hamghalam_settings WHERE name = 'site'")->fetchColumn(), true) ?: [];
  } catch (PDOException $e) {
    $saved = []; // the table appears with the first change
  }
  $site = [];
  foreach (SITE_SWITCHES as $key => $label) $site[$key] = (bool)($saved[$key] ?? true);
  foreach (SITE_LIMITS as $key => [, $min, $max, $usual]) $site[$key] = max($min, min($max, (int)($saved[$key] ?? $usual)));
  return $site;
}

function saveSetting(PDO $pdo, string $name, array $value): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_settings (
    name VARCHAR(40) NOT NULL PRIMARY KEY,
    value MEDIUMTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  // Tables from before the word filter hold 2000 characters, too few for its lists.
  if (stripos((string)$pdo->query("SHOW COLUMNS FROM hamghalam_settings LIKE 'value'")->fetch()['Type'], 'varchar') === 0) {
    $pdo->exec('ALTER TABLE hamghalam_settings MODIFY value MEDIUMTEXT NOT NULL');
  }
  $pdo->prepare('REPLACE INTO hamghalam_settings (name, value) VALUES (?, ?)')->execute([$name, json_encode($value, JSON_UNESCAPED_UNICODE)]);
}

// ---- Word filter and reports ----
// The lists start as words.php; a category the admin has edited is saved in the setting "words".
const ZWNJ = "\u{200C}";
const WORD_LEVELS = ['red', 'yellow', 'mild'];
const RULE_WORDS = 'این متن کلمه‌ای دارد که در هم‌نوشت مجاز نیست. تغییرش بده.';

function wordLists(PDO $pdo): array {
  static $lists = null;
  if ($lists !== null) return $lists;
  $lists = require __DIR__ . '/words.php';
  try {
    $saved = json_decode((string)$pdo->query("SELECT value FROM hamghalam_settings WHERE name = 'words'")->fetchColumn(), true) ?: [];
  } catch (PDOException $e) {
    $saved = []; // the table appears with the first change
  }
  foreach ($lists as $key => $list) {
    $mine = $saved[$key] ?? [];
    $lists[$key]['on'] = (bool)($mine['on'] ?? true);
    $lists[$key]['edited'] = isset($mine['red']);
    foreach (WORD_LEVELS as $level) $lists[$key][$level] = $mine[$level] ?? $list[$level];
  }
  return $lists;
}

// One spelling for letters that look alike. app.js (plainText) does the same for the chat.
function plainText(string $text): string {
  $text = mb_strtolower(mb_scrub($text, 'UTF-8'), 'UTF-8');
  $text = preg_replace('/[\x{0610}-\x{061A}\x{064B}-\x{065F}\x{0670}\x{0640}\x{00AD}\x{200B}\x{200D}-\x{200F}\x{202A}-\x{202E}\x{2060}-\x{2069}\x{FEFF}]/u', '', $text);
  return strtr($text, ['ي' => 'ی', 'ى' => 'ی', 'ئ' => 'ی', 'ك' => 'ک', 'ۀ' => 'ه', 'ة' => 'ه', 'أ' => 'ا', 'إ' => 'ا', 'ؤ' => 'و']);
}

// "ک.ی.ر" or "f u c k": three or more single letters in a row are read as one word as well.
function spelledOut(string $text): string {
  if (!preg_match_all('/(?<![\p{L}\p{N}])\p{L}(?:[\s' . ZWNJ . '.,_*|~+-]{1,3}\p{L}(?![\p{L}\p{N}])){2,}/u', $text, $found)) return '';
  return implode("\n", array_map(fn($part) => preg_replace('/[^\p{L}]+/u', '', $part), $found[0]));
}

// The pattern for one entry. It uses only what PHP and browsers read the same way.
function wordPattern(string $word): string {
  $word = trim(preg_replace('/\s+/u', ' ', plainText($word)));
  $same = ['س' => '[سصث]', 'ز' => '[زذضظ]', 'ت' => '[تط]', 'ق' => '[قغ]', 'ض' => '[زذضظ]'];
  $masks = ['a' => '[a@*]', 'e' => '[e3*]', 'i' => '[i1!*]', 'o' => '[o0*]', 'u' => '[u*]', 's' => '[s$*]'];
  $letters = preg_split('//u', $word, -1, PREG_SPLIT_NO_EMPTY);
  $out = '';
  foreach ($letters as $i => $c) {
    if ($c === ' ') $out .= '[\s' . ZWNJ . '._-]*';
    elseif ($c === ZWNJ) $out .= '[' . ZWNJ . '._-]*';
    elseif (!preg_match('/[\p{L}\p{N}]/u', $c)) continue;
    // The first and last letters of a Latin word stay literal, so "***" never matches.
    elseif (isset($masks[$c]) && $i > 0 && $i < count($letters) - 1) $out .= $masks[$c] . '+';
    else $out .= ($same[$c] ?? $c) . '+';
  }
  if ($out === '') return '';
  if (preg_match('/(?:s|x|ch|sh)$/', $word)) return $out . '(?:es)?';
  if (preg_match('/[a-z]$/', $word)) return $out . 's?';
  $joined = mb_strlen($word) >= 4 ? '|هایی|های|ها|ان|ی|ت|ش' : '|هایی|های|ها';
  return $out . '(?:' . ZWNJ . '(?:هایی|های|ها|ام|ات|اش|ای|ان)' . $joined . ')?';
}

// Whole words only: «متلاشی» is not «لاشی». Longer entries go first, so the reason names the whole phrase.
function listPattern(array $words): string {
  usort($words, fn($a, $b) => mb_strlen($b) <=> mb_strlen($a));
  $parts = array_filter(array_map('wordPattern', $words));
  return $parts ? '(^|[^\p{L}\p{N}])(' . implode('|', $parts) . ')(?![\p{L}\p{N}])' : '';
}

// Every enabled category's words, for the chat, which never passes through the server. Only stories may use the softer ones.
function chatFilter(PDO $pdo): array {
  if (!siteSettings($pdo)['filter']) return ['allow' => '', 'red' => ''];
  $lists = wordLists($pdo);
  $red = [];
  foreach ($lists as $key => $list) if ($key !== 'allow' && $list['on']) $red = array_merge($red, $list['red'], $list['yellow'], $list['mild']);
  return ['allow' => $lists['allow']['on'] ? listPattern($lists['allow']['red']) : '', 'red' => listPattern($red)];
}

// Returns [level, note]: level is '', 'mild', 'yellow' or 'red', and the note names the words for the admin.
// Only a story gets the softer levels; anywhere else every listed word is red.
function checkText(PDO $pdo, string $text, bool $story): array {
  if (!siteSettings($pdo)['filter']) return ['', ''];
  $lists = wordLists($pdo);
  $text = plainText($text);
  $text .= "\n" . spelledOut($text);
  if ($lists['allow']['on'] && ($allow = listPattern($lists['allow']['red'])) !== '') {
    $text = preg_replace("/{$allow}/u", '$1|', $text) ?? $text;
  }
  foreach (WORD_LEVELS as $level) {
    $notes = [];
    foreach ($lists as $key => $list) {
      if ($key === 'allow' || !$list['on'] || ($pattern = listPattern($list[$level])) === '') continue;
      $hits = preg_match_all("/{$pattern}/u", $text, $found);
      // A text that can't be checked waits for the admin instead of slipping through.
      if ($hits === false) return ['red', 'فیلتر نتوانست این متن را بررسی کند'];
      if ($hits) $notes[] = $list['label'] . ': ' . implode('، ', array_slice(array_unique($found[2]), 0, 5));
    }
    if ($notes) return [$story ? $level : 'red', mb_substr(implode(' · ', $notes), 0, 250)];
  }
  return ['', ''];
}

// flag: why the filter or the readers pointed at it. reviewed: the admin has decided, so nothing hides it by itself again.
function ensureFlagColumns(PDO $pdo, string $table): void {
  if (!$pdo->query("SHOW COLUMNS FROM {$table} LIKE 'reviewed'")->fetch()) {
    $pdo->exec("ALTER TABLE {$table} ADD COLUMN flag VARCHAR(255) NOT NULL DEFAULT '', ADD COLUMN reviewed TINYINT(1) NOT NULL DEFAULT 0");
  }
}

function ensureReportsTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_reports (
    kind VARCHAR(10) NOT NULL,
    target_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    reason VARCHAR(20) NOT NULL,
    note VARCHAR(200) NOT NULL DEFAULT "",
    closed TINYINT(1) NOT NULL DEFAULT 0,
    created_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (kind, target_id, user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

// A masked account keeps working, but others see no name, picture or bio of its own.
const MASKED_NAME = 'نویسنده';
const MASKED_AVATAR = '✍️';
function publicUser(string $alias): string {
  return "IF({$alias}.masked = 1, '" . MASKED_NAME . "', {$alias}.name) AS name, IF({$alias}.masked = 1, '" . MASKED_AVATAR . "', {$alias}.avatar) AS avatar";
}

if ($action === 'me') {
  $uid = currentUserId();
  if (!$uid) {
    respond(['ok' => true, 'user' => null, 'history' => [], 'rules' => enabledRules($pdo), 'site' => siteSettings($pdo), 'filter' => chatFilter($pdo)]);
  }
  $stmt = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $stmt->execute([$uid]);
  $user = $stmt->fetch();
  if (!$user) {
    unset($_SESSION['hamghalam_user_id']);
    respond(['ok' => true, 'user' => null, 'history' => [], 'rules' => enabledRules($pdo), 'site' => siteSettings($pdo), 'filter' => chatFilter($pdo)]);
  }
  respond([
    'ok' => true,
    'user' => formatUserRow($user),
    'history' => fetchUserHistory($pdo, $uid),
    'rules' => enabledRules($pdo), 'site' => siteSettings($pdo), 'filter' => chatFilter($pdo),
  ]);
}

if ($action === 'signup' && $method === 'POST') {
  if (!siteSettings($pdo)['signup']) respond(['ok' => false, 'error' => 'ثبت‌نام فعلاً بسته است.'], 403);
  $body = readJsonBody();
  $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 24);
  $email = cleanEmail($body['email'] ?? ($body['identifier'] ?? ''));
  $password = (string)($body['password'] ?? '');
  $avatar = mb_substr(trim((string)($body['avatar'] ?? '✍️')), 0, 16) ?: '✍️';
  $code = trim((string)($body['code'] ?? ''));

  // New accounts are an email address. Older accounts with a username can still log in.
  if (!$email || mb_strlen($email) > 120) respond(['ok' => false, 'error' => 'یک ایمیل درست بنویس.'], 400);
  if ($name === '' || $password === '') respond(['ok' => false, 'error' => 'لطفاً همه فیلدها را کامل کن.'], 400);
  ensureUserSchema($pdo);
  [$level, $flag] = checkText($pdo, "{$name}\n{$avatar}", false);
  if ($level === 'red') respond(['ok' => false, 'error' => RULE_WORDS], 400);
  if (mb_strlen($password) < 8 || !preg_match('/[A-Z]/', $password) || !preg_match('/[a-z]/', $password)) {
    respond(['ok' => false, 'error' => RULE_PASSWORD], 400);
  }
  ensureResetSchema($pdo);
  $taken = $pdo->prepare('SELECT id FROM hamghalam_users WHERE identifier = ? OR email = ?');
  $taken->execute([$email, $email]);
  if ($taken->fetch()) respond(['ok' => false, 'error' => 'این ایمیل قبلاً ثبت شده است. از تب «ورود» وارد شو.'], 409);

  if ($code === '') {
    sendEmailCode($pdo, 'signup|' . $email, $email);
    respond(['ok' => true, 'needCode' => true]);
  }
  checkEmailCode($pdo, 'signup|' . $email, $code);
  $identifier = $email;

  // Generous, because many phones share one address on mobile networks.
  if (noteTry($pdo, 'signup|' . clientIp(), 3600)[1] > 20) {
    respond(['ok' => false, 'error' => 'حساب‌های زیادی ساخته شد. یک ساعت دیگر دوباره امتحان کن.'], 429);
  }

  $now = (int)(microtime(true) * 1000);
  $hash = password_hash($password, PASSWORD_DEFAULT);
  $initialAch = json_encode(['first_profile']);

  $ins = $pdo->prepare(
    'INSERT INTO hamghalam_users (identifier, email, name, bio, avatar, password_hash, unlocked_achievements, created_at, updated_at, flag)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  $ins->execute([$identifier, $email, $name, '', $avatar, $hash, $initialAch, $now, $now, $flag]);

  $uid = (int)$pdo->lastInsertId();

  $stmt = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $stmt->execute([$uid]);
  $user = $stmt->fetch();
  startUserSession($user);

  respond(['ok' => true, 'user' => formatUserRow($user), 'history' => []]);
}

if ($action === 'login' && $method === 'POST') {
  $body = readJsonBody();
  $identifier = mb_strtolower(trim((string)($body['identifier'] ?? '')));
  $password = (string)($body['password'] ?? '');

  if ($identifier === '' || $password === '') {
    respond(['ok' => false, 'error' => 'نام کاربری و رمز عبور الزامی است.'], 400);
  }

  ensureResetSchema($pdo);
  // The username first, then accounts that carry this address as their recovery email.
  $stmt = $pdo->prepare('SELECT * FROM hamghalam_users WHERE identifier = ? OR (email <> "" AND email = ?) ORDER BY identifier = ? DESC, id LIMIT 5');
  $stmt->execute([$identifier, $identifier, $identifier]);
  $user = false;
  // 8 wrong passwords for one name from one place, 40 for one name from anywhere, or 40 from one place.
  $pair = 'login|' . $identifier . '|' . clientIp();
  [$pairTry, $pairCount] = noteTry($pdo, $pair, 900);
  [$nameTry, $nameCount] = noteTry($pdo, 'login-name|' . $identifier, 3600);
  [$ipTry, $ipCount] = noteTry($pdo, 'login-ip|' . clientIp(), 900);
  $locked = $pairCount > 8 || $nameCount > 40 || $ipCount > 40;
  foreach ($locked ? [] : $stmt->fetchAll() as $row) {
    if (password_verify($password, $row['password_hash'])) { $user = $row; break; }
  }

  if (!$user) {
    // The emailed temporary password doesn't sign in: it only opens "choose a new password".
    ensureResetSchema($pdo);
    $temp = $pdo->prepare('SELECT r.id FROM hamghalam_resets r JOIN hamghalam_users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.created_at > ? AND (u.identifier = ? OR u.email = ?)');
    $temp->execute([hash('sha256', $password), time() - RESET_TTL, $identifier, $identifier]);
    // The emailed password still works while locked, so nobody can be shut out of their own account.
    if ($temp->fetch()) respond(['ok' => true, 'mustReset' => true]);
    if ($locked) {
      // Tries made while locked don't stretch the lock.
      forgetTry($pdo, $pairTry); forgetTry($pdo, $nameTry); forgetTry($pdo, $ipTry);
      respond(['ok' => false, 'error' => 'چند بار پشت هم اشتباه وارد شد. ۱۵ دقیقه دیگر امتحان کن، یا «رمز عبورم را فراموش کرده‌ام» را بزن.'], 429);
    }
    respond(['ok' => false, 'error' => 'نام کاربری یا رمز عبور اشتباه است.'], 401);
  }

  // Said only after the right password, so it tells a stranger nothing.
  if (!empty($user['blocked'])) respond(['ok' => false, 'error' => RULE_BLOCKED], 403);
  $uid = (int)$user['id'];
  forgetAllTries($pdo, $pair);
  forgetTry($pdo, $nameTry);
  forgetTry($pdo, $ipTry);
  startUserSession($user);

  respond([
    'ok' => true,
    'user' => formatUserRow($user),
    'history' => fetchUserHistory($pdo, $uid),
  ]);
}

if ($action === 'request_reset' && $method === 'POST') {
  $who = cleanEmail(readJsonBody()['identifier'] ?? '');
  if (!$who) respond(['ok' => false, 'error' => 'یک ایمیل درست بنویس.'], 400);
  ensureResetSchema($pdo);

  $now = time();
  $ip = hash('sha256', 'hamnevesht|' . ($_SERVER['REMOTE_ADDR'] ?? ''));
  $pdo->prepare('DELETE FROM hamghalam_resets WHERE created_at < ?')->execute([$now - 86400]);
  $count = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_resets WHERE ip_hash = ? AND created_at > ?');
  $count->execute([$ip, $now - 3600]);
  if ((int)$count->fetchColumn() >= RESET_MAX_PER_IP) {
    respond(['ok' => false, 'error' => 'درخواست‌ها زیاد شد. یک ساعت دیگر دوباره امتحان کن.'], 429);
  }

  // The answer never says whether the account exists.
  respondThenContinue(['ok' => true]);

  $find = $pdo->prepare('SELECT * FROM hamghalam_users WHERE identifier = ? OR (email <> "" AND email = ?) ORDER BY id LIMIT 5');
  $find->execute([$who, $who]);
  $log = $pdo->prepare('INSERT INTO hamghalam_resets (user_id, token_hash, ip_hash, created_at) VALUES (?, ?, ?, ?)');
  $perUser = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_resets WHERE user_id = ? AND created_at > ?');
  $sent = 0;
  foreach ($find->fetchAll() as $user) {
    if (!empty($user['blocked'])) continue;
    $to = $user['email'] !== '' ? $user['email'] : (cleanEmail($user['identifier']) ?: '');
    $perUser->execute([$user['id'], $now - 3600]);
    if ($to === '' || (int)$perUser->fetchColumn() >= RESET_MAX_PER_USER) continue;
    $token = temporaryPassword();
    $log->execute([$user['id'], hash('sha256', $token), $ip, $now]);
    if (!sendResetMail($to, $user['identifier'], $token)) error_log('hamnevesht: reset mail was not accepted for sending');
    $sent++;
  }
  if ($sent === 0) $log->execute([null, null, $ip, $now]);
  exit;
}

if ($action === 'reset_password' && $method === 'POST') {
  $body = readJsonBody();
  $password = (string)($body['password'] ?? '');
  if (mb_strlen($password) < 8 || !preg_match('/[A-Z]/', $password) || !preg_match('/[a-z]/', $password)) {
    respond(['ok' => false, 'error' => RULE_PASSWORD], 400);
  }
  ensureResetSchema($pdo);

  $pdo->beginTransaction();
  $stmt = $pdo->prepare('SELECT user_id FROM hamghalam_resets WHERE token_hash = ? AND created_at > ? FOR UPDATE');
  $stmt->execute([hash('sha256', (string)($body['token'] ?? '')), time() - RESET_TTL]);
  $uid = (int)$stmt->fetchColumn();
  $get = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $get->execute([$uid]);
  $found = $uid ? $get->execute([$uid]) && ($row = $get->fetch()) : false;
  if (!$found || !empty($row['blocked'])) {
    $pdo->rollBack();
    if ($found) respond(['ok' => false, 'error' => RULE_BLOCKED], 403);
    respond(['ok' => false, 'error' => 'این لینک منقضی شده یا قبلاً استفاده شده است. یک لینک تازه بگیر.'], 410);
  }
  $pdo->prepare('UPDATE hamghalam_users SET password_hash = ?, updated_at = ? WHERE id = ?')
    ->execute([password_hash($password, PASSWORD_DEFAULT), (int)(microtime(true) * 1000), $uid]);
  // Every link of this account dies, not just the one used. The rows stay for the hourly limit.
  $pdo->prepare('UPDATE hamghalam_resets SET token_hash = NULL WHERE user_id = ?')->execute([$uid]);
  $pdo->commit();

  $get->execute([$uid]);
  $user = $get->fetch();
  startUserSession($user);
  respond(['ok' => true, 'user' => formatUserRow($user), 'history' => fetchUserHistory($pdo, $uid)]);
}

if ($action === 'logout' && $method === 'POST') {
  $_SESSION = [];
  session_destroy();
  respond(['ok' => true]);
}

if ($action === 'update_profile' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);

  $body = readJsonBody();
  $now = (int)(microtime(true) * 1000);

  $stmt = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $stmt->execute([$uid]);
  $current = $stmt->fetch();
  if (!$current) respond(['ok' => false, 'error' => 'کاربر پیدا نشد.'], 404);

  $name = isset($body['name']) ? trim((string)$body['name']) : $current['name'];
  $bio = isset($body['bio']) ? trim((string)$body['bio']) : $current['bio'];
  $avatar = isset($body['avatar']) ? trim((string)$body['avatar']) : $current['avatar'];
  $achJson = isset($body['unlockedAchievements']) && is_array($body['unlockedAchievements'])
    ? json_encode(array_values(array_unique($body['unlockedAchievements'])))
    : $current['unlocked_achievements'];
  $private = isset($body['isPrivate']) ? (int)(bool)$body['isPrivate'] : (int)$current['is_private'];
  // Only what changed is checked, so an old name never blocks other settings.
  $flag = $current['flag'];
  $reviewed = (int)$current['reviewed'];
  if ([$name, $bio, $avatar] !== [$current['name'], $current['bio'], $current['avatar']]) {
    [$level, $flag] = checkText($pdo, "{$name}\n{$bio}\n{$avatar}", false);
    if ($level === 'red') respond(['ok' => false, 'error' => RULE_WORDS], 400);
    $reviewed = 0;
  }

  if (isset($body['email'])) {
    $email = cleanEmail($body['email']);
    if ($email === null) respond(['ok' => false, 'error' => 'این ایمیل درست به نظر نمی‌رسد.'], 400);
    ensureResetSchema($pdo);
    $byEmail = strpos($current['identifier'], '@') !== false;
    $old = ($current['email'] ?? '') !== '' ? $current['email'] : ($byEmail ? $current['identifier'] : '');
    // The recovery address decides who can take the account over, so an open session isn't enough to change it.
    if ($email !== $old) {
      if ($email === '' && $byEmail) respond(['ok' => false, 'error' => 'این حساب با ایمیل است و نمی‌تواند بدون ایمیل باشد.'], 400);
      [$tryId, $tries] = noteTry($pdo, 'password-check|' . $uid, 900);
      if ($tries > 8) respond(['ok' => false, 'error' => 'چند بار پشت هم اشتباه وارد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
      if (!password_verify((string)($body['password'] ?? ''), $current['password_hash'])) {
        respond(['ok' => false, 'error' => 'برای تغییر ایمیل، رمز فعلی را درست بنویس.'], 403);
      }
      forgetTry($pdo, $tryId);
      if ($email !== '') {
        if (mb_strlen($email) > 120) respond(['ok' => false, 'error' => 'این ایمیل درست به نظر نمی‌رسد.'], 400);
        $taken = $pdo->prepare('SELECT id FROM hamghalam_users WHERE (identifier = ? OR email = ?) AND id <> ?');
        $taken->execute([$email, $email, $uid]);
        if ($taken->fetch()) respond(['ok' => false, 'error' => 'این ایمیل قبلاً برای حساب دیگری ثبت شده است.'], 409);
        $code = trim((string)($body['code'] ?? ''));
        if ($code === '') {
          sendEmailCode($pdo, 'email|' . $uid . '|' . $email, $email);
          respond(['ok' => true, 'needCode' => true]);
        }
        checkEmailCode($pdo, 'email|' . $uid . '|' . $email, $code);
      }
      $pdo->prepare('UPDATE hamghalam_users SET email = ?, identifier = ? WHERE id = ?')
        ->execute([$email, $byEmail ? $email : $current['identifier'], $uid]);
      // Passwords already sent to the old address stop working.
      $pdo->prepare('UPDATE hamghalam_resets SET token_hash = NULL WHERE user_id = ?')->execute([$uid]);
    }
  }

  $upd = $pdo->prepare(
    'UPDATE hamghalam_users SET name = ?, bio = ?, avatar = ?, unlocked_achievements = ?, is_private = ?, flag = ?, reviewed = ?, updated_at = ? WHERE id = ?'
  );
  $upd->execute([$name ?: $current['name'], $bio, $avatar ?: '✍️', $achJson, $private, $flag, $reviewed, $now, $uid]);

  $stmt->execute([$uid]);
  respond(['ok' => true, 'user' => formatUserRow($stmt->fetch())]);
}

function ensureRoomSchema(PDO $pdo): void {
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_rooms LIKE 'writing_rule'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_rooms ADD COLUMN writing_rule VARCHAR(80) DEFAULT NULL');
  }
}

if ($action === 'save_room' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'برای ذخیره، اول وارد حسابت شو.'], 401);

  $b = readJsonBody();
  $roomCode = strtoupper(trim((string)($b['roomCode'] ?? '')));
  if ($roomCode === '') respond(['ok' => false, 'error' => 'کد اتاق نامعتبر است.'], 400);

  ensureRoomSchema($pdo);
  $now = (int)(microtime(true) * 1000);
  $chaptersJson = json_encode($b['chapters'] ?? [], JSON_UNESCAPED_UNICODE);

  $sql = 'INSERT INTO hamghalam_rooms
    (user_id, room_code, mode, my_name, opp_name, selected_topic, word_goal, duration_min,
     match_started, end_time, book_title, chapters_json, active_chapter_id, my_words, opp_words, status, updated_at, writing_rule)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      mode = VALUES(mode),
      my_name = VALUES(my_name),
      opp_name = VALUES(opp_name),
      selected_topic = VALUES(selected_topic),
      word_goal = VALUES(word_goal),
      duration_min = VALUES(duration_min),
      match_started = VALUES(match_started),
      end_time = VALUES(end_time),
      book_title = VALUES(book_title),
      chapters_json = VALUES(chapters_json),
      active_chapter_id = VALUES(active_chapter_id),
      my_words = VALUES(my_words),
      opp_words = VALUES(opp_words),
      status = VALUES(status),
      updated_at = VALUES(updated_at),
      writing_rule = VALUES(writing_rule)';

  $stmt = $pdo->prepare($sql);
  $stmt->execute([
    $uid,
    $roomCode,
    (string)($b['mode'] ?? 'host'),
    (string)($b['myName'] ?? ''),
    (string)($b['oppName'] ?? ''),
    (string)($b['selectedTopic'] ?? ''),
    (int)($b['wordGoal'] ?? 500),
    (int)($b['durationMin'] ?? 15),
    !empty($b['matchStarted']) ? 1 : 0,
    isset($b['endTime']) && $b['endTime'] !== null ? (int)$b['endTime'] : null,
    (string)($b['bookTitle'] ?? ''),
    $chaptersJson,
    (int)($b['activeChapterId'] ?? 1),
    (int)($b['myWords'] ?? 0),
    (int)($b['oppWords'] ?? 0),
    (string)($b['status'] ?? 'active'),
    $now,
    isset($b['rule']) ? mb_substr((string)$b['rule'], 0, 60) : null,
  ]);

  respond(['ok' => true]);
}

if ($action === 'delete_room' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);

  $b = readJsonBody();
  $roomCode = strtoupper(trim((string)($b['roomCode'] ?? '')));
  $stmt = $pdo->prepare('DELETE FROM hamghalam_rooms WHERE user_id = ? AND room_code = ?');
  $stmt->execute([$uid, $roomCode]);

  respond(['ok' => true]);
}

function ensureGalleryTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_gallery (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED DEFAULT NULL,
    author_name VARCHAR(80) NOT NULL,
    author_avatar VARCHAR(16) NOT NULL DEFAULT "✍️",
    title VARCHAR(160) NOT NULL,
    topic VARCHAR(160) NOT NULL DEFAULT "",
    content LONGTEXT NOT NULL,
    word_count INT UNSIGNED NOT NULL DEFAULT 0,
    likes INT UNSIGNED NOT NULL DEFAULT 0,
    created_at BIGINT UNSIGNED NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  // Set by the author to take a story out of the public gallery without deleting it.
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_gallery LIKE 'hidden'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_gallery ADD COLUMN hidden TINYINT(1) NOT NULL DEFAULT 0');
  }
  // Set by the site admin; the author can't undo it.
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_gallery LIKE 'blocked'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_gallery ADD COLUMN blocked TINYINT(1) NOT NULL DEFAULT 0');
  }
  ensureFlagColumns($pdo, 'hamghalam_gallery');
}

function ensureLikesTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_likes (user_id INT NOT NULL, story_id INT NOT NULL, created_at INT UNSIGNED NOT NULL DEFAULT 0, PRIMARY KEY (user_id, story_id))');
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_likes LIKE 'created_at'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_likes ADD COLUMN created_at INT UNSIGNED NOT NULL DEFAULT 0');
  }
}

// The first 20 accounts that liked a story; likes without a name are only counted.
if ($action === 'story_likers') {
  ensureGalleryTable($pdo);
  ensureLikesTable($pdo);
  $id = (int)(readJsonBody()['id'] ?? 0);
  ensureUserSchema($pdo);
  $story = $pdo->prepare('SELECT likes FROM hamghalam_gallery WHERE id = ? AND hidden = 0 AND blocked = 0 AND (user_id IS NULL OR user_id NOT IN (SELECT id FROM hamghalam_users WHERE blocked = 1))');
  $story->execute([$id]);
  $likes = $story->fetchColumn();
  if ($likes === false) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 404);
  $stmt = $pdo->prepare('SELECT ' . publicUser('u') . ' FROM hamghalam_likes l JOIN hamghalam_users u ON u.id = l.user_id
    WHERE l.story_id = ? AND u.blocked = 0 ORDER BY l.created_at, l.user_id LIMIT 20');
  $stmt->execute([$id]);
  $people = $stmt->fetchAll();
  respond(['ok' => true, 'people' => $people, 'others' => max(0, (int)$likes - count($people))]);
}

if ($action === 'leaderboard') {
  ensureUserSchema($pdo);
  $sql = 'SELECT u.id, ' . publicUser('u') . ',
      COALESCE(SUM(r.my_words), 0) AS total_words,
      COUNT(r.id) AS matches,
      COALESCE(SUM(CASE WHEN r.status IN ("won", "left_won", "past_won") THEN 1 ELSE 0 END), 0) AS wins
    FROM hamghalam_users u
    LEFT JOIN hamghalam_rooms r ON r.user_id = u.id
    WHERE u.blocked = 0
    GROUP BY u.id, u.name, u.avatar, u.masked
    HAVING total_words > 0 AND matches > 0
    ORDER BY total_words DESC, wins DESC, matches DESC, u.id
    LIMIT 10';
  $rows = $pdo->query($sql)->fetchAll();
  respond(['ok' => true, 'leaderboard' => $rows]);
}

// What anyone may see of an account. Never the email, username or rooms; a private one gives no awards or books.
if ($action === 'public_profile') {
  ensureUserSchema($pdo);
  ensureGalleryTable($pdo);
  $stmt = $pdo->prepare('SELECT u.id, ' . publicUser('u') . ", IF(u.masked = 1, '', u.bio) AS bio, u.is_private, u.unlocked_achievements FROM hamghalam_users u WHERE u.id = ? AND u.blocked = 0");
  $stmt->execute([(int)(readJsonBody()['id'] ?? 0)]);
  $row = $stmt->fetch();
  if (!$row) respond(['ok' => false, 'error' => 'این پروفایل پیدا نشد.'], 404);
  $person = [
    'id' => (int)$row['id'],
    'name' => $row['name'],
    'avatar' => $row['avatar'],
    'bio' => $row['bio'],
    'private' => (bool)$row['is_private'],
  ];
  if (!$person['private']) {
    $awards = json_decode($row['unlocked_achievements'] ?? '[]', true);
    $person['awards'] = is_array($awards) ? array_values($awards) : [];
    $books = $pdo->prepare('SELECT id, title, topic, word_count, likes FROM hamghalam_gallery
      WHERE user_id = ? AND hidden = 0 AND blocked = 0 ORDER BY created_at DESC, id DESC LIMIT 100');
    $books->execute([$person['id']]);
    $person['books'] = $books->fetchAll();
  }
  respond(['ok' => true, 'person' => $person]);
}

// The text of one book from a public profile.
if ($action === 'profile_book') {
  ensureUserSchema($pdo);
  ensureGalleryTable($pdo);
  $stmt = $pdo->prepare('SELECT g.content, g.likes FROM hamghalam_gallery g JOIN hamghalam_users u ON u.id = g.user_id
    WHERE g.id = ? AND g.hidden = 0 AND g.blocked = 0 AND u.blocked = 0 AND u.is_private = 0');
  $stmt->execute([(int)(readJsonBody()['id'] ?? 0)]);
  $book = $stmt->fetch();
  if (!$book) respond(['ok' => false, 'error' => 'این کتاب دیگر در گالری نیست.'], 404);
  respond(['ok' => true, 'content' => $book['content'], 'likes' => (int)$book['likes']]);
}

if ($action === 'gallery') {
  ensureGalleryTable($pdo);
  ensureUserSchema($pdo);
  $stmt = $pdo->query("SELECT g.id, g.user_id, IF(u.masked = 1, '" . MASKED_NAME . "', g.author_name) AS author_name, IF(u.masked = 1, '" . MASKED_AVATAR . "', g.author_avatar) AS author_avatar,
      g.title, g.topic, g.content, g.word_count, g.likes, g.created_at
    FROM hamghalam_gallery g LEFT JOIN hamghalam_users u ON u.id = g.user_id
    WHERE g.hidden = 0 AND g.blocked = 0 AND (g.user_id IS NULL OR COALESCE(u.blocked, 0) = 0) ORDER BY g.likes DESC, g.created_at DESC LIMIT 30");
  respond(['ok' => true, 'stories' => $stmt->fetchAll()]);
}

if ($action === 'my_stories') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);
  ensureGalleryTable($pdo);
  $stmt = $pdo->prepare('SELECT id, title, word_count, likes, created_at, hidden, blocked, reviewed FROM hamghalam_gallery WHERE user_id = ? ORDER BY created_at DESC LIMIT 100');
  $stmt->execute([$uid]);
  respond(['ok' => true, 'stories' => $stmt->fetchAll()]);
}

if ($action === 'set_story_visibility' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);
  ensureGalleryTable($pdo);
  $b = readJsonBody();
  // Only the author's own row can change.
  $pdo->prepare('UPDATE hamghalam_gallery SET hidden = ? WHERE id = ? AND user_id = ?')
    ->execute([empty($b['visible']) ? 1 : 0, (int)($b['id'] ?? 0), $uid]);
  respond(['ok' => true]);
}

if ($action === 'publish_story' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'برای انتشار در گالری، اول وارد حسابت شو.'], 401);
  if (!siteSettings($pdo)['publish']) respond(['ok' => false, 'error' => 'انتشار در گالری فعلاً بسته است.'], 403);
  ensureGalleryTable($pdo);
  $b = readJsonBody();
  $title = mb_substr(trim((string)($b['title'] ?? '')), 0, 160);
  $topic = mb_substr(trim((string)($b['topic'] ?? '')), 0, 160);
  $content = trim((string)($b['content'] ?? ''));
  if (mb_strlen($content) > 200000) respond(['ok' => false, 'error' => 'این داستان برای گالری خیلی بلند است.'], 400);
  // The name and picture come from the account, so nobody can publish as someone else.
  $me = $pdo->prepare('SELECT name, avatar FROM hamghalam_users WHERE id = ?');
  $me->execute([$uid]);
  $author = $me->fetch();
  $authorName = mb_substr((string)$author['name'], 0, 80);
  $authorAvatar = mb_substr((string)$author['avatar'], 0, 16) ?: '✍️';
  $wordCount = (int)($b['wordCount'] ?? 0);
  if ($title === '' || $content === '') {
    respond(['ok' => false, 'error' => 'عنوان و متن داستان برای انتشار الزامی است.'], 400);
  }
  $same = $pdo->prepare('SELECT id, blocked FROM hamghalam_gallery WHERE user_id = ? AND title = ? AND content = ? LIMIT 1');
  $same->execute([$uid, $title, $content]);
  if ($found = $same->fetch()) {
    // Publishing it again puts a hidden story back.
    $pdo->prepare('UPDATE hamghalam_gallery SET hidden = 0 WHERE id = ?')->execute([$found['id']]);
    respond(['ok' => true, 'id' => (int)$found['id'], 'held' => (bool)$found['blocked']]);
  }
  if (noteTry($pdo, 'publish|' . $uid, 3600)[1] > 10) {
    respond(['ok' => false, 'error' => 'در یک ساعت گذشته زیاد منتشر کرده‌ای. کمی بعد دوباره امتحان کن.'], 429);
  }
  // Red words keep it out of the gallery until the admin has read it.
  [$level, $flag] = checkText($pdo, "{$title}\n{$topic}\n{$content}", true);
  if ($level === 'mild') $flag = '';
  $held = $level === 'red';
  $now = (int)(microtime(true) * 1000);
  $stmt = $pdo->prepare('INSERT INTO hamghalam_gallery (user_id, author_name, author_avatar, title, topic, content, word_count, likes, created_at, blocked, flag) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)');
  $stmt->execute([$uid, $authorName, $authorAvatar, $title, $topic, $content, $wordCount, $now, $held ? 1 : 0, $flag]);
  respond(['ok' => true, 'id' => (int)$pdo->lastInsertId(), 'held' => $held]);
}

const REPORT_REASONS = ['insult' => 'فحش یا توهین', 'sexual' => 'محتوای جنسی', 'politics' => 'سیاسی', 'threat' => 'تهدید یا آزار', 'spam' => 'تبلیغ', 'copy' => 'کپی از نوشتهٔ کس دیگر', 'other' => 'چیز دیگر'];

// One report per account. Enough of them hide the story, or the name, picture and bio, until the admin decides.
if ($action === 'report' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);
  $site = siteSettings($pdo);
  if (!$site['report']) respond(['ok' => false, 'error' => 'گزارش فعلاً بسته است.'], 403);
  ensureGalleryTable($pdo);
  ensureReportsTable($pdo);
  $b = readJsonBody();
  $id = (int)($b['id'] ?? 0);
  $kind = (string)($b['kind'] ?? '');
  $reason = (string)($b['reason'] ?? '');
  if (!isset(REPORT_REASONS[$reason]) || !in_array($kind, ['story', 'profile'], true)) respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  $find = $pdo->prepare($kind === 'story'
    ? 'SELECT user_id FROM hamghalam_gallery WHERE id = ? AND hidden = 0 AND blocked = 0'
    : 'SELECT id FROM hamghalam_users WHERE id = ? AND blocked = 0');
  $find->execute([$id]);
  $owner = $find->fetchColumn();
  if ($owner === false) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 404);
  if ((int)$owner === $uid) respond(['ok' => false, 'error' => 'این مال خودت است.'], 400);
  if (noteTry($pdo, 'report|' . $uid, 86400)[1] > 20) respond(['ok' => false, 'error' => 'امروز زیاد گزارش داده‌ای. فردا دوباره امتحان کن.'], 429);
  $pdo->prepare('INSERT IGNORE INTO hamghalam_reports (kind, target_id, user_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    ->execute([$kind, $id, $uid, $reason, mb_substr(trim((string)($b['note'] ?? '')), 0, 200), time()]);
  $open = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_reports r JOIN hamghalam_users u ON u.id = r.user_id WHERE r.kind = ? AND r.target_id = ? AND r.closed = 0 AND u.blocked = 0');
  $open->execute([$kind, $id]);
  if ((int)$open->fetchColumn() >= $site['reports']) {
    $pdo->prepare($kind === 'story'
      ? 'UPDATE hamghalam_gallery SET blocked = 1 WHERE id = ? AND reviewed = 0'
      : 'UPDATE hamghalam_users SET masked = 1 WHERE id = ? AND reviewed = 0')->execute([$id]);
  }
  respond(['ok' => true]);
}

if ($action === 'like_story' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);
  if (!siteSettings($pdo)['likes']) respond(['ok' => false, 'error' => 'لایک فعلاً بسته است.'], 403);
  ensureGalleryTable($pdo);
  $b = readJsonBody();
  $id = (int)($b['id'] ?? 0);
  if ($id <= 0) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 400);
  // Remembered per account, so logging out and in again doesn't add another like.
  ensureLikesTable($pdo);
  $mark = $pdo->prepare('INSERT IGNORE INTO hamghalam_likes (user_id, story_id, created_at) VALUES (?, ?, ?)');
  $mark->execute([$uid, $id, time()]);
  $first = empty($_SESSION['liked'][$id]) && $mark->rowCount() === 1;
  if ($first) {
    $stmt = $pdo->prepare('UPDATE hamghalam_gallery SET likes = likes + 1 WHERE id = ?');
    $stmt->execute([$id]);
    $_SESSION['liked'][$id] = true;
  }
  $get = $pdo->prepare('SELECT likes FROM hamghalam_gallery WHERE id = ?');
  $get->execute([$id]);
  $row = $get->fetch();
  respond(['ok' => true, 'likes' => (int)($row['likes'] ?? 0)]);
}

// ---- Admin panel (admin.html) ----
// Admins live only in the database (table hamghalam_admins: username, password hash). Nothing about them is in the code.
const ADMIN_IDLE = 2 * 60 * 60;
const TOTP_STEP = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function ensureAdminTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_admins (
    username VARCHAR(60) NOT NULL PRIMARY KEY,
    password_hash VARCHAR(255) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_admins LIKE 'totp_secret'")->fetch()) {
    $pdo->exec("ALTER TABLE hamghalam_admins ADD COLUMN totp_secret VARCHAR(64) NOT NULL DEFAULT '',
      ADD COLUMN totp_last INT UNSIGNED NOT NULL DEFAULT 0,
      ADD COLUMN backup_codes VARCHAR(1000) NOT NULL DEFAULT ''");
  }
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_admin_log (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    admin VARCHAR(60) NOT NULL,
    what VARCHAR(255) NOT NULL,
    created_at INT UNSIGNED NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

function adminRow(PDO $pdo, string $username): ?array {
  $get = $pdo->prepare('SELECT * FROM hamghalam_admins WHERE username = ?');
  $get->execute([$username]);
  return $get->fetch() ?: null;
}

// Changes with the password and with two-step sign-in, which ends every other admin session.
function adminMark(array $admin): string {
  return passwordMark($admin['password_hash'] . '|' . $admin['totp_secret']);
}

function logAdmin(PDO $pdo, string $admin, string $what): void {
  $pdo->prepare('INSERT INTO hamghalam_admin_log (admin, what, created_at) VALUES (?, ?, ?)')
    ->execute([$admin, mb_substr($what, 0, 250), time()]);
}

// The signed-in admin, or nobody: idle sessions end, and so do sessions from before a password change.
function requireAdmin(PDO $pdo): string {
  ensureAdminTable($pdo);
  $admin = $_SESSION['hn_admin'] ?? null;
  if ($admin && time() - $admin['seen'] < ADMIN_IDLE) {
    $row = adminRow($pdo, $admin['name']);
    if ($row && hash_equals(adminMark($row), $admin['mark'])) {
      $_SESSION['hn_admin']['seen'] = time();
      return $admin['name'];
    }
  }
  unset($_SESSION['hn_admin']);
  respond(['ok' => false, 'error' => 'دوباره وارد شو.'], 401);
}

// Time codes as authenticator apps make them (RFC 6238, SHA-1, 6 digits).
function totpCode(string $secret, int $step): string {
  $bits = '';
  foreach (str_split($secret) as $c) $bits .= str_pad(decbin((int)strpos(BASE32, $c)), 5, '0', STR_PAD_LEFT);
  $key = '';
  foreach (str_split($bits, 8) as $byte) if (strlen($byte) === 8) $key .= chr(bindec($byte));
  $mac = hash_hmac('sha1', pack('J', $step), $key, true);
  $at = ord($mac[19]) & 15;
  $n = unpack('N', substr($mac, $at, 4))[1] & 0x7fffffff;
  return str_pad((string)($n % 1000000), 6, '0', STR_PAD_LEFT);
}

// The time step the code belongs to, allowing a phone clock that is half a minute off; null if wrong.
function totpStep(string $secret, string $code): ?int {
  $now = intdiv(time(), TOTP_STEP);
  foreach ([$now - 1, $now, $now + 1] as $step) if (hash_equals(totpCode($secret, $step), $code)) return $step;
  return null;
}

function plainCode($value): string {
  $code = strtr((string)$value, ['۰'=>'0','۱'=>'1','۲'=>'2','۳'=>'3','۴'=>'4','۵'=>'5','۶'=>'6','۷'=>'7','۸'=>'8','۹'=>'9','٠'=>'0','١'=>'1','٢'=>'2','٣'=>'3','٤'=>'4','٥'=>'5','٦'=>'6','٧'=>'7','٨'=>'8','٩'=>'9']);
  return strtolower(preg_replace('/[\s-]+/', '', $code));
}

// A code from the app works once; so does each backup code.
function useSecondStep(PDO $pdo, array $admin, string $code): bool {
  $name = $admin['username'];
  if (preg_match('/^\d{6}$/', $code)) {
    $step = totpStep($admin['totp_secret'], $code);
    if ($step === null) return false;
    $take = $pdo->prepare('UPDATE hamghalam_admins SET totp_last = ? WHERE username = ? AND totp_last < ?');
    $take->execute([$step, $name, $step]);
    return $take->rowCount() === 1;
  }
  $left = json_decode($admin['backup_codes'], true) ?: [];
  $at = array_search(hash('sha256', $code), $left, true);
  if ($at === false) return false;
  unset($left[$at]);
  $take = $pdo->prepare('UPDATE hamghalam_admins SET backup_codes = ? WHERE username = ? AND backup_codes = ?');
  $take->execute([json_encode(array_values($left)), $name, $admin['backup_codes']]);
  if ($take->rowCount() !== 1) return false;
  logAdmin($pdo, $name, 'ورود با کد پشتیبان');
  return true;
}

// Asked again before security settings change, with its own limit on guesses.
function confirmAdminPassword(PDO $pdo, string $name, string $password): array {
  [$try, $count] = noteTry($pdo, 'admin-password|' . $name, 900);
  if ($count > 8) respond(['ok' => false, 'error' => 'تلاش‌ها زیاد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
  $row = adminRow($pdo, $name);
  if (!$row || !password_verify($password, $row['password_hash'])) {
    respond(['ok' => false, 'error' => 'رمز فعلی درست نیست.'], 403);
  }
  forgetTry($pdo, $try);
  return $row;
}

// The admins' own chat. chat_seen is the last message each admin has read.
const ADMIN_CHAT_PAGE = 100;

function ensureAdminChat(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_admin_chat (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    admin VARCHAR(60) NOT NULL,
    body TEXT NOT NULL,
    created_at INT UNSIGNED NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  if (!$pdo->query("SHOW COLUMNS FROM hamghalam_admins LIKE 'chat_seen'")->fetch()) {
    $pdo->exec('ALTER TABLE hamghalam_admins ADD COLUMN chat_seen INT UNSIGNED NOT NULL DEFAULT 0');
  }
}

function requireStrongAdminPassword(string $password): void {
  if (mb_strlen($password) < 12 || !preg_match('/[A-Z]/', $password) || !preg_match('/[a-z]/', $password)) {
    respond(['ok' => false, 'error' => 'رمز تازه دست‌کم ۱۲ کاراکتر، با حرف بزرگ و کوچک انگلیسی باشد.'], 400);
  }
}

function ensureAdminData(PDO $pdo): void {
  ensureUserSchema($pdo);
  ensureGalleryTable($pdo);
  ensureLikesTable($pdo);
  ensureReportsTable($pdo);
}

function closeReports(PDO $pdo, string $kind, int $id): void {
  ensureReportsTable($pdo);
  $pdo->prepare('UPDATE hamghalam_reports SET closed = 1 WHERE kind = ? AND target_id = ?')->execute([$kind, $id]);
}

// What waits for a decision: flagged by the filter, or reported since the last decision.
function reviewQueue(PDO $pdo): array {
  $reports = [];
  foreach ($pdo->query('SELECT r.kind, r.target_id, r.reason, r.note, r.created_at, u.name FROM hamghalam_reports r JOIN hamghalam_users u ON u.id = r.user_id
    WHERE r.closed = 0 ORDER BY r.created_at')->fetchAll() as $r) {
    $reports[$r['kind']][(int)$r['target_id']][] = ['reason' => REPORT_REASONS[$r['reason']] ?? $r['reason'], 'note' => $r['note'], 'by' => $r['name'], 'at' => (int)$r['created_at']];
  }
  $open = "SELECT target_id FROM hamghalam_reports WHERE closed = 0 AND kind = ";
  $stories = $pdo->query("SELECT id, title, author_name, content, blocked AS off, flag, reviewed FROM hamghalam_gallery
    WHERE (flag <> '' AND reviewed = 0) OR id IN ({$open} 'story') ORDER BY created_at DESC LIMIT 200")->fetchAll();
  $people = $pdo->query("SELECT id, name, avatar, bio, masked AS off, flag, reviewed FROM hamghalam_users
    WHERE (flag <> '' AND reviewed = 0) OR id IN ({$open} 'profile') ORDER BY updated_at DESC LIMIT 200")->fetchAll();
  $add = function (string $kind, array $rows) use ($reports): array {
    return array_map(fn($row) => ['kind' => $kind, 'flag' => $row['reviewed'] ? '' : $row['flag'], 'reports' => $reports[$kind][(int)$row['id']] ?? []] + $row, $rows);
  };
  return array_merge($add('story', $stories), $add('profile', $people));
}

function adminTarget(PDO $pdo, int $id): array {
  $get = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $get->execute([$id]);
  $user = $get->fetch();
  if (!$user) respond(['ok' => false, 'error' => 'کاربر پیدا نشد.'], 404);
  return $user;
}

if (strpos((string)$action, 'admin_') === 0) {
  // Changes only come as JSON from our own page, which another site can't send with the cookie.
  if ($method === 'POST' && stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json') !== 0) {
    respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  }
}

if ($action === 'admin_login' && $method === 'POST') {
  ensureAdminTable($pdo);
  $body = readJsonBody();
  $username = trim((string)($body['username'] ?? ''));
  [$pairTry, $pairCount] = noteTry($pdo, 'admin|' . clientIp(), 900);
  [$allTry, $allCount] = noteTry($pdo, 'admin-all', 3600);
  if ($pairCount > 5 || $allCount > 60) respond(['ok' => false, 'error' => 'تلاش‌ها زیاد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
  $admin = adminRow($pdo, $username);
  if (!$admin || !password_verify((string)($body['password'] ?? ''), $admin['password_hash'])) {
    if ($admin) logAdmin($pdo, $admin['username'], 'رمز اشتباه در ورود');
    respond(['ok' => false, 'error' => 'نام کاربری یا رمز عبور اشتباه است.'], 401);
  }
  if ($admin['totp_secret'] !== '') {
    $code = plainCode($body['code'] ?? '');
    if ($code === '') {
      forgetTry($pdo, $pairTry); forgetTry($pdo, $allTry);
      respond(['ok' => true, 'needCode' => true]);
    }
    // A wrong code stays counted, so the second step can't be guessed either.
    if (!useSecondStep($pdo, $admin, $code)) {
      logAdmin($pdo, $admin['username'], 'کد دومرحله‌ای اشتباه');
      respond(['ok' => false, 'error' => 'کد درست نیست.'], 401);
    }
  }
  forgetTry($pdo, $pairTry); forgetTry($pdo, $allTry);
  session_regenerate_id(true);
  $_SESSION['hn_admin'] = ['name' => $admin['username'], 'mark' => adminMark($admin), 'seen' => time()];
  logAdmin($pdo, $admin['username'], 'ورود به پنل');
  respond(['ok' => true]);
}

if ($action === 'admin_logout' && $method === 'POST') {
  unset($_SESSION['hn_admin']);
  respond(['ok' => true]);
}

if ($action === 'admin_data') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  $count = fn(string $sql): int => (int)$pdo->query($sql)->fetchColumn();
  $now = time();
  $since = fn(int $days): int => ($now - $days * 86400) * 1000;
  $seen = fn(int $days): int => $count('SELECT COUNT(*) FROM hamghalam_users WHERE last_seen > ' . ($now - $days * 86400));
  $new = fn(int $days): int => $count('SELECT COUNT(*) FROM hamghalam_users WHERE created_at > ' . $since($days));
  // Days are counted in Tehran time (UTC+3:30).
  $today = intdiv($now + 12600, 86400);
  $perDay = function (string $table, string $column) use ($pdo, $today): array {
    $days = array_fill(0, 30, 0);
    $from = (($today - 29) * 86400 - 12600) * 1000;
    $rows = $pdo->query("SELECT FLOOR(({$column} / 1000 + 12600) / 86400) AS d, COUNT(*) AS n FROM {$table} WHERE {$column} >= {$from} GROUP BY d");
    foreach ($rows->fetchAll() as $r) {
      $at = (int)$r['d'] - ($today - 29);
      if ($at >= 0 && $at < 30) $days[$at] = (int)$r['n'];
    }
    return $days;
  };
  $admin = adminRow($pdo, $name);
  respond([
    'ok' => true,
    'stats' => [
      'users' => $count('SELECT COUNT(*) FROM hamghalam_users'),
      'newToday' => $new(1), 'newWeek' => $new(7), 'newMonth' => $new(30),
      'activeDay' => $seen(1), 'activeWeek' => $seen(7), 'activeMonth' => $seen(30),
      'blocked' => $count('SELECT COUNT(*) FROM hamghalam_users WHERE blocked = 1'),
      'noEmail' => $count("SELECT COUNT(*) FROM hamghalam_users WHERE email = '' AND identifier NOT LIKE '%@%'"),
      'racers' => $count('SELECT COUNT(DISTINCT user_id) FROM hamghalam_rooms'),
      'races' => $count('SELECT COUNT(*) FROM hamghalam_rooms'),
      'words' => $count('SELECT COALESCE(SUM(my_words), 0) FROM hamghalam_rooms'),
      'avgWords' => $count('SELECT COALESCE(ROUND(AVG(my_words)), 0) FROM hamghalam_rooms'),
      'stories' => $count('SELECT COUNT(*) FROM hamghalam_gallery'),
      'likes' => $count('SELECT COALESCE(SUM(likes), 0) FROM hamghalam_gallery'),
    ],
    'signups' => $perDay('hamghalam_users', 'created_at'),
    'racesByDay' => $perDay('hamghalam_rooms', 'updated_at'),
    'topWriters' => $pdo->query('SELECT u.name, u.avatar, SUM(r.my_words) AS words, COUNT(*) AS races
      FROM hamghalam_rooms r JOIN hamghalam_users u ON u.id = r.user_id
      GROUP BY u.id, u.name, u.avatar HAVING SUM(r.my_words) > 0 ORDER BY words DESC LIMIT 10')->fetchAll(),
    'topTopics' => $pdo->query("SELECT selected_topic AS topic, COUNT(*) AS n FROM hamghalam_rooms
      WHERE selected_topic <> '' GROUP BY selected_topic ORDER BY n DESC LIMIT 10")->fetchAll(),
    'users' => $pdo->query('SELECT u.id, u.name, u.avatar, u.identifier, u.email, u.created_at, u.last_seen, u.blocked,
        (SELECT COUNT(*) FROM hamghalam_rooms r WHERE r.user_id = u.id) AS races,
        (SELECT COALESCE(SUM(r.my_words), 0) FROM hamghalam_rooms r WHERE r.user_id = u.id) AS words,
        (SELECT COUNT(*) FROM hamghalam_gallery g WHERE g.user_id = u.id) AS stories
      FROM hamghalam_users u ORDER BY u.created_at DESC LIMIT 1000')->fetchAll(),
    'stories' => $pdo->query('SELECT id, user_id, author_name, title, content, word_count, likes, created_at, hidden, blocked
      FROM hamghalam_gallery ORDER BY created_at DESC LIMIT 200')->fetchAll(),
    'log' => $pdo->query('SELECT admin, what, created_at FROM hamghalam_admin_log ORDER BY id DESC LIMIT 100')->fetchAll(),
    'rules' => enabledRules($pdo), 'site' => siteSettings($pdo),
    'queue' => reviewQueue($pdo), 'words' => wordLists($pdo),
    'admins' => $pdo->query('SELECT username FROM hamghalam_admins ORDER BY username')->fetchAll(PDO::FETCH_COLUMN),
    'twoStep' => $admin['totp_secret'] !== '',
    'backupLeft' => count(json_decode($admin['backup_codes'], true) ?: []),
  ]);
}

// One account in detail. The text of private races is not sent: only their numbers.
if ($action === 'admin_user' && $method === 'POST') {
  requireAdmin($pdo);
  ensureAdminData($pdo);
  $id = (int)(readJsonBody()['id'] ?? 0);
  $user = adminTarget($pdo, $id);
  $races = $pdo->prepare('SELECT room_code, selected_topic, my_words, word_goal, status, updated_at FROM hamghalam_rooms WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20');
  $races->execute([$id]);
  $given = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_likes WHERE user_id = ?');
  $given->execute([$id]);
  $got = $pdo->prepare('SELECT COALESCE(SUM(likes), 0) FROM hamghalam_gallery WHERE user_id = ?');
  $got->execute([$id]);
  respond([
    'ok' => true,
    'bio' => $user['bio'],
    'likesGiven' => (int)$given->fetchColumn(),
    'likesGot' => (int)$got->fetchColumn(),
    'races' => $races->fetchAll(),
  ]);
}

if ($action === 'admin_block' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  $body = readJsonBody();
  $user = adminTarget($pdo, (int)($body['id'] ?? 0));
  $block = !empty($body['blocked']) ? 1 : 0;
  $pdo->prepare('UPDATE hamghalam_users SET blocked = ? WHERE id = ?')->execute([$block, $user['id']]);
  // Temporary passwords already sent stop working.
  if ($block) $pdo->prepare('UPDATE hamghalam_resets SET token_hash = NULL WHERE user_id = ?')->execute([$user['id']]);
  logAdmin($pdo, $name, ($block ? 'مسدود کرد: ' : 'رفع مسدودی: ') . $user['identifier']);
  respond(['ok' => true]);
}

// The same temporary password the user would get from "forgot my password". The admin never sees it.
if ($action === 'admin_send_reset' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  $user = adminTarget($pdo, (int)(readJsonBody()['id'] ?? 0));
  if (!empty($user['blocked'])) respond(['ok' => false, 'error' => 'اول مسدودی این حساب را بردار.'], 409);
  $to = $user['email'] !== '' ? $user['email'] : (cleanEmail($user['identifier']) ?: '');
  if ($to === '') respond(['ok' => false, 'error' => 'این حساب ایمیل ندارد.'], 409);
  $recent = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_resets WHERE user_id = ? AND created_at > ?');
  $recent->execute([$user['id'], time() - 3600]);
  if ((int)$recent->fetchColumn() >= RESET_MAX_PER_USER) respond(['ok' => false, 'error' => 'برای این حساب زیاد فرستاده شده. یک ساعت دیگر امتحان کن.'], 429);
  $token = temporaryPassword();
  $pdo->prepare('INSERT INTO hamghalam_resets (user_id, token_hash, ip_hash, created_at) VALUES (?, ?, ?, ?)')
    ->execute([$user['id'], hash('sha256', $token), hash('sha256', 'hamnevesht|admin'), time()]);
  if (!sendResetMail($to, $user['identifier'], $token)) respond(['ok' => false, 'error' => 'ایمیل فرستاده نشد. کمی بعد دوباره امتحان کن.'], 503);
  logAdmin($pdo, $name, 'ایمیل تغییر رمز فرستاد: ' . $user['identifier']);
  respond(['ok' => true]);
}

if ($action === 'admin_story' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureGalleryTable($pdo);
  $body = readJsonBody();
  $id = (int)($body['id'] ?? 0);
  $op = (string)($body['op'] ?? '');
  $story = $pdo->prepare('SELECT title FROM hamghalam_gallery WHERE id = ?');
  $story->execute([$id]);
  $title = $story->fetchColumn();
  if ($title === false) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 404);
  if ($op === 'hide' || $op === 'show') {
    $pdo->prepare('UPDATE hamghalam_gallery SET blocked = ?, reviewed = 1 WHERE id = ?')->execute([$op === 'hide' ? 1 : 0, $id]);
    closeReports($pdo, 'story', $id);
  } elseif ($op === 'delete') {
    ensureLikesTable($pdo);
    $pdo->prepare('DELETE FROM hamghalam_likes WHERE story_id = ?')->execute([$id]);
    $pdo->prepare('DELETE FROM hamghalam_gallery WHERE id = ?')->execute([$id]);
    closeReports($pdo, 'story', $id);
  } else {
    respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  }
  logAdmin($pdo, $name, ['hide' => 'داستان را پنهان کرد: ', 'show' => 'داستان را برگرداند: ', 'delete' => 'داستان را حذف کرد: '][$op] . $title);
  respond(['ok' => true]);
}

if ($action === 'admin_profile' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  $body = readJsonBody();
  $user = adminTarget($pdo, (int)($body['id'] ?? 0));
  $mask = !empty($body['masked']) ? 1 : 0;
  $pdo->prepare('UPDATE hamghalam_users SET masked = ?, reviewed = 1 WHERE id = ?')->execute([$mask, $user['id']]);
  closeReports($pdo, 'profile', (int)$user['id']);
  logAdmin($pdo, $name, ($mask ? 'نام و معرفی را پنهان کرد: ' : 'نام و معرفی را تأیید کرد: ') . $user['identifier']);
  respond(['ok' => true]);
}

if ($action === 'admin_words' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  $key = (string)($body['key'] ?? '');
  $lists = wordLists($pdo);
  if (!isset($lists[$key])) respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  $label = $lists[$key]['label'];
  $saved = [];
  foreach ($lists as $k => $list) {
    $saved[$k] = ['on' => $list['on']] + ($list['edited'] ? array_intersect_key($list, array_flip(WORD_LEVELS)) : []);
  }
  if (isset($body['on'])) {
    $saved[$key]['on'] = (bool)$body['on'];
    $what = $body['on'] ? 'روشن کرد' : 'خاموش کرد';
  } elseif (!empty($body['reset'])) {
    $saved[$key] = ['on' => $saved[$key]['on']];
    $what = 'به فهرست اولیه برگرداند';
  } else {
    foreach (WORD_LEVELS as $level) {
      $words = preg_split('/[،,\n]+/u', mb_substr((string)($body[$level] ?? ''), 0, 30000));
      $words = array_values(array_unique(array_filter(array_map('trim', $words), fn($w) => $w !== '')));
      foreach ($words as $w) {
        if (mb_strlen($w) > 60 || preg_match_all('/\p{L}/u', $w) < 2) {
          respond(['ok' => false, 'error' => '«' . mb_substr($w, 0, 60) . '» باید دست‌کم ۲ حرف و حداکثر ۶۰ حرف داشته باشد.'], 400);
        }
      }
      if (count($words) > 1000) respond(['ok' => false, 'error' => 'هر فهرست حداکثر ۱۰۰۰ کلمه جا دارد.'], 400);
      $saved[$key][$level] = $words;
    }
    $what = 'ویرایش کرد';
  }
  saveSetting($pdo, 'words', $saved);
  logAdmin($pdo, $name, "فهرست «{$label}» را {$what}");
  respond(['ok' => true]);
}

if ($action === 'admin_check_text' && $method === 'POST') {
  requireAdmin($pdo);
  [$level, $flag] = checkText($pdo, mb_substr((string)(readJsonBody()['text'] ?? ''), 0, 20000), true);
  respond(['ok' => true, 'level' => $level, 'flag' => $flag]);
}

// Runs the current lists over everything already published that the admin hasn't decided on.
if ($action === 'admin_rescan' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  if (!siteSettings($pdo)['filter']) respond(['ok' => false, 'error' => 'اول فیلتر کلمه‌ها را روشن کن.'], 409);
  set_time_limit(120);
  $found = 0;
  $save = $pdo->prepare('UPDATE hamghalam_gallery SET flag = ?, blocked = GREATEST(blocked, ?) WHERE id = ?');
  // By id, a few at a time: long stories don't have to fit in memory together.
  for ($last = 0; $rows = $pdo->query("SELECT id, title, topic, content FROM hamghalam_gallery WHERE reviewed = 0 AND id > {$last} ORDER BY id LIMIT 50")->fetchAll();) {
    foreach ($rows as $row) {
      [$level, $flag] = checkText($pdo, "{$row['title']}\n{$row['topic']}\n{$row['content']}", true);
      if ($level === 'mild') $level = $flag = '';
      $save->execute([$flag, $level === 'red' ? 1 : 0, $row['id']]);
      $found += $level !== '' ? 1 : 0;
      $last = (int)$row['id'];
    }
  }
  $save = $pdo->prepare('UPDATE hamghalam_users SET flag = ?, masked = GREATEST(masked, ?) WHERE id = ?');
  foreach ($pdo->query('SELECT id, name, bio, avatar FROM hamghalam_users WHERE reviewed = 0')->fetchAll() as $row) {
    [$level, $flag] = checkText($pdo, "{$row['name']}\n{$row['bio']}\n{$row['avatar']}", false);
    $save->execute([$flag, $level === 'red' ? 1 : 0, $row['id']]);
    $found += $level !== '' ? 1 : 0;
  }
  logAdmin($pdo, $name, "نوشته‌های قبلی را با فیلتر بررسی کرد: {$found} مورد");
  respond(['ok' => true, 'found' => $found]);
}

if ($action === 'admin_delete_user' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminData($pdo);
  $user = adminTarget($pdo, (int)(readJsonBody()['id'] ?? 0));
  $id = (int)$user['id'];
  $pdo->beginTransaction();
  $pdo->prepare('DELETE FROM hamghalam_likes WHERE user_id = ? OR story_id IN (SELECT id FROM hamghalam_gallery WHERE user_id = ?)')->execute([$id, $id]);
  foreach (['hamghalam_gallery', 'hamghalam_rooms', 'hamghalam_resets'] as $table) {
    $pdo->prepare("DELETE FROM {$table} WHERE user_id = ?")->execute([$id]);
  }
  $pdo->prepare("DELETE FROM hamghalam_reports WHERE user_id = ? OR (kind = 'profile' AND target_id = ?)")->execute([$id, $id]);
  $pdo->prepare('DELETE FROM hamghalam_users WHERE id = ?')->execute([$id]);
  logAdmin($pdo, $name, 'حساب را حذف کرد: ' . $user['identifier']);
  $pdo->commit();
  respond(['ok' => true]);
}

if ($action === 'admin_rule' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  $rule = (string)($body['rule'] ?? '');
  if (!isset(WRITING_RULES[$rule])) respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  $on = !empty($body['on']);
  $rules = array_diff(enabledRules($pdo), [$rule]);
  if ($on) $rules[] = $rule;
  saveSetting($pdo, 'rules', array_values($rules));
  logAdmin($pdo, $name, ($on ? 'قانون نوشته را روشن کرد: ' : 'قانون نوشته را خاموش کرد: ') . WRITING_RULES[$rule]);
  respond(['ok' => true]);
}

if ($action === 'admin_site' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  $key = (string)($body['key'] ?? '');
  $site = siteSettings($pdo);
  if (isset(SITE_SWITCHES[$key])) {
    $site[$key] = !empty($body['value']);
    $what = ($site[$key] ? 'روشن کرد: ' : 'خاموش کرد: ') . SITE_SWITCHES[$key];
  } elseif (isset(SITE_LIMITS[$key])) {
    [$label, $min, $max] = SITE_LIMITS[$key];
    $value = (int)($body['value'] ?? 0);
    if ($value < $min || $value > $max) respond(['ok' => false, 'error' => "{$label} باید بین {$min} و {$max} باشد."], 400);
    $site[$key] = $value;
    $what = "{$label} را گذاشت: {$value}";
  } else {
    respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  }
  saveSetting($pdo, 'site', $site);
  logAdmin($pdo, $name, $what);
  respond(['ok' => true]);
}

// New messages since "after", or a page of older ones from "before".
if ($action === 'admin_chat' && $method === 'POST') {
  // The page asks by itself every few seconds, which must not keep an idle session alive.
  $idleFrom = $_SESSION['hn_admin']['seen'] ?? 0;
  $name = requireAdmin($pdo);
  $_SESSION['hn_admin']['seen'] = $idleFrom;
  ensureAdminChat($pdo);
  $body = readJsonBody();
  $after = max(0, (int)($body['after'] ?? 0));
  $before = max(0, (int)($body['before'] ?? 0));
  [$where, $from] = $before ? ['id < ?', $before] : ['id > ?', $after];
  // After a first load every new message is sent, so a long gap never leaves a hole in the list.
  $limit = $before || !$after ? ' LIMIT ' . (ADMIN_CHAT_PAGE + 1) : '';
  $get = $pdo->prepare("SELECT id, admin, body, created_at FROM hamghalam_admin_chat WHERE {$where} ORDER BY id DESC{$limit}");
  $get->execute([$from]);
  $rows = $get->fetchAll();
  $more = $limit !== '' && count($rows) > ADMIN_CHAT_PAGE;
  if ($more) array_pop($rows);
  $rows = array_reverse($rows);
  if (!empty($body['read']) && !$before) {
    $last = $rows ? (int)end($rows)['id'] : $after;
    $pdo->prepare('UPDATE hamghalam_admins SET chat_seen = ? WHERE username = ? AND chat_seen < ?')->execute([$last, $name, $last]);
  }
  $unread = $pdo->prepare('SELECT COUNT(*) FROM hamghalam_admin_chat WHERE admin <> ? AND id > (SELECT chat_seen FROM hamghalam_admins WHERE username = ?)');
  $unread->execute([$name, $name]);
  $seen = $pdo->prepare('SELECT COALESCE(MAX(chat_seen), 0) FROM hamghalam_admins WHERE username <> ?');
  $seen->execute([$name]);
  respond([
    'ok' => true, 'me' => $name, 'more' => $more,
    'messages' => array_map(fn($m) => ['id' => (int)$m['id'], 'by' => $m['admin'], 'text' => $m['body'], 'at' => (int)$m['created_at']], $rows),
    'unread' => (int)$unread->fetchColumn(), 'seen' => (int)$seen->fetchColumn(),
  ]);
}

if ($action === 'admin_chat_send' && $method === 'POST') {
  $name = requireAdmin($pdo);
  ensureAdminChat($pdo);
  $text = trim((string)(readJsonBody()['text'] ?? ''));
  if ($text === '') respond(['ok' => false, 'error' => 'پیام خالی است.'], 400);
  if (mb_strlen($text) > 2000) respond(['ok' => false, 'error' => 'پیام حداکثر ۲۰۰۰ نویسه باشد.'], 400);
  $pdo->prepare('INSERT INTO hamghalam_admin_chat (admin, body, created_at) VALUES (?, ?, ?)')->execute([$name, $text, time()]);
  respond(['ok' => true]);
}

if ($action === 'admin_password' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  confirmAdminPassword($pdo, $name, (string)($body['current'] ?? ''));
  $next = (string)($body['next'] ?? '');
  requireStrongAdminPassword($next);
  $pdo->prepare('UPDATE hamghalam_admins SET password_hash = ? WHERE username = ?')->execute([password_hash($next, PASSWORD_DEFAULT), $name]);
  $_SESSION['hn_admin']['mark'] = adminMark(adminRow($pdo, $name));
  logAdmin($pdo, $name, 'رمز مدیر عوض شد');
  respond(['ok' => true]);
}

// Another admin with their own sign-in. It takes the password of the one who adds them.
if ($action === 'admin_add' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  $username = trim((string)($body['username'] ?? ''));
  if (!preg_match('/^[A-Za-z0-9._-]{3,30}$/', $username)) {
    respond(['ok' => false, 'error' => 'نام کاربری ۳ تا ۳۰ حرف یا عدد انگلیسی باشد.'], 400);
  }
  $password = (string)($body['password'] ?? '');
  requireStrongAdminPassword($password);
  confirmAdminPassword($pdo, $name, (string)($body['current'] ?? ''));
  $add = $pdo->prepare('INSERT IGNORE INTO hamghalam_admins (username, password_hash) VALUES (?, ?)');
  $add->execute([$username, password_hash($password, PASSWORD_DEFAULT)]);
  if ($add->rowCount() !== 1) respond(['ok' => false, 'error' => 'مدیری با این نام هست.'], 409);
  logAdmin($pdo, $name, 'مدیر تازه اضافه کرد: ' . $username);
  respond(['ok' => true]);
}

// Two-step sign-in: the secret is kept in the session until a first code proves the app has it.
if ($action === 'admin_2fa_start' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $admin = confirmAdminPassword($pdo, $name, (string)(readJsonBody()['password'] ?? ''));
  if ($admin['totp_secret'] !== '') respond(['ok' => false, 'error' => 'ورود دومرحله‌ای روشن است.'], 409);
  $secret = '';
  for ($i = 0; $i < 32; $i++) $secret .= BASE32[random_int(0, 31)];
  $_SESSION['hn_admin']['pending'] = $secret;
  $uri = 'otpauth://totp/' . rawurlencode('Hamnevesht:' . $name) . '?secret=' . $secret . '&issuer=Hamnevesht';
  respond(['ok' => true, 'secret' => $secret, 'uri' => $uri]);
}

if ($action === 'admin_2fa_enable' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $secret = (string)($_SESSION['hn_admin']['pending'] ?? '');
  if ($secret === '') respond(['ok' => false, 'error' => 'اول راه‌اندازی را شروع کن.'], 409);
  if (noteTry($pdo, 'admin-2fa|' . $name, 900)[1] > 8) respond(['ok' => false, 'error' => 'تلاش‌ها زیاد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
  $step = totpStep($secret, plainCode(readJsonBody()['code'] ?? ''));
  if ($step === null) respond(['ok' => false, 'error' => 'کد درست نیست. ساعت گوشی را هم ببین که خودکار باشد.'], 400);
  $codes = [];
  for ($i = 0; $i < 8; $i++) $codes[] = strtolower(temporaryPassword());
  $pdo->prepare('UPDATE hamghalam_admins SET totp_secret = ?, totp_last = ?, backup_codes = ? WHERE username = ?')
    ->execute([$secret, $step, json_encode(array_map(fn($c) => hash('sha256', $c), $codes)), $name]);
  unset($_SESSION['hn_admin']['pending']);
  $_SESSION['hn_admin']['mark'] = adminMark(adminRow($pdo, $name));
  logAdmin($pdo, $name, 'ورود دومرحله‌ای روشن شد');
  respond(['ok' => true, 'backupCodes' => $codes]);
}

if ($action === 'admin_2fa_disable' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  $admin = confirmAdminPassword($pdo, $name, (string)($body['password'] ?? ''));
  if ($admin['totp_secret'] !== '') {
    if (noteTry($pdo, 'admin-2fa|' . $name, 900)[1] > 8) respond(['ok' => false, 'error' => 'تلاش‌ها زیاد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
    if (!useSecondStep($pdo, $admin, plainCode($body['code'] ?? ''))) respond(['ok' => false, 'error' => 'کد درست نیست.'], 403);
    $pdo->prepare("UPDATE hamghalam_admins SET totp_secret = '', totp_last = 0, backup_codes = '' WHERE username = ?")->execute([$name]);
    $_SESSION['hn_admin']['mark'] = adminMark(adminRow($pdo, $name));
    logAdmin($pdo, $name, 'ورود دومرحله‌ای خاموش شد');
  }
  respond(['ok' => true]);
}

respond(['ok' => false, 'error' => 'این کار انجام نشد. دوباره امتحان کن.'], 404);
