<?php
declare(strict_types=1);
// Save endpoint of the visual (drag-and-drop) editor on the public page (index.php?edit=1).
// Same admin session as the panel: signed in, not idle for two hours, and the form token must match.
session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Strict']);
ini_set('session.use_strict_mode', '1');
session_start();
require __DIR__ . '/../db.php';
require __DIR__ . '/lang.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function ve_reply(int $code, array $body): void {
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

if (empty($_SESSION['auth']) || time() - (int) ($_SESSION['seen'] ?? 0) > 7200) {
    ve_reply(401, ['ok' => false, 'error' => t('ve.signed_out')]);
}
$_SESSION['seen'] = time();
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !hash_equals((string) ($_SESSION['csrf'] ?? ''), (string) ($_POST['csrf'] ?? ''))) {
    ve_reply(400, ['ok' => false, 'error' => t('ve.bad_token')]);
}
session_write_close();

$data = json_decode((string) ($_POST['layout'] ?? ''), true);
if (!is_array($data)) {
    ve_reply(400, ['ok' => false, 'error' => t('ve.bad_data')]);
}

/**
 * One language's skill list rearranged to the layout: [{name, parent}] in page order.
 * Each line keeps its own text and icon; only its place and its parent: flag change. Lines the layout does not name stay at the end.
 */
function ve_apply_skill_layout(string $text, array $layout): string {
    $lines = [];
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        $name = strtolower(trim(explode('|', $line)[0]));
        if ($name !== '' && !isset($lines[$name])) {
            $lines[$name] = rtrim($line);
        }
    }
    $tops = [];
    foreach ($layout as $entry) {
        if (($entry['parent'] ?? '') === '') {
            $tops[strtolower((string) $entry['name'])] = (string) $entry['name'];
        }
    }
    $out = [];
    foreach ($layout as $entry) {
        $key = strtolower(trim((string) ($entry['name'] ?? '')));
        if ($key === '' || !isset($lines[$key]) || isset($out[$key])) {
            continue;
        }
        $parts = array_map('trim', explode('|', $lines[$key]));
        $head = [$parts[0], $parts[1] ?? ''];
        $flags = array_values(array_filter(array_slice($parts, 2), fn($f) => $f !== '' && stripos($f, 'parent:') !== 0));
        $parent = strtolower(trim((string) ($entry['parent'] ?? '')));
        // A parent must be a top-level skill of the same layout, and never the skill itself
        if ($parent !== '' && $parent !== $key && isset($tops[$parent])) {
            $parentLine = $lines[$parent] ?? '';
            $parentName = $parentLine !== '' ? trim(explode('|', $parentLine)[0]) : $tops[$parent];
            $flags[] = 'parent:' . $parentName;
        }
        $out[$key] = rtrim(implode(' | ', array_merge($head, $flags)), ' |');
        unset($lines[$key]);
    }
    return implode("\n", array_merge(array_values($out), array_values($lines)));
}

$pdo = db();
$pdo->beginTransaction();
try {
    // Skills: the same layout goes to both language lists, matched by skill name
    if (isset($data['skills']) && is_array($data['skills']) && $data['skills'] !== []) {
        $layout = array_values(array_filter($data['skills'], 'is_array'));
        foreach (['skills', 'skills_fa'] as $key) {
            $stmt = $pdo->prepare('SELECT v FROM profile WHERE k = ?');
            $stmt->execute([$key]);
            $current = (string) ($stmt->fetchColumn() ?: '');
            if (trim($current) === '') {
                continue;
            }
            $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$key, ve_apply_skill_layout($current, $layout)]);
        }
    }
    // Education, experience and projects: their order on the page becomes their sort value (10, 20, 30, ...)
    $orders = [
        'education' => "UPDATE timeline SET sort = ? WHERE id = ? AND kind = 'education'",
        'experience' => "UPDATE timeline SET sort = ? WHERE id = ? AND kind = 'experience'",
        'projects' => 'UPDATE projects SET sort = ? WHERE id = ?',
        'papers' => 'UPDATE papers SET sort = ? WHERE id = ?',
        'slides' => 'UPDATE presentations SET sort = ? WHERE id = ?',
    ];
    foreach ($orders as $field => $sql) {
        if (!isset($data[$field]) || !is_array($data[$field])) {
            continue;
        }
        $stmt = $pdo->prepare($sql);
        foreach (array_values($data[$field]) as $index => $id) {
            $stmt->execute([($index + 1) * 10, (int) $id]);
        }
    }
    // Icon zoom (+ / - in the editor): factor per key, 1 is removed
    if (isset($data['zoom']) && is_array($data['zoom']) && $data['zoom'] !== []) {
        $zoom = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'icon_zoom'")->fetchColumn() ?: '[]'), true);
        $zoom = is_array($zoom) ? $zoom : [];
        foreach ($data['zoom'] as $key => $value) {
            if (!preg_match('/^(skill:.{1,80}|tl:\d+|project:\d+)$/u', (string) $key)) {
                continue;
            }
            $z = round(max(0.5, min(2.0, (float) $value)), 2);
            if (abs($z - 1.0) < 0.001) {
                unset($zoom[$key]);
            } else {
                $zoom[$key] = $z;
            }
        }
        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('icon_zoom', ?)")->execute([json_encode($zoom ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
    }
    // New skill logos picked in the editor (field logo_<n> with its skill name in logo_name_<n>)
    $logos = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logos'")->fetchColumn() ?: '[]'), true);
    $logos = is_array($logos) ? $logos : [];
    $removeAfter = [];
    $logosChanged = false;
    foreach (array_keys($_POST) as $field) {
        if (!preg_match('/^logo_name_(\d{1,3})$/', (string) $field, $m)) {
            continue;
        }
        $name = strtolower(trim((string) $_POST[$field]));
        if ($name === '') {
            continue;
        }
        if ($saved = save_file_upload('logo_' . $m[1], ['png', 'webp', 'jpg', 'jpeg'])) {
            if (!empty($logos[$name]) && $logos[$name] !== $saved['path']) {
                $removeAfter[] = $logos[$name];
            }
            $logos[$name] = $saved['path'];
            $logosChanged = true;
        }
    }
    if ($logosChanged) {
        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logos', ?)")->execute([json_encode($logos, JSON_UNESCAPED_UNICODE)]);
    }
    $pdo->commit();
    foreach ($removeAfter as $old) {
        if (!upload_in_use($pdo, $old)) {
            remove_upload($old);
        }
    }
} catch (Throwable $err) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    ve_reply(500, ['ok' => false, 'error' => $err instanceof RuntimeException ? $err->getMessage() : t('ve.save_failed')]);
}
ve_reply(200, ['ok' => true]);
