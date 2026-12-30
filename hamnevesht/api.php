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

// Changing the password changes this value, which signs out every other session of the account.
function passwordMark(string $hash): string {
  return hash('sha256', $hash);
}

function startUserSession(array $user): void {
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
    $stmt = $pdo->prepare('SELECT password_hash FROM hamghalam_users WHERE id = ?');
    $stmt->execute([$uid]);
    $hash = $stmt->fetchColumn();
    $mark = $hash === false ? '' : passwordMark((string)$hash);
    // Sessions from before this check existed have no mark yet: adopt them.
    if ($hash === false || !hash_equals($mark, $_SESSION['hamghalam_pw'] ?? $mark)) {
      unset($_SESSION['hamghalam_user_id'], $_SESSION['hamghalam_pw']);
      return null;
    }
    $_SESSION['hamghalam_pw'] = $mark;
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

if ($action === 'me') {
  $uid = currentUserId();
  if (!$uid) {
    respond(['ok' => true, 'user' => null, 'history' => []]);
  }
  $stmt = $pdo->prepare('SELECT * FROM hamghalam_users WHERE id = ?');
  $stmt->execute([$uid]);
  $user = $stmt->fetch();
  if (!$user) {
    unset($_SESSION['hamghalam_user_id']);
    respond(['ok' => true, 'user' => null, 'history' => []]);
  }
  respond([
    'ok' => true,
    'user' => formatUserRow($user),
    'history' => fetchUserHistory($pdo, $uid),
  ]);
}

if ($action === 'signup' && $method === 'POST') {
  $body = readJsonBody();
  $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 24);
  $email = cleanEmail($body['email'] ?? ($body['identifier'] ?? ''));
  $password = (string)($body['password'] ?? '');
  $avatar = mb_substr(trim((string)($body['avatar'] ?? '✍️')), 0, 16) ?: '✍️';
  $code = trim((string)($body['code'] ?? ''));

  // New accounts are an email address. Older accounts with a username can still log in.
  if (!$email || mb_strlen($email) > 120) respond(['ok' => false, 'error' => 'یک ایمیل درست بنویس.'], 400);
  if ($name === '' || $password === '') respond(['ok' => false, 'error' => 'لطفاً همه فیلدها را کامل کن.'], 400);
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
    'INSERT INTO hamghalam_users (identifier, email, name, bio, avatar, password_hash, unlocked_achievements, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  $ins->execute([$identifier, $email, $name, '', $avatar, $hash, $initialAch, $now, $now]);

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
  if (!$uid || !$get->fetch()) {
    $pdo->rollBack();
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
    'UPDATE hamghalam_users SET name = ?, bio = ?, avatar = ?, unlocked_achievements = ?, updated_at = ? WHERE id = ?'
  );
  $upd->execute([$name ?: $current['name'], $bio, $avatar ?: '✍️', $achJson, $now, $uid]);

  $stmt->execute([$uid]);
  respond(['ok' => true, 'user' => formatUserRow($stmt->fetch())]);
}

if ($action === 'save_room' && $method === 'POST') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'برای ذخیره، اول وارد حسابت شو.'], 401);

  $b = readJsonBody();
  $roomCode = strtoupper(trim((string)($b['roomCode'] ?? '')));
  if ($roomCode === '') respond(['ok' => false, 'error' => 'کد اتاق نامعتبر است.'], 400);

  $now = (int)(microtime(true) * 1000);
  $chaptersJson = json_encode($b['chapters'] ?? [], JSON_UNESCAPED_UNICODE);

  $sql = 'INSERT INTO hamghalam_rooms
    (user_id, room_code, mode, my_name, opp_name, selected_topic, word_goal, duration_min,
     match_started, end_time, book_title, chapters_json, active_chapter_id, my_words, opp_words, status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      updated_at = VALUES(updated_at)';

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
  $story = $pdo->prepare('SELECT likes FROM hamghalam_gallery WHERE id = ? AND hidden = 0 AND blocked = 0');
  $story->execute([$id]);
  $likes = $story->fetchColumn();
  if ($likes === false) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 404);
  $stmt = $pdo->prepare('SELECT u.name, u.avatar FROM hamghalam_likes l JOIN hamghalam_users u ON u.id = l.user_id
    WHERE l.story_id = ? ORDER BY l.created_at, l.user_id LIMIT 20');
  $stmt->execute([$id]);
  $people = $stmt->fetchAll();
  respond(['ok' => true, 'people' => $people, 'others' => max(0, (int)$likes - count($people))]);
}

if ($action === 'leaderboard') {
  $sql = 'SELECT u.id, u.name, u.avatar,
      COALESCE(SUM(r.my_words), 0) AS total_words,
      COUNT(r.id) AS matches,
      COALESCE(SUM(CASE WHEN r.status IN ("won", "left_won", "past_won") THEN 1 ELSE 0 END), 0) AS wins
    FROM hamghalam_users u
    LEFT JOIN hamghalam_rooms r ON r.user_id = u.id
    GROUP BY u.id, u.name, u.avatar
    ORDER BY total_words DESC, wins DESC
    LIMIT 20';
  $rows = $pdo->query($sql)->fetchAll();
  respond(['ok' => true, 'leaderboard' => $rows]);
}

