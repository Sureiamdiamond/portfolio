<?php
declare(strict_types=1);

/** Logo for an education or experience entry: the uploaded image, else a neutral initials tile. */
function org_tile(array $item, string $lang): string {
    $logo = trim((string) ($item['logo'] ?? ''));
    if ($logo !== '') {
        return '<span class="tl-slot"><img class="tl-logo" src="' . e($logo) . '" alt="" loading="lazy"></span>';
    }
    $name = trim(loc($item, 'org', $lang)) !== '' ? loc($item, 'org', $lang) : loc($item, 'title', $lang);
    $words = array_values(array_filter(preg_split('/\s+/u', trim($name)) ?: [], 'strlen'));
    $initials = mb_strtoupper(implode('', array_map(fn($w) => mb_substr($w, 0, 1), array_slice($words, 0, 2))));
    return '<span class="tl-slot"><span class="tl-logo tl-initials" style="--hue:' . (crc32($name) % 360) . '" aria-hidden="true">' . e($initials !== '' ? $initials : '•') . '</span></span>';
}

/** Dot opacity for work-history entries, counted from the oldest (bottom) up: the oldest is faintest and the newest at the top is full brand blue. Edit the list to change the fade. */
const TIMELINE_DOT_OPACITY = [0.2, 0.5];
function timeline_dot_opacity(int $fromOldest): string {
    return (string) (TIMELINE_DOT_OPACITY[$fromOldest] ?? 1.0);
}

/** In the visual editor, marks a text as editable in place: data-ve-text="table:id:field", with this language's field. Empty on the public page. */
function ve_text(string $table, int $id, string $field, string $lang, bool $multi = false): string {
    $f = $lang === 'fa' && $field !== 'footer_text' ? $field . '_fa' : $field;
    $key = $table . ':' . $id . ':' . $f;
    // Alignment and size chosen in the visual editor: stored per text and per language (the _fa field is its own key)
    static $styles = null;
    if ($styles === null) {
        $raw = db()->query("SELECT v FROM profile WHERE k = 'text_style'")->fetchColumn();
        $styles = is_string($raw) ? (json_decode($raw, true) ?: []) : [];
    }
    $st = is_array($styles[$key] ?? null) ? $styles[$key] : [];
    $align = in_array($st['a'] ?? '', ['left', 'center', 'right'], true) ? $st['a'] : '';
    $size = isset($st['s']) ? max(0.7, min(1.6, (float) $st['s'])) : 1.0;
    $css = ($align !== '' ? 'text-align:' . $align . ';display:block;' : '') . (abs($size - 1.0) > 0.001 ? 'font-size:' . $size . 'em;' : '');
    $style = $css !== '' ? ' style="' . $css . '"' : '';
    if (!defined('VE_EDIT') || !VE_EDIT) {
        return $style;
    }
    return ' data-ve-text="' . $key . '"' . ($multi ? ' data-ve-multi' : '')
        . ' data-ve-base-align="' . $align . '" data-ve-base-size="' . $size . '"' . $style;
}

/** In the visual editor, marks an item hidden from visitors (faded there, so it can be shown again). */
function ve_hidden_attr(array $row): string {
    $hidden = ($row['hidden'] ?? '') === '1' || ($row['hidden'] ?? false) === true;
    return defined('VE_EDIT') && VE_EDIT && $hidden ? ' data-ve-hidden="1"' : '';
}

/** One education entry: logo, then every detail. The fade class is kept for the entry's position, oldest faintest. */
function education_item_html(array $item, int $index, string $lang): string {
    $period = loc($item, 'period', $lang);
    $city = loc($item, 'city', $lang);
    $details = loc($item, 'details', $lang);
    $bullets = timeline_bullets($item, $lang);
    $org = loc($item, 'org', $lang);
    $id = (int) ($item['id'] ?? 0);
    $text = '<p class="edu-title"' . ve_text('timeline', $id, 'title', $lang) . '>' . e(loc($item, 'title', $lang)) . '</p>'
        . ($org !== '' ? '<p class="edu-org"' . ve_text('timeline', $id, 'org', $lang) . '>' . e($org) . '</p>' : '')
        . (trim($period) !== '' ? '<p class="edu-when"' . ve_text('timeline', $id, 'period', $lang) . '>' . e($period) . '</p>' : '')
        . (trim($city) !== '' ? '<p class="edu-city"' . ve_text('timeline', $id, 'city', $lang) . '>' . e($city) . '</p>' : '')
        . (trim($details) !== '' ? '<p class="edu-details"' . ve_text('timeline', $id, 'details', $lang, true) . '>' . nl2br(e($details)) . '</p>' : '')
        . ($bullets ? '<ul class="edu-bullets">' . implode('', array_map(fn($b) => '<li>' . e($b) . '</li>', $bullets)) . '</ul>' : '')
        . timeline_site($item, $lang);
    return '<li class="edu-item"' . ve_hidden_attr($item) . ' data-ve-id="' . (int) ($item['id'] ?? 0) . '" style="--dot-o: ' . timeline_dot_opacity($index) . ';' . icon_zoom_style('tl:' . (int) ($item['id'] ?? 0)) . '">'
        . '<div class="edu-logo">' . org_tile($item, $lang) . '</div>'
        . '<div class="edu-text">' . $text . '</div></li>';
}

