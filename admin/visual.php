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

/** Trimmed text field from the add form, at most $max characters. */
function ve_field(string $name, int $max = 300): string {
    return mb_substr(trim(str_replace(["\r\n", "\r"], "\n", (string) ($_POST[$name] ?? ''))), 0, $max);
}

/** Adds one new item from the editor's "+ Add" form. Each kind is inserted at the end of its list. */
function ve_add(PDO $pdo, string $type): void {
    $images = ['png', 'webp', 'jpg', 'jpeg'];
    switch ($type) {
        case 'skill':
            $name = str_replace(['|', "\n"], ' ', ve_field('name', 60));
            if ($name === '') {
                throw new RuntimeException(t('ve.need_name'));
            }
            $key = strtolower($name);
            $parent = str_replace(['|', "\n"], ' ', ve_field('parent', 60));
            $line = $name . ' | ' . preg_replace('/[^a-z0-9]+/', '', $key) . ($parent !== '' ? ' | parent:' . $parent : '');
            foreach (['skills', 'skills_fa'] as $k) {
                $stmt = $pdo->prepare('SELECT v FROM profile WHERE k = ?');
                $stmt->execute([$k]);
                $text = rtrim((string) ($stmt->fetchColumn() ?: ''));
                foreach (preg_split('/\R/u', $text) ?: [] as $existing) {
                    if (strtolower(trim(explode('|', $existing)[0])) === $key) {
                        throw new RuntimeException(t('ve.skill_exists'));
                    }
                }
                $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$k, ltrim($text . "\n" . $line)]);
            }
            if ($logo = save_file_upload('image', $images)) {
                $logos = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logos'")->fetchColumn() ?: '[]'), true);
                $logos = is_array($logos) ? $logos : [];
                $logos[$key] = $logo['path'];
                $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logos', ?)")->execute([json_encode($logos, JSON_UNESCAPED_UNICODE)]);
            }
            return;
        case 'education':
        case 'experience':
            $title = ve_field('title', 200);
            $titleFa = ve_field('title_fa', 200);
            if ($title === '' && $titleFa === '') {
                throw new RuntimeException(t('ve.need_title'));
            }
            $sort = (int) $pdo->query("SELECT COALESCE(MAX(sort), 0) FROM timeline WHERE kind = " . $pdo->quote($type))->fetchColumn() + 10;
            $logo = save_file_upload('image', $images);
            $pdo->prepare('INSERT INTO timeline (kind, title, title_fa, org, org_fa, period, period_fa, city, city_fa, website, logo, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$type, $title !== '' ? $title : $titleFa, $titleFa, ve_field('org', 200), ve_field('org_fa', 200), ve_field('period', 80), ve_field('period_fa', 80), ve_field('city', 80), ve_field('city_fa', 80), ve_field('website', 300), $logo['path'] ?? null, $sort]);
            return;
        case 'projects':
            $title = ve_field('title', 120);
            if ($title === '') {
                throw new RuntimeException(t('ve.need_title'));
            }
            $sort = (int) $pdo->query('SELECT COALESCE(MAX(sort), 0) FROM projects')->fetchColumn() + 10;
            $icon = save_file_upload('image', $images);
            $pdo->prepare("INSERT INTO projects (title, title_fa, kind, summary, summary_fa, tags, url, github_url, icon, sort) VALUES (?, ?, 'work', ?, ?, ?, ?, ?, ?, ?)")
                ->execute([$title, ve_field('title_fa', 120), ve_field('summary', 2000), ve_field('summary_fa', 2000), ve_field('tags', 300), ve_field('url', 300), ve_field('github_url', 300), $icon['path'] ?? null, $sort]);
            return;
        case 'papers':
        case 'slides':
            $title = ve_field('title', 200);
            if ($title === '' && ve_field('title_fa', 200) === '') {
                throw new RuntimeException(t('ve.need_title'));
            }
            $table = $type === 'papers' ? 'papers' : 'presentations';
            $sort = (int) $pdo->query("SELECT COALESCE(MAX(sort), 0) FROM $table")->fetchColumn() + 10;
            $cover = save_file_upload('image', $images);
            $pdf = save_file_upload('pdf', ['pdf']);
            if ($type === 'papers') {
                $pdo->prepare('INSERT INTO papers (title, title_fa, pdf, cover, sort) VALUES (?, ?, ?, ?, ?)')
                    ->execute([$title !== '' ? $title : ve_field('title_fa', 200), ve_field('title_fa', 200), $pdf['path'] ?? null, $cover['path'] ?? null, $sort]);
            } else {
                $pptx = save_file_upload('pptx', ['pptx']);
                $pdo->prepare('INSERT INTO presentations (title, title_fa, event, pptx, pdf, cover, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
                    ->execute([$title !== '' ? $title : ve_field('title_fa', 200), ve_field('title_fa', 200), ve_field('event', 200), $pptx['path'] ?? null, $pdf['path'] ?? null, $cover['path'] ?? null, $sort]);
            }
            return;
    }
    throw new RuntimeException(t('ve.bad_data'));
}