if ($action === 'gallery') {
  ensureGalleryTable($pdo);
  $stmt = $pdo->query('SELECT * FROM hamghalam_gallery WHERE hidden = 0 AND blocked = 0 ORDER BY likes DESC, created_at DESC LIMIT 30');
  respond(['ok' => true, 'stories' => $stmt->fetchAll()]);
}

if ($action === 'my_stories') {
  $uid = currentUserId();
  if (!$uid) respond(['ok' => false, 'error' => 'ابتدا وارد حساب کاربری شو.'], 401);
  ensureGalleryTable($pdo);
  $stmt = $pdo->prepare('SELECT id, title, word_count, likes, created_at, hidden, blocked FROM hamghalam_gallery WHERE user_id = ? ORDER BY created_at DESC LIMIT 100');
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
  $same = $pdo->prepare('SELECT id FROM hamghalam_gallery WHERE user_id = ? AND title = ? AND content = ? LIMIT 1');
  $same->execute([$uid, $title, $content]);
  if ($found = $same->fetchColumn()) {
    // Publishing it again puts a hidden story back.
    $pdo->prepare('UPDATE hamghalam_gallery SET hidden = 0 WHERE id = ?')->execute([$found]);
    respond(['ok' => true, 'id' => (int)$found]);
  }
  if (noteTry($pdo, 'publish|' . $uid, 3600)[1] > 10) {
    respond(['ok' => false, 'error' => 'در یک ساعت گذشته زیاد منتشر کرده‌ای. کمی بعد دوباره امتحان کن.'], 429);
  }
  $now = (int)(microtime(true) * 1000);
  $stmt = $pdo->prepare('INSERT INTO hamghalam_gallery (user_id, author_name, author_avatar, title, topic, content, word_count, likes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)');
  $stmt->execute([$uid, $authorName, $authorAvatar, $title, $topic, $content, $wordCount, $now]);
  respond(['ok' => true, 'id' => (int)$pdo->lastInsertId()]);
}