/** Bullet points, one per line; falls back to the description paragraph when there are none. */
function timeline_bullets(array $item, string $lang): array {
    $text = loc($item, 'bullets', $lang);
    return array_values(array_filter(array_map('trim', preg_split('/\R/u', $text) ?: []), 'strlen'));
}

/** A link to the organisation's website, only for http(s) addresses. */
function timeline_site(array $item, string $lang): string {
    $url = trim((string) ($item['website'] ?? ''));
    if ($url === '' || !preg_match('~^https?://~i', $url) || !filter_var($url, FILTER_VALIDATE_URL)) {
        return '';
    }
    $host = (string) preg_replace('~^www\.~i', '', (string) parse_url($url, PHP_URL_HOST));
    return '<a class="tl-site" href="' . e($url) . '" target="_blank" rel="noopener">'
        . '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>'
        . '<span>' . e($host) . '</span><span class="sr-only"> (' . e(t('website_link', $lang)) . ')</span></a>';
}

/**
 * Skills as "name | icon key | parent:Name | more" lines. Entries without a brand icon get initials instead of a made-up logo.
 * "parent:" puts a skill inside its parent's expandable panel.
 */
/** $logos maps a lowercase skill name to an uploaded logo path, which replaces the built-in icon on the page. */
/** Icon zoom set in the visual editor: profile icon_zoom maps a key (skill:name, tl:id, project:id) to a factor. Returns the inline CSS for it. */
function icon_zoom_style(string $key): string {
    static $map = null;
    if ($map === null) {
        $raw = db()->query("SELECT v FROM profile WHERE k = 'icon_zoom'")->fetchColumn();
        $map = is_string($raw) ? (json_decode($raw, true) ?: []) : [];
    }
    $z = isset($map[$key]) ? max(0.5, min(2.0, (float) $map[$key])) : 1.0;
    return '--icon-z:' . rtrim(rtrim(number_format($z, 2, '.', ''), '0'), '.');
}

function skill_items(string $text, array $logos = [], array $logoOpts = []): array {
    $items = [];
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        $parts = array_map('trim', explode('|', $line));
        $name = $parts[0];
        if ($name === '') {
            continue;
        }
        $item = ['name' => $name, 'icon' => strtolower($parts[1] ?? ''), 'parent' => '', 'hidden' => false, 'logo' => (string) ($logos[strtolower($name)] ?? ''), 'logo_opts' => (array) ($logoOpts[strtolower($name)] ?? [])];
        foreach (array_slice($parts, 2) as $flag) {
            if (stripos($flag, 'parent:') === 0) {
                $item['parent'] = trim(substr($flag, 7));
            } elseif (strtolower($flag) === 'hidden') {
                $item['hidden'] = true;
            }
        }
        $items[] = $item;
    }
    return $items;
}

/** Groups skills into top-level cards with their children. A child whose parent is missing is shown as top-level. */
function skill_groups(array $items): array {
    $parents = [];
    foreach ($items as $item) {
        if ($item['parent'] === '') {
            $parents[strtolower($item['name'])] = true;
        }
    }
    $children = [];
    foreach ($items as $item) {
        $parent = strtolower($item['parent']);
        if ($parent !== '' && isset($parents[$parent])) {
            $children[$parent][] = $item;
        }
    }
    $cards = [];
    foreach ($items as $item) {
        $parent = strtolower($item['parent']);
        if ($parent !== '' && isset($parents[$parent])) {
            continue;
        }
        $cards[] = ['item' => $item, 'children' => $children[strtolower($item['name'])] ?? []];
    }
    return $cards;
}