if (($_POST['action'] ?? '') === 'add') {
    $pdo = db();
    $pdo->beginTransaction();
    try {
        ve_add($pdo, (string) ($_POST['type'] ?? ''));
        $pdo->commit();
    } catch (Throwable $err) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        ve_reply(400, ['ok' => false, 'error' => $err instanceof RuntimeException ? $err->getMessage() : t('ve.save_failed')]);
    }
    ve_reply(200, ['ok' => true]);
}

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
    // Hide / show (key => 1 hidden, 0 shown) and delete (keys) from the editor. Keys: skill:<name>, or <list>:<id>.
    $tables = ['education' => 'timeline', 'experience' => 'timeline', 'projects' => 'projects', 'papers' => 'papers', 'slides' => 'presentations'];
    $skillEdit = function (callable $change) use ($pdo): void {
        foreach (['skills', 'skills_fa'] as $k) {
            $stmt = $pdo->prepare('SELECT v FROM profile WHERE k = ?');
            $stmt->execute([$k]);
            $out = [];
            foreach (preg_split('/\R/u', (string) ($stmt->fetchColumn() ?: '')) ?: [] as $line) {
                if (trim($line) === '') {
                    continue;
                }
                $parts = array_map('trim', explode('|', $line));
                $new = $change($parts);
                if ($new !== null) {
                    $out[] = rtrim(implode(' | ', $new), ' |');
                }
            }
            $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$k, implode("\n", $out)]);
        }
    };
    foreach (is_array($data['hidden'] ?? null) ? $data['hidden'] : [] as $key => $flag) {
        [$kind, $ref] = array_pad(explode(':', (string) $key, 2), 2, '');
        $hide = (bool) $flag;
        if ($kind === 'skill' && $ref !== '') {
            $name = strtolower($ref);
            $skillEdit(function (array $parts) use ($name, $hide): array {
                if (strtolower($parts[0]) !== $name) {
                    return $parts;
                }
                $head = [$parts[0], $parts[1] ?? ''];
                $flags = array_values(array_filter(array_slice($parts, 2), fn($f) => $f !== '' && strtolower($f) !== 'hidden'));
                return array_merge($head, $flags, $hide ? ['hidden'] : []);
            });
        } elseif (isset($tables[$kind]) && (int) $ref > 0) {
            $pdo->prepare("UPDATE {$tables[$kind]} SET hidden = ? WHERE id = ?")->execute([$hide ? '1' : '', (int) $ref]);
        }
    }
    $deleted = is_array($data['deleted'] ?? null) ? array_slice($data['deleted'], 0, 200) : [];
    if ($deleted !== []) {
        $zoom = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'icon_zoom'")->fetchColumn() ?: '[]'), true) ?: [];
        $opts = json_decode((string) ($pdo->query("SELECT v FROM profile WHERE k = 'skill_logo_opts'")->fetchColumn() ?: '[]'), true) ?: [];
        foreach ($deleted as $key) {
            [$kind, $ref] = array_pad(explode(':', (string) $key, 2), 2, '');
            if ($kind === 'skill' && $ref !== '') {
                $name = strtolower($ref);
                // The skill's line goes from both lists; skills inside it become cards of their own
                $skillEdit(function (array $parts) use ($name): ?array {
                    if (strtolower($parts[0]) === $name) {
                        return null;
                    }
                    return array_values(array_filter($parts, fn($f, $i) => $i < 2 || strtolower($f) !== 'parent:' . $name, ARRAY_FILTER_USE_BOTH));
                });
                if (!empty($logos[$name])) {
                    $removeAfter[] = $logos[$name];
                    unset($logos[$name]);
                    $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logos', ?)")->execute([json_encode($logos ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
                }
                unset($opts[$name], $zoom['skill:' . $name]);
            } elseif (isset($tables[$kind]) && ($id = (int) $ref) > 0) {
                $table = $tables[$kind];
                $stmt = $pdo->prepare("SELECT * FROM $table WHERE id = ?");
                $stmt->execute([$id]);
                if (!$row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                    continue;
                }
                foreach (['logo', 'icon', 'pdf', 'pptx', 'cover'] as $col) {
                    if (!empty($row[$col])) {
                        $removeAfter[] = (string) $row[$col];
                    }
                }
                foreach (json_decode((string) ($row['files'] ?? ''), true) ?: [] as $f) {
                    if (!empty($f['path'])) {
                        $removeAfter[] = (string) $f['path'];
                    }
                }
                if ($table === 'projects') {
                    $media = $pdo->prepare('SELECT path FROM project_media WHERE project_id = ?');
                    $media->execute([$id]);
                    foreach ($media->fetchAll(PDO::FETCH_COLUMN) as $path) {
                        $removeAfter[] = (string) $path;
                    }
                    $pdo->prepare('DELETE FROM project_media WHERE project_id = ?')->execute([$id]);
                    $pdo->prepare('DELETE FROM project_files WHERE project_id = ?')->execute([$id]);
                    unset($zoom['project:' . $id]);
                } elseif ($table === 'timeline') {
                    unset($zoom['tl:' . $id]);
                }
                $pdo->prepare("DELETE FROM $table WHERE id = ?")->execute([$id]);
            }
        }
        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('icon_zoom', ?)")->execute([json_encode($zoom ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('skill_logo_opts', ?)")->execute([json_encode($opts ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
    }
    // Texts typed straight on the page: [{t: table, id, f: field, v: text}], each field checked against its table
    $editable = [
        'profile' => ['name', 'name_fa', 'headline', 'headline_fa', 'about', 'about_fa', 'location', 'location_fa', 'footer_text'],
        'projects' => ['title', 'title_fa', 'summary', 'summary_fa'],
        'timeline' => ['title', 'title_fa', 'org', 'org_fa', 'period', 'period_fa', 'city', 'city_fa', 'details', 'details_fa'],
        'papers' => ['title', 'title_fa'],
        'presentations' => ['title', 'title_fa'],
    ];
    foreach (is_array($data['texts'] ?? null) ? $data['texts'] : [] as $entry) {
        $table = (string) ($entry['t'] ?? '');
        $field = (string) ($entry['f'] ?? '');
        if (!is_array($entry) || !in_array($field, $editable[$table] ?? [], true)) {
            continue;
        }
        $value = trim(str_replace(["\r\n", "\r", "\u{00A0}"], ["\n", "\n", ' '], (string) ($entry['v'] ?? '')));
        $value = mb_substr(preg_replace("/\n{3,}/", "\n\n", $value), 0, in_array($field, ['about', 'about_fa', 'summary', 'summary_fa', 'details', 'details_fa'], true) ? 5000 : 300);
        if ($table === 'profile') {
            $pdo->prepare('INSERT OR REPLACE INTO profile (k, v) VALUES (?, ?)')->execute([$field, $value]);
        } elseif (($id = (int) ($entry['id'] ?? 0)) > 0 && ($value !== '' || str_ends_with($field, '_fa') || !in_array($field, ['title'], true))) {
            // An English title is never emptied: it is the item's name everywhere else
            $pdo->prepare("UPDATE $table SET $field = ? WHERE id = ?")->execute([$value, $id]);
        }
    }
    // Alignment and size of texts: {"table:id:field": {a: left|center|right|'', s: 0.7–1.6}}; a default one is removed
    if (is_array($data['text_styles'] ?? null)) {
        $styleMap = json_decode((string) $pdo->query("SELECT v FROM profile WHERE k = 'text_style'")->fetchColumn() ?: '{}', true) ?: [];
        foreach ($data['text_styles'] as $key => $st) {
            $parts = explode(':', (string) $key, 3);
            if (count($parts) !== 3 || !in_array($parts[2], $editable[$parts[0]] ?? [], true) || !ctype_digit($parts[1])) {
                continue;
            }
            $align = is_array($st) && in_array($st['a'] ?? '', ['left', 'center', 'right'], true) ? $st['a'] : '';
            $size = is_array($st) ? round(max(0.7, min(1.6, (float) ($st['s'] ?? 1))), 2) : 1.0;
            if ($align === '' && $size === 1.0) {
                unset($styleMap[(string) $key]);
            } else {
                $styleMap[(string) $key] = ['a' => $align, 's' => $size];
            }
        }
        $pdo->prepare("INSERT OR REPLACE INTO profile (k, v) VALUES ('text_style', ?)")->execute([json_encode($styleMap ?: new stdClass(), JSON_UNESCAPED_UNICODE)]);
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