if ($action === 'like_story' && $method === 'POST') {
  ensureGalleryTable($pdo);
  $b = readJsonBody();
  $id = (int)($b['id'] ?? 0);
  if ($id <= 0) respond(['ok' => false, 'error' => 'این مورد پیدا نشد.'], 400);
  $uid = currentUserId();
  $first = empty($_SESSION['liked'][$id]);
  if ($uid) {
    // Remembered per account, so logging out and in again doesn't add another like.
    ensureLikesTable($pdo);
    $mark = $pdo->prepare('INSERT IGNORE INTO hamghalam_likes (user_id, story_id, created_at) VALUES (?, ?, ?)');
    $mark->execute([$uid, $id, time()]);
    $first = $first && $mark->rowCount() === 1;
  }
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

function ensureAdminTable(PDO $pdo): void {
  $pdo->exec('CREATE TABLE IF NOT EXISTS hamghalam_admins (
    username VARCHAR(60) NOT NULL PRIMARY KEY,
    password_hash VARCHAR(255) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

function adminHash(PDO $pdo, string $username): string {
  $get = $pdo->prepare('SELECT password_hash FROM hamghalam_admins WHERE username = ?');
  $get->execute([$username]);
  return (string)$get->fetchColumn();
}

// The signed-in admin, or nobody: idle sessions end, and so do sessions from before a password change.
function requireAdmin(PDO $pdo): string {
  ensureAdminTable($pdo);
  $admin = $_SESSION['hn_admin'] ?? null;
  if ($admin && time() - $admin['seen'] < ADMIN_IDLE) {
    $hash = adminHash($pdo, $admin['name']);
    if ($hash !== '' && hash_equals(passwordMark($hash), $admin['mark'])) {
      $_SESSION['hn_admin']['seen'] = time();
      return $admin['name'];
    }
  }
  unset($_SESSION['hn_admin']);
  respond(['ok' => false, 'error' => 'دوباره وارد شو.'], 401);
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
  $hash = adminHash($pdo, $username);
  if ($hash === '' || !password_verify((string)($body['password'] ?? ''), $hash)) {
    respond(['ok' => false, 'error' => 'نام کاربری یا رمز عبور اشتباه است.'], 401);
  }
  forgetTry($pdo, $pairTry); forgetTry($pdo, $allTry);
  session_regenerate_id(true);
  $_SESSION['hn_admin'] = ['name' => $username, 'mark' => passwordMark($hash), 'seen' => time()];
  respond(['ok' => true]);
}

if ($action === 'admin_logout' && $method === 'POST') {
  unset($_SESSION['hn_admin']);
  respond(['ok' => true]);
}

if ($action === 'admin_data') {
  requireAdmin($pdo);
  ensureResetSchema($pdo);
  ensureGalleryTable($pdo);
  $count = fn(string $sql): int => (int)$pdo->query($sql)->fetchColumn();
  $day = (time() - 86400) * 1000;
  $week = (time() - 7 * 86400) * 1000;
  respond([
    'ok' => true,
    'stats' => [
      'users' => $count('SELECT COUNT(*) FROM hamghalam_users'),
      'newToday' => $count("SELECT COUNT(*) FROM hamghalam_users WHERE created_at > {$day}"),
      'newWeek' => $count("SELECT COUNT(*) FROM hamghalam_users WHERE created_at > {$week}"),
      'races' => $count('SELECT COUNT(*) FROM hamghalam_rooms'),
      'words' => $count('SELECT COALESCE(SUM(my_words), 0) FROM hamghalam_rooms'),
      'stories' => $count('SELECT COUNT(*) FROM hamghalam_gallery'),
    ],
    'users' => $pdo->query('SELECT u.id, u.name, u.avatar, u.identifier, u.email, u.created_at,
        (SELECT COUNT(*) FROM hamghalam_rooms r WHERE r.user_id = u.id) AS races,
        (SELECT COUNT(*) FROM hamghalam_gallery g WHERE g.user_id = u.id) AS stories
      FROM hamghalam_users u ORDER BY u.created_at DESC LIMIT 1000')->fetchAll(),
    'stories' => $pdo->query('SELECT id, user_id, author_name, title, content, word_count, likes, created_at, hidden, blocked
      FROM hamghalam_gallery ORDER BY created_at DESC LIMIT 200')->fetchAll(),
  ]);
}

if ($action === 'admin_story' && $method === 'POST') {
  requireAdmin($pdo);
  ensureGalleryTable($pdo);
  $body = readJsonBody();
  $id = (int)($body['id'] ?? 0);
  $op = (string)($body['op'] ?? '');
  if ($op === 'hide' || $op === 'show') {
    $pdo->prepare('UPDATE hamghalam_gallery SET blocked = ? WHERE id = ?')->execute([$op === 'hide' ? 1 : 0, $id]);
  } elseif ($op === 'delete') {
    ensureLikesTable($pdo);
    $pdo->prepare('DELETE FROM hamghalam_likes WHERE story_id = ?')->execute([$id]);
    $pdo->prepare('DELETE FROM hamghalam_gallery WHERE id = ?')->execute([$id]);
  } else {
    respond(['ok' => false, 'error' => 'درخواست نامعتبر است.'], 400);
  }
  respond(['ok' => true]);
}

if ($action === 'admin_delete_user' && $method === 'POST') {
  requireAdmin($pdo);
  ensureResetSchema($pdo);
  ensureGalleryTable($pdo);
  ensureLikesTable($pdo);
  $id = (int)(readJsonBody()['id'] ?? 0);
  $pdo->beginTransaction();
  $pdo->prepare('DELETE FROM hamghalam_likes WHERE user_id = ? OR story_id IN (SELECT id FROM hamghalam_gallery WHERE user_id = ?)')->execute([$id, $id]);
  foreach (['hamghalam_gallery', 'hamghalam_rooms', 'hamghalam_resets'] as $table) {
    $pdo->prepare("DELETE FROM {$table} WHERE user_id = ?")->execute([$id]);
  }
  $pdo->prepare('DELETE FROM hamghalam_users WHERE id = ?')->execute([$id]);
  $pdo->commit();
  respond(['ok' => true]);
}

if ($action === 'admin_password' && $method === 'POST') {
  $name = requireAdmin($pdo);
  $body = readJsonBody();
  if (noteTry($pdo, 'admin-password|' . $name, 900)[1] > 8) respond(['ok' => false, 'error' => 'تلاش‌ها زیاد شد. ۱۵ دقیقه دیگر امتحان کن.'], 429);
  if (!password_verify((string)($body['current'] ?? ''), adminHash($pdo, $name))) {
    respond(['ok' => false, 'error' => 'رمز فعلی درست نیست.'], 403);
  }
  $next = (string)($body['next'] ?? '');
  if (mb_strlen($next) < 12 || !preg_match('/[A-Z]/', $next) || !preg_match('/[a-z]/', $next)) {
    respond(['ok' => false, 'error' => 'رمز تازه دست‌کم ۱۲ کاراکتر، با حرف بزرگ و کوچک انگلیسی باشد.'], 400);
  }
  $hash = password_hash($next, PASSWORD_DEFAULT);
  $pdo->prepare('UPDATE hamghalam_admins SET password_hash = ? WHERE username = ?')->execute([$hash, $name]);
  $_SESSION['hn_admin']['mark'] = passwordMark($hash);
  respond(['ok' => true]);
}

respond(['ok' => false, 'error' => 'این کار انجام نشد. دوباره امتحان کن.'], 404);