/** The skill's icon: its uploaded logo (grayscale on the page) when there is one, otherwise the built-in icon, otherwise its initials. */
function skill_icon_html(array $item, string $size): string {
    if (($item['logo'] ?? '') !== '') {
        // size is a percent set in the admin; invert turns a dark logo white in dark mode
        $opts = $item['logo_opts'] ?? [];
        $scale = isset($opts['size']) ? max(60, min(140, (int) $opts['size'])) / 100 : 1;
        $invert = !empty($opts['invert']) ? ' skill-logo-inv' : '';
        $style = $scale === 1 ? '' : ' style="transform:scale(' . $scale . ')"';
        return '<span class="skill-icon' . $size . ' skill-logo-wrap' . $invert . '"><img class="skill-logo" src="' . e($item['logo']) . '" alt="" width="30" height="30" loading="lazy"' . $style . '></span>';
    }
    $svg = skill_icon_svg($item['icon']);
    if ($svg !== null) {
        return '<span class="skill-icon' . $size . '">' . $svg . '</span>';
    }
    return '<span class="skill-icon' . $size . ' skill-initials" aria-hidden="true">' . e(mb_strtoupper(mb_substr($item['name'], 0, 2))) . '</span>';
}

/** One skill card. A card with children becomes a native disclosure, so it works with keyboard and screen readers without script. */
function skill_card_html(array $group): string {
    $item = $group['item'];
    $icon = skill_icon_html($item, '');
    $head = $icon . '<span class="skill-name">' . e($item['name']) . '</span>';
    if (!$group['children']) {
        return '<li class="skill"' . ve_hidden_attr($item) . ' data-ve-skill="' . e($item['name']) . '" style="' . icon_zoom_style('skill:' . strtolower($item['name'])) . '">' . $head . '</li>';
    }
    $panelId = 'skill-panel-' . substr(md5($item['name']), 0, 8);
    $list = '';
    foreach ($group['children'] as $index => $child) {
        $childIcon = skill_icon_html($child, ' skill-icon-sm');
        $list .= '<li class="skill-child"' . ve_hidden_attr($child) . ' data-ve-skill="' . e($child['name']) . '" style="--i:' . $index . ';' . icon_zoom_style('skill:' . strtolower($child['name'])) . '">' . $childIcon . '<span>' . e($child['name']) . '</span></li>';
    }
    return '<li class="skill skill-parent"' . ve_hidden_attr($item) . ' data-ve-skill="' . e($item['name']) . '" style="' . icon_zoom_style('skill:' . strtolower($item['name'])) . '"><button type="button" class="skill-head" aria-expanded="false" aria-controls="' . $panelId . '">' . $head . '</button>'
        . '<ul class="skill-panel" id="' . $panelId . '" data-ve-group="' . e($item['name']) . '">' . $list . '</ul></li>';
}

/** Languages as "language | level" lines. A certificate or other sub-item is "name | | parent:Language" and sits in that language's panel. */
function language_items(string $text): array {
    $items = [];
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        $parts = array_map('trim', explode('|', $line));
        $name = $parts[0];
        if ($name === '') {
            continue;
        }
        $item = ['name' => $name, 'level' => '', 'parent' => '', 'icon' => ''];
        foreach (array_slice($parts, 1) as $part) {
            if (stripos($part, 'parent:') === 0) {
                $item['parent'] = trim(substr($part, 7));
            } elseif ($part !== '' && $item['level'] === '') {
                $item['level'] = $part;
            }
        }
        $items[] = $item;
    }
    return $items;
}

/** One language card. A language with sub-items opens a panel with them, the same way as a skill group. */
function language_card_html(array $group, string $lang = 'en'): string {
    $item = $group['item'];
    $text = '<span class="lang-text"><span class="lang-name">' . e($item['name']) . '</span>'
        . ($item['level'] !== '' ? '<span class="lang-level">' . e($item['level']) . '</span>' : '') . '</span>';
    if (!$group['children']) {
        return '<li class="skill lang-card">' . $text . '</li>';
    }
    $panelId = 'lang-panel-' . substr(md5($item['name']), 0, 8);
    $list = '';
    foreach ($group['children'] as $index => $child) {
        $list .= '<li class="skill-child" style="--i:' . $index . '"><span>' . e($child['name']) . '</span></li>';
    }
    return '<li class="skill skill-parent lang-card"><button type="button" class="skill-head" aria-expanded="false" aria-controls="' . $panelId . '">' . $text . '</button>'
        . '<ul class="skill-panel" id="' . $panelId . '">' . $list . '</ul></li>';
}
