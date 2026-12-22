<?php
declare(strict_types=1);
require __DIR__ . '/db.php';
require __DIR__ . '/i18n.php';
require_once __DIR__ . '/project_tree.php';

$lang = current_lang();
// One address per language, so search engines see one language per URL: Persian (the default) at /, English at /?lang=en.
// Only plain visits are redirected; preview, edit and other links with extra parameters are left alone.
$plainVisit = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && array_diff(array_keys($_GET), ['lang']) === [];
if ($plainVisit && ($_GET['lang'] ?? null) === 'fa') {
    // ?lang=fa saved the choice above; the Persian page itself lives at the bare address
    header('Location: ' . strtok((string) ($_SERVER['REQUEST_URI'] ?? '/'), '?'), true, 302);
    exit;
}
if (!isset($_GET['lang'])) {
    // The bare address depends on the saved choice: caches must keep one copy per cookie
    header('Vary: Cookie');
    if ($plainVisit && $lang === 'en') {
        header('Location: ?lang=en', true, 302);
        exit;
    }
}
$pdo = db();
$profile = [];
foreach ($pdo->query('SELECT k, v FROM profile') as $row) {
    $profile[$row['k']] = $row['v'];
}
// Theme: the published settings, or the draft when the admin's preview link is used
require_once __DIR__ . '/theme.php';
require_once __DIR__ . '/timeline.php';
require_once __DIR__ . '/skill_icons.php';
$themeSettings = theme_published($pdo);
$isPreview = false;
$previewToken = (string) ($_GET['preview'] ?? '');
if ($previewToken !== '' && ($draftSettings = theme_draft_for($previewToken)) !== null) {
    $themeSettings = $draftSettings;
    $isPreview = true;
}
// Visual edit mode (?edit=1): only for a signed-in admin. The admin session is read, never changed, and the page then loads the drag-and-drop editor.
$editMode = false;
$editCsrf = '';
if (isset($_GET['edit']) && isset($_COOKIE[session_name()])) {
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Strict']);
    ini_set('session.use_strict_mode', '1');
    session_start(['read_and_close' => true]);
    if (!empty($_SESSION['auth']) && time() - (int) ($_SESSION['seen'] ?? 0) <= 7200 && !empty($_SESSION['csrf'])) {
        $editMode = true;
        $editCsrf = (string) $_SESSION['csrf'];
        header('Cache-Control: no-store');
        header('X-Robots-Tag: noindex, nofollow');
    }
}
define('VE_EDIT', $editMode);
// Items hidden in /admin or the visual editor are left out of the public page (the IDE view never shows hidden projects).
// The visual editor still shows them, faded, so they can be shown again.
$isShown = fn(array $row) => VE_EDIT || ($row['hidden'] ?? '') !== '1';
$cardProjects = $pdo->query('SELECT * FROM projects ORDER BY sort, id DESC')->fetchAll();
$projects = array_values(array_filter($cardProjects, fn($p) => ($p['hidden'] ?? '') !== '1'));
$cardProjects = array_values(array_filter($cardProjects, $isShown));
$projectShots = [];
foreach ($pdo->query('SELECT project_id, path FROM project_media ORDER BY sort, id') as $shot) {
    $projectShots[$shot['project_id']][] = $shot['path'];
}
$papers = array_values(array_filter($pdo->query('SELECT * FROM papers ORDER BY sort, year DESC, id DESC')->fetchAll(), $isShown));
$slides = array_values(array_filter($pdo->query('SELECT * FROM presentations ORDER BY sort, year DESC, id DESC')->fetchAll(), $isShown));
$timeline = array_values(array_filter($pdo->query('SELECT * FROM timeline ORDER BY sort, id DESC')->fetchAll(), $isShown));
$education = array_values(array_filter($timeline, fn($t) => $t['kind'] === 'education'));
$experience = array_values(array_filter($timeline, fn($t) => $t['kind'] === 'experience'));
// Hero photo uploaded in /admin (a transparent PNG or WebP); empty means the built-in cutout
$heroPhoto = (string) ($profile['hero_photo'] ?? '');
// Content hash of the CSS and JS: changes whenever the files change, so caches can't serve an old build
$assetVersion = substr(md5((string) file_get_contents(__DIR__ . '/assets/style.css') . (string) file_get_contents(__DIR__ . '/assets/app.js')), 0, 8);
// Glass UI preview: ?ui=glass turns it on for this browser (cookie), ?ui=off turns it off. Visitors without it see the normal design.
$glassUi = ($_COOKIE['ui'] ?? '') === 'glass';
if (isset($_GET['ui'])) {
    $glassUi = $_GET['ui'] === 'glass';
    setcookie('ui', $glassUi ? 'glass' : '', ['expires' => $glassUi ? time() + 2592000 : time() - 3600, 'path' => '/', 'samesite' => 'Lax', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true]);
}
$glassVersion = $glassUi ? substr(md5((string) file_get_contents(__DIR__ . '/assets/glass.css') . (string) file_get_contents(__DIR__ . '/assets/glass.js')), 0, 8) : '';

/** Site text for one language: the same page markup is rendered once per language and shown as one pane. */
function render_pane(string $lang, array $shared): array {
    extract($shared, EXTR_SKIP);
    $dir = $lang === 'fa' ? 'rtl' : 'ltr';
    $name = loc($profile, 'name', $lang) ?: t('default_name', $lang);
    $headline = loc($profile, 'headline', $lang) ?: t('default_headline', $lang);
    $about = loc($profile, 'about', $lang);
    $words = preg_split('/\s+/u', trim($name)) ?: [];
    // The last word of the name gets the gradient highlight
    $lastWord = count($words) > 1 ? array_pop($words) : '';
    $firstWords = implode(' ', $words);
    // Projects: the Project window tree and the viewer source for every file (rendered on the server)
    $projectSources = [];
    $projectTree = $projects ? render_project_window($projects, $pdo, $lang, $projectSources) : '';
    $title = $name . ' · ' . ($headline !== '' ? $headline : t('default_title', $lang));
    ob_start();
    ?>
<a class="skip" href="#main"><?= e($lang === 'fa' ? 'رفتن به محتوا' : 'Skip to content') ?></a>

<header class="topbar">
  <div class="topbar-inner">
    <nav class="nav-links" aria-label="<?= e(t('projects', $lang)) ?>">
      <?php if (($profile['show_journey'] ?? '1') !== '0'): ?><a href="#journey"><span class="p-mark" aria-hidden="true"></span><?= e(t('journey', $lang)) ?></a><?php endif; ?>
      <?php if (($profile['show_projects'] ?? '1') !== '0'): ?><a href="#projects"><?= e(t('projects', $lang)) ?></a><?php endif; ?>
      <?php if (($profile['show_research'] ?? '1') !== '0'): ?><a href="#research"><?= e(t('papers', $lang)) ?></a><?php endif; ?>
      <?php if (($profile['show_slides'] ?? '1') !== '0'): ?><a href="#slides"><?= e(t('presentations', $lang)) ?></a><?php endif; ?>
    </nav>
    <div class="nav-actions">
      <span class="p-mark p-mark-top" aria-hidden="true"></span>
      <div class="lang-menu" data-lang-menu>
        <button type="button" class="tool lang-btn" aria-haspopup="true" aria-expanded="false" aria-controls="lang-list"><span class="lang-label"><?= e(t('language', $lang)) ?></span> <span class="arr" aria-hidden="true">▾</span></button>
        <ul class="lang-list" id="lang-list" hidden>
          <li><a href="?lang=fa" hreflang="fa" data-lang-choice="fa"<?= $lang === 'fa' ? ' aria-current="true"' : '' ?>><?= e(t('lang_fa', $lang)) ?></a></li>
          <li><a href="?lang=en" hreflang="en" data-lang-choice="en"<?= $lang === 'en' ? ' aria-current="true"' : '' ?>><?= e(t('lang_en', $lang)) ?></a></li>
          <li><a href="?lang=bin" data-lang-choice="bin" aria-label="<?= e(t('lang_bin', $lang)) ?>">01010</a></li>
        </ul>
      </div>
      <button type="button" class="tool" id="theme-toggle" aria-label="<?= e(t('toggle_theme', $lang)) ?>"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg></button>
      <a class="btn btn-primary" href="#contact"><?= e(t('contact_me', $lang)) ?></a>
    </div>
  </div>
</header>

<main id="main">
  <section id="top" class="hero">
    <div class="hero-text">
      <span class="pill"><span class="dot" aria-hidden="true"></span><bdi<?= ve_text('profile', 0, 'headline', $lang) ?>><?= e($headline) ?></bdi></span>
      <h1<?= ve_text('profile', 0, 'name', $lang) ?>><?= e($firstWords) ?><?php if ($lastWord !== ''): ?> <span class="grad"><?= e($lastWord) ?></span><?php endif; ?></h1>
      <?php if ($about !== ''): ?><p class="lead"<?= ve_text('profile', 0, 'about', $lang, true) ?>><?= nl2br(str_replace('Tobank', '<a href="#projects" class="tobank-link" data-project-link="Tobank">Tobank</a>', e($about))) ?></p><?php endif; ?>
      <div class="actions">
        <div class="cv-hero">
          <button type="button" class="btn btn-primary cv-hero-btn" aria-expanded="false"><?= e(t('download_cv', $lang)) ?></button>
          <div class="cv-hero-choices" hidden>
            <a class="btn btn-outline" href="<?= e(cv_url($profile, 'fa')) ?>" download="Parsa-Banitaba-Resume-fa.pdf" hreflang="fa">فارسی</a>
            <a class="btn btn-outline" href="<?= e(cv_url($profile, 'en')) ?>" download="Parsa-Banitaba-Resume-en.pdf" hreflang="en">English</a>
          </div>
        </div>
        <?php if (!empty($profile['email'])): ?><a class="btn btn-outline" href="mailto:<?= e($profile['email']) ?>"><?= e(t('email_me', $lang)) ?></a><?php endif; ?>
      </div>
      <?php $heroLocation = loc($profile, 'location', $lang); if ($heroLocation !== ''): ?>
        <p class="loc"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg><span<?= ve_text('profile', 0, 'location', $lang) ?>><?= e($heroLocation) ?></span></p>
      <?php endif; ?>
    </div>
    <div class="hero-art" aria-hidden="true">
      <span class="ring"></span>
      <div class="portrait">
        <img class="portrait-img" src="<?= e($heroPhoto !== '' ? $heroPhoto : 'assets/img/portrait-cutout.png?v=' . $assetVersion) ?>" alt="<?= e($name) ?>" width="520" height="753" decoding="async">
        <img class="portrait-bin" src="assets/img/portrait-binary-hoodie.png?v=<?= $assetVersion ?>" alt="" width="358" height="512" decoding="async">
        <img class="bin-eyes" src="assets/img/skull-eye.png?v=<?= $assetVersion ?>" alt="" width="340" height="323" decoding="async">
        <svg class="dash" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
          <path class="dash-tail" d="M12 40 L3 33 L5 42 L1 47 L14 46 Z" fill="#029EFD"/>
          <path class="dash-body" d="M10 42 C16 28 34 22 48 27 C55 29 58 34 56 38 C53 44 36 48 22 49 C16 50 11 47 10 42 Z" fill="#54C5F8"/>
          <path class="dash-wing" d="M24 34 L38 12 L50 13 L40 32 Z" fill="#01579B"/>
          <path class="dash-beak" d="M55 31 L63 35 L55 38 Z" fill="#FFB020"/>
          <circle class="dash-eye" cx="45" cy="31" r="2.4" fill="#0B1222"/>
          <path class="dash-legs" d="M30 47 L28 55 M36 47 L37 55" stroke="#01579B" stroke-width="2.4" stroke-linecap="round" fill="none"/>
        </svg>
      </div>
      <svg class="bin-skull" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><path d="M32 6C18 6 10 16 10 28c0 8 4 13 9 16v8h26v-8c5-3 9-8 9-16C54 16 46 6 32 6z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="23" cy="28" r="6" fill="currentColor"/><circle cx="41" cy="28" r="6" fill="currentColor"/><path d="M28 44v7M36 44v7M32 42v9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
      <span class="bin-scan" aria-hidden="true">SCAN 98% // ID PB-7F3A</span>
      <span class="chip chip-icon chip-a" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg></span>
      <span class="chip chip-icon chip-b" aria-hidden="true"><img src="assets/img/ide/flutter_logo.png?v=<?= $assetVersion ?>" alt="" width="27" height="32" decoding="async"></span>
    </div>
  </section>

<?php if (($profile['show_journey'] ?? '1') !== '0'): ?>
  <section id="journey" class="block reveal">
    <h2><?= e(t('journey', $lang)) ?></h2>
    <div class="timeline">
      <?php foreach ([['education', $education], ['experience', $experience]] as [$label, $items]): ?>
        <h3 class="sub"><?= e(t($label, $lang)) ?></h3>
        <?php if ($label === 'education'): ?>
          <ul class="edu-row" data-ve-list="education">
            <?php foreach ($items as $index => $item): echo education_item_html($item, $index, $lang); endforeach; ?>
          </ul>
        <?php else: ?>
        <ol class="tl tl-career" data-ve-list="experience">
          <?php foreach ($items as $index => $item):
            $current = str_contains(strtolower((string) $item['period']), 'now');
          ?>
            <li class="tl-item reveal<?= $current ? ' is-current' : '' ?>"<?= ve_hidden_attr($item) ?> data-ve-id="<?= (int) $item['id'] ?>" style="--dot-o: <?= timeline_dot_opacity(count($items) - 1 - $index) ?>;<?= icon_zoom_style('tl:' . (int) $item['id']) ?>">
              <article class="tl-card">
                <?= org_tile($item, $lang) ?>
                <div class="tl-body">
                  <p class="tl-org"<?= ve_text('timeline', (int) $item['id'], 'org', $lang) ?>><?= e(loc($item, 'org', $lang)) ?></p>
                  <h4 class="tl-role"<?= ve_text('timeline', (int) $item['id'], 'title', $lang) ?>><?= e(loc($item, 'title', $lang)) ?></h4>
                  <?php if (trim(loc($item, 'period', $lang)) !== '' || trim(loc($item, 'city', $lang)) !== '' || trim((string) $item['website']) !== ''): ?>
                  <p class="tl-meta">
                    <span class="period"<?= ve_text('timeline', (int) $item['id'], 'period', $lang) ?>><?= e(loc($item, 'period', $lang)) ?></span>
                    <?php if (trim(loc($item, 'city', $lang)) !== ''): ?><span class="tl-city"<?= ve_text('timeline', (int) $item['id'], 'city', $lang) ?>><?= e(loc($item, 'city', $lang)) ?></span><?php endif; ?>
                    <?= timeline_site($item, $lang) ?>
                  </p>
                  <?php endif; ?>
                </div>
              </article>
            </li>
          <?php endforeach; ?>
        </ol>
        <?php endif; ?>
      <?php endforeach; ?>
    </div>
    <?php
      $skillLogos = json_decode((string) ($profile['skill_logos'] ?? ''), true);
      $skillLogoOpts = json_decode((string) ($profile['skill_logo_opts'] ?? ''), true);
      $skills = skill_items(loc($profile, 'skills', $lang), is_array($skillLogos) ? $skillLogos : [], is_array($skillLogoOpts) ? $skillLogoOpts : []);
      if (!VE_EDIT) {
          // A hidden skill is left out, and so are the skills inside a hidden group
          $hiddenSkills = array_fill_keys(array_map(fn($s) => strtolower($s['name']), array_filter($skills, fn($s) => $s['hidden'])), true);
          $skills = array_values(array_filter($skills, fn($s) => !$s['hidden'] && !isset($hiddenSkills[strtolower($s['parent'])])));
      }
      $skillGroups = skill_groups($skills);
      $languages = language_items(loc($profile, 'languages', $lang));
      $languageGroups = skill_groups($languages);
    ?>
    <?php if ($skills || $languages): ?>
      <div class="skills-langs">
        <h3 class="sub"><?= e(t('skills_languages', $lang)) ?></h3>
        <?php if ($skills): ?>
          <p class="skills-label"><?= e(t('skills', $lang)) ?></p>
          <ul class="skill-grid" data-ve-list="skills">
            <?php foreach ($skillGroups as $group): ?><?= skill_card_html($group) ?><?php endforeach; ?>
          </ul>
        <?php endif; ?>
        <?php if ($languages): ?>
          <p class="skills-label"><?= e(t('languages', $lang)) ?></p>
          <ul class="skill-grid">
            <?php foreach ($languageGroups as $group): ?><?= language_card_html($group, $lang) ?><?php endforeach; ?>
            <li class="skill lang-card lang-tutorial">
              <div class="lang-menu" data-lang-menu>
                <button type="button" class="lang-btn" aria-haspopup="true" aria-expanded="false" aria-controls="tutorial-list"><span class="lang-name"><?= e(t('tutorial', $lang)) ?></span></button>
                <ul class="lang-list" id="tutorial-list" hidden>
                  <li><a href="english/" hreflang="en">English</a></li>
                  <li><a href="persian/" hreflang="fa">فارسی</a></li>
                </ul>
              </div>
            </li>
          </ul>
        <?php endif; ?>
      </div>
    <?php endif; ?>
  </section>
<?php endif; ?>

<?php if (($profile['show_projects'] ?? '1') !== '0'): ?>
  <section id="projects" class="block reveal">
    <h2><?= e(t('projects', $lang)) ?></h2>
    <div class="view-switch" id="view-switch" role="radiogroup" aria-label="<?= e(t('view_label', $lang)) ?>">
      <button type="button" role="radio" class="on" data-view="normal" aria-checked="true" tabindex="0">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
        <span><?= e(t('view_normal', $lang)) ?></span>
      </button>
      <button type="button" role="radio" data-view="ide" aria-checked="false" tabindex="-1">
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 2.5v11" stroke="currentColor" stroke-width="1.4"/></svg>
        <span><?= e(t('view_ide', $lang)) ?></span>
      </button>
    </div>

    <div class="pv-normal view-normal" id="view-normal">
      <div class="grid" data-ve-list="projects">
        <?php foreach ($cardProjects as $p): $shots = $projectShots[$p['id']] ?? []; ?>
          <?php
            // The card's links: one direct link, or a small list when the project has several (see project_options).
            $options = project_options($p, $lang);
            $primary = $options[0][1] ?? '';
          ?>
          <article class="card pcard"<?= ve_hidden_attr($p) ?> data-ve-id="<?= (int) $p['id'] ?>" style="<?= icon_zoom_style('project:' . (int) $p['id']) ?>" data-kind="<?= e($p['kind']) ?>" data-project="<?= e($p['title']) ?>">
            <?php if ($shots): ?>
              <figure class="pcard-shot"><img src="<?= e($shots[0]) ?>" alt="<?= e(loc($p, 'title', $lang)) ?>" loading="lazy"></figure>
            <?php endif; ?>
            <?= project_tile($p) ?>
            <h3<?= ve_text('projects', (int) $p['id'], 'title', $lang) ?>><?= e(loc($p, 'title', $lang)) ?></h3>
            <?php $owner = trim((string) (($lang === 'fa' ? ($p['owner_fa'] ?? '') : '') ?: ($p['owner'] ?? ''))); ?>
            <?php if ($owner !== ''): ?><p class="pcard-owner"><bdi><?= e($owner) ?></bdi> · <bdi>Contributor</bdi></p><?php else: $subtitle = trim(loc($p, 'subtitle', $lang)); if ($subtitle !== ''): ?><p class="pcard-owner"><?= e($subtitle) ?></p><?php endif; endif; ?>
            <?php $summaryText = loc($p, 'summary', $lang); ?>
            <p class="muted pcard-summary<?= substr_count($summaryText, "\n") === 1 && mb_strlen($summaryText) < 400 ? ' pcard-summary--lines' : '' ?>"<?= ve_text('projects', (int) $p['id'], 'summary', $lang, true) ?>><?= nl2br(e($summaryText)) ?></p>
            <?php $tags = array_filter(array_map('trim', explode(',', (string) $p['tags']))); ?>
            <?php if ($tags): ?>
              <ul class="pcard-tags"><?php foreach ($tags as $tag): ?><li><?= e($tag) ?></li><?php endforeach; ?></ul>
            <?php endif; ?>
            <?php if (count($shots) > 1): ?>
              <ul class="pcard-shots"><?php foreach (array_slice($shots, 1) as $more): ?><li><img src="<?= e($more) ?>" alt="<?= e(loc($p, 'title', $lang)) ?>" loading="lazy"></li><?php endforeach; ?></ul>
            <?php endif; ?>
            <?php if (count($options) === 1): ?>
              <a class="pcard-ext" href="<?= e($options[0][1]) ?>" target="_blank" rel="noopener"><?= e($options[0][0]) ?> <span class="arr" aria-hidden="true">→</span></a>
            <?php elseif (count($options) > 1): ?>
              <div class="pcard-menu">
                <button type="button" class="pcard-ext pcard-menu-btn" aria-haspopup="menu" aria-expanded="false"><?= $lang === 'fa' ? 'لینک‌ها' : 'Links' ?> <span class="arr" aria-hidden="true">▾</span></button>
                <ul class="pcard-menu-list" role="menu">
                  <?php foreach ($options as [$optionLabel, $optionUrl, $optionIcon]): ?>
                    <li role="none"><a role="menuitem" href="<?= e($optionUrl) ?>" target="_blank" rel="noopener"><?php if ($optionIcon !== ''): ?><img class="pmenu-icon" src="<?= e($optionIcon) ?>" alt="" width="20" height="20" loading="lazy"><?php endif; ?><span><?= e($optionLabel) ?></span></a></li>
                  <?php endforeach; ?>
                </ul>
              </div>
            <?php endif; ?>
          </article>
        <?php endforeach; ?>
      </div>
      <?php if (!$cardProjects): ?><p class="muted"><?= e(t('empty_projects', $lang)) ?></p><?php endif; ?>
    </div>

    <div class="bin-term" aria-hidden="true">
      <div class="bin-term-bar"><span>guest@parsa: ~</span></div>
      <pre class="bin-term-body">guest@parsa:~$ open projects
bash: open: permission denied
guest@parsa:~$ sudo open projects
[sudo] password for guest:
guest is not in the sudoers file.
You do not have admin access.
guest@parsa:~$ <span class="bin-caret">▌</span></pre>
    </div>
    <div class="pt-window" data-pt dir="ltr">
      <div class="pt-titlebar" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="pt-title">ParsaBanitaba.ir — <?= e(t('projects', $lang)) ?></span></div>
      <div class="pt-main">
        <aside class="pt-tool" id="pt-tool">
          <div class="pt-tool-head">
            <span class="pt-tool-title"><?= e(t('files_project', $lang)) ?></span>
            <div class="pt-icons">
              <button type="button" class="pt-btn" data-act="expand" aria-label="<?= e(t('expand_all', $lang)) ?>" title="<?= e(t('expand_all', $lang)) ?>">⊞</button>
              <button type="button" class="pt-btn" data-act="collapse" aria-label="<?= e(t('collapse_all', $lang)) ?>" title="<?= e(t('collapse_all', $lang)) ?>">⊟</button>
              <button type="button" class="pt-btn pt-close" data-act="close-drawer" aria-label="Close">✕</button>
            </div>
          </div>
          <nav class="pt-tree-wrap" aria-label="<?= e(t('projects', $lang)) ?>">
            <?php if ($projectTree !== ''): ?>
              <ul class="tree" id="pt-tree"><?= $projectTree ?></ul>
            <?php else: ?>
              <p class="muted pt-empty-tree"><?= e(t('empty_projects', $lang)) ?></p>
            <?php endif; ?>
          </nav>
        </aside>
        <div class="pt-split" id="pt-split" role="separator" aria-orientation="vertical" aria-label="Resize panels" tabindex="0"></div>
        <div class="pt-editor">
          <div class="pt-tabs" id="pt-tabs" role="tablist"></div>
          <div class="pt-view" id="pt-view"><p class="pt-hint"><?= e(t('select_file', $lang)) ?></p></div>
          <div class="pt-status">
            <span id="pt-status-path"></span>
            <span class="pt-status-right"><span id="pt-status-lang"></span><span>Read-only</span></span>
          </div>
        </div>
      </div>
      <button type="button" class="pt-toggle" id="pt-toggle" aria-expanded="false" aria-controls="pt-tool"><?= e(t('files_project', $lang)) ?></button>
      <div hidden id="pt-sources"><?= implode('', $projectSources) ?></div>
    </div>
  </section>
<?php endif; ?>

<?php if (($profile['show_research'] ?? '1') !== '0'): ?>
  <section id="research" class="block reveal">
    <h2><?= e(t('papers', $lang)) ?></h2>
    <div class="media-grid media-rows" data-ve-list="papers">
    <?php foreach ($papers as $paper): $files = json_decode((string) ($paper['files'] ?? ''), true) ?: []; ?>
      <article class="media-card"<?= ve_hidden_attr($paper) ?> data-ve-id="<?= (int) $paper['id'] ?>">
        <div class="media-thumb"><?php if (!empty($paper['cover'])): ?><img class="media-cover" src="<?= e($paper['cover']) ?>" alt="<?= e(loc($paper, 'title', $lang)) ?>" width="640" height="400" loading="lazy" decoding="async"><?php endif; ?></div>
        <div class="media-body">
          <h3><span<?= ve_text('papers', (int) $paper['id'], 'title', $lang) ?>><?= e(loc($paper, 'title', $lang)) ?></span><?php if (trim(($paper['venue'] ?? '') . ' ' . ($paper['year'] ?? '')) !== ''): ?> <span class="media-date"><?= e(trim(($paper['venue'] ?? '') . ' ' . ($paper['year'] ?? ''))) ?></span><?php endif; ?></h3>
          <?php
            // The PDF and the uploaded files are one list, always shown in a "Files" disclosure, even with one item.
            $fileList = [];
            if ($paper['pdf']) $fileList[] = ['label' => 'PDF', 'href' => $paper['pdf'], 'download' => false];
            foreach ($files as $file) $fileList[] = ['label' => $file['label'], 'href' => $file['path'], 'download' => true];
            $folded = $fileList !== [];
          ?>
          <div class="links media-files">
            <?php if ($paper['doi']): ?><a href="https://doi.org/<?= e($paper['doi']) ?>" target="_blank" rel="noopener">DOI</a><?php endif; ?>
          </div>
          <?php if ($folded): ?>
          <details class="paper-files">
            <summary><?= $lang === 'fa' ? 'فایل‌ها' : 'Files' ?></summary>
            <ul>
              <?php foreach ($fileList as $item): ?>
              <li><a href="<?= e($item['href']) ?>" <?= $item['download'] ? 'download' : 'target="_blank" rel="noopener"' ?>><?= e($item['label']) ?></a></li>
              <?php endforeach; ?>
            </ul>
          </details>
          <?php endif; ?>
        </div>
      </article>
    <?php endforeach; ?>
    </div>
    <?php if (!$papers): ?><p class="muted"><?= e(t('empty_papers', $lang)) ?></p><?php endif; ?>
  </section>
<?php endif; ?>

<?php if (($profile['show_slides'] ?? '1') !== '0'): ?>
  <section id="slides" class="block reveal">
    <h2><?= e(t('presentations', $lang)) ?></h2>
    <div class="media-grid media-squares" data-ve-list="slides">
    <?php foreach ($slides as $s): ?>
      <article class="media-card"<?= ve_hidden_attr($s) ?> data-ve-id="<?= (int) $s['id'] ?>">
        <div class="media-thumb"><?php if (!empty($s['cover'])): ?><img class="media-cover" src="<?= e($s['cover']) ?>" alt="<?= e(loc($s, 'title', $lang)) ?>" width="640" height="400" loading="lazy" decoding="async"><?php endif; ?></div>
        <div class="media-body">
          <h3<?= ve_text('presentations', (int) $s['id'], 'title', $lang) ?>><?= e(loc($s, 'title', $lang)) ?></h3>
          <?php if (trim(($s['event'] ?? '') . ' ' . ($s['year'] ?? '')) !== ''): ?><p class="muted"><?= e(trim(($s['event'] ?? '') . ' ' . ($s['year'] ?? ''))) ?></p><?php endif; ?>
          <div class="links">
            <?php if ($s['pptx']): ?><a href="<?= e($s['pptx']) ?>" download><?= e(t('download_pptx', $lang)) ?></a><?php endif; ?>
            <?php if ($s['pdf']): ?><a href="<?= e($s['pdf']) ?>" target="_blank" rel="noopener"><?= e(t('open_pdf', $lang)) ?></a><?php endif; ?>
            <?php if (safe_href((string) ($s['view_url'] ?? '')) !== ''): ?><a href="<?= e(safe_href((string) $s['view_url'])) ?>"><?= e(t('open_view', $lang)) ?></a><?php endif; ?>
          </div>
        </div>
      </article>
    <?php endforeach; ?>
    </div>
    <?php if (!$slides): ?><p class="muted"><?= e(t('empty_slides', $lang)) ?></p><?php endif; ?>
  </section>
<?php endif; ?>

  <section id="contact" class="inverted reveal">
    <div class="contact-grid">
      <div>
        <h2><?= e(t('contact_me', $lang)) ?></h2>
      </div>
      <div class="contact-cards">
        <?php
        // Each card: [href, label, shown value (null: icon and label only), svg viewBox, svg inner markup, opens in a new tab]
        $cards = [];
        if (safe_href((string) ($profile['github'] ?? '')) !== '') $cards[] = [safe_href((string) $profile['github']), 'GitHub', null, '0 0 16 16', '<path fill="currentColor" stroke="none" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>', true];
        if (safe_href((string) ($profile['linkedin'] ?? '')) !== '') $cards[] = [safe_href((string) $profile['linkedin']), 'LinkedIn', null, '0 0 24 24', '<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M7 10v7M7 6.8v.2M11 17v-7M11 13c0-1.7 1.2-3 2.8-3s2.7 1.3 2.7 3v4"/>', true];
        if (!empty($profile['email'])) $cards[] = ['mailto:' . $profile['email'], t('email', $lang), $profile['email'], '0 0 24 24', '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>', false];
        if (!empty($profile['phone'])) $cards[] = ['tel:' . preg_replace('/\s+/', '', $profile['phone']), t('phone', $lang), $profile['phone'], '0 0 24 24', '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>', false];
        foreach ($cards as [$href, $label, $value, $viewBox, $icon, $external]): ?>
          <a class="cc" href="<?= e($href) ?>"<?= $external ? ' target="_blank" rel="noopener"' : '' ?>>
            <svg class="cc-ico" viewBox="<?= $viewBox ?>" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><?= $icon ?></svg>
            <span class="cc-text">
              <?php if ($value === null): ?>
                <bdi class="cc-value"><?= e($label) ?></bdi>
              <?php else: ?>
                <span class="cc-label"><?= e($label) ?></span>
                <bdi class="cc-value" dir="ltr"><?= e($value) ?></bdi>
              <?php endif; ?>
            </span>
          </a>
        <?php endforeach; ?>
      </div>
    </div>
  </section>
</main>

<div class="cv-dock">
  <div class="cv-choices" id="cv-choices" hidden>
    <a class="btn btn-outline" href="<?= e(cv_url($profile, 'fa')) ?>" download="Parsa-Banitaba-Resume-fa.pdf" hreflang="fa">فارسی</a>
    <a class="btn btn-outline" href="<?= e(cv_url($profile, 'en')) ?>" download="Parsa-Banitaba-Resume-en.pdf" hreflang="en">English</a>
  </div>
  <button type="button" class="btn btn-primary cv-fab" aria-expanded="false" aria-controls="cv-choices"><?= e(t('download_cv', $lang)) ?></button>
</div>
<a class="to-top" href="#top" aria-label="<?= e(t('back_to_top', $lang)) ?>" title="<?= e(t('back_to_top', $lang)) ?>"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 14l6-6 6 6"/></svg></a>

<footer class="muted">
  <span class="p-mark" aria-hidden="true"></span><span<?= ve_text('profile', 0, 'footer_text', $lang) ?>><?= trim((string) ($profile['footer_text'] ?? '')) !== '' ? e($profile['footer_text']) : '© ' . date('Y') . ' ' . e($name) ?></span>
</footer>
<?php
    $html = ob_get_clean();
    return compact('html', 'dir', 'name', 'headline', 'about', 'title');
}

/** Meta description for one language: the profile's own text when set, otherwise name, headline and the start of the about text. */
function site_description(array $pane, array $profile): string {
    $summary = trim(preg_replace('/\s+/u', ' ', strip_tags($pane['about'])));
    $description = mb_substr(trim($pane['name'] . ' · ' . $pane['headline'] . ($summary !== '' ? ' — ' . $summary : '')), 0, 160);
    if (trim((string) ($profile['meta_description'] ?? '')) !== '') {
        $description = trim((string) $profile['meta_description']);
    }
    return $description;
}

/** Ids are unique across both panes: the Persian pane's ids, their in-page links and their references get a suffix. */
function suffix_ids(string $html, string $suffix): string {
    $html = preg_replace_callback('/(\s)(id|for|aria-controls|aria-labelledby|aria-describedby|data-src)="([^"]*)"/', fn($m) => $m[1] . $m[2] . '="' . $m[3] . $suffix . '"', $html);
    return preg_replace_callback('/href="#([^"]+)"/', fn($m) => 'href="#' . $m[1] . $suffix . '"', $html);
}

$lang = current_lang();
$shared = compact('pdo', 'profile', 'projects', 'cardProjects', 'projectShots', 'papers', 'slides', 'education', 'experience', 'heroPhoto', 'assetVersion');
$panes = ['en' => render_pane('en', $shared), 'fa' => render_pane('fa', $shared)];
$descs = ['en' => site_description($panes['en'], $profile), 'fa' => site_description($panes['fa'], $profile)];
$titles = ['en' => $panes['en']['title'], 'fa' => $panes['fa']['title']];
$active = $panes[$lang];
$dir = $active['dir'];
$name = $active['name'];
$headline = $active['headline'];
$about = $active['about'];
?>
<!doctype html>
<html lang="<?= $lang ?>" dir="<?= $dir ?>" data-title-en="<?= e($titles['en']) ?>" data-title-fa="<?= e($titles['fa']) ?>" data-desc-en="<?= e($descs['en']) ?>" data-desc-fa="<?= e($descs['fa']) ?>"<?= $themeSettings['theme_mode'] !== 'system' ? ' data-theme="' . $themeSettings['theme_mode'] . '"' : '' ?> data-motion="<?= $themeSettings['theme_motion'] ?>" data-glass="<?= $themeSettings['theme_glass'] ?>"<?= $glassUi ? ' class="ui-glass"' : '' ?>>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<?php
// Browser chrome colour (status bar, address bar, overscroll) follows the theme: the forced theme gets one tag, system gets one per scheme.
$chromeColors = ['light' => '#FAFAFA', 'dark' => '#0B1222'];
$chromeMode = $themeSettings['theme_mode'];
if (isset($chromeColors[$chromeMode])) {
    echo '<meta name="theme-color" content="' . $chromeColors[$chromeMode] . '">' . "\n";
} else {
    echo '<meta name="theme-color" content="' . $chromeColors['light'] . '" media="(prefers-color-scheme: light)">' . "\n";
    echo '<meta name="theme-color" content="' . $chromeColors['dark'] . '" media="(prefers-color-scheme: dark)">' . "\n";
}
?>
<meta name="color-scheme" content="light dark">
<?php
// Search and sharing metadata. The site lives at the domain; each language has its own address.
$siteUrl = 'https://parsabanitaba.ir';
$langUrls = ['fa' => $siteUrl . '/', 'en' => $siteUrl . '/?lang=en'];
$pageUrl = $langUrls[$lang];
$summary = trim(preg_replace('/\s+/u', ' ', strip_tags($about)));
$description = $descs[$lang];
$photoImage = $siteUrl . '/' . ($heroPhoto !== '' ? $heroPhoto : 'assets/img/portrait-cutout.png');
$shareImage = $siteUrl . '/assets/img/share-1200x630.png?v=' . $assetVersion;
// Structured data from the site's own content: skills, the current job, the universities and the published packages
$knowsAbout = array_values(array_unique(array_map(fn($s) => $s['name'], array_filter(skill_items((string) ($profile['skills'] ?? ''), [], []), fn($s) => !$s['hidden']))));
$worksFor = null;
foreach ($experience as $job) {
    if (preg_match('/now|present|اکنون|تاکنون/iu', (string) $job['period'])) {
        $worksFor = array_filter(['@type' => 'Organization', 'name' => (string) $job['org'], 'url' => (string) ($job['website'] ?? '')]);
        break;
    }
}
$alumniOf = [];
foreach ($education as $school) {
    if (preg_match('/university|دانشگاه/iu', (string) $school['org'])) {
        $alumniOf[] = array_filter(['@type' => 'CollegeOrUniversity', 'name' => (string) $school['org'], 'url' => (string) ($school['website'] ?? '')]);
    }
}
$alumniOf = array_values(array_unique($alumniOf, SORT_REGULAR));
$packageLinks = [];
foreach ($projects as $proj) {
    foreach (json_decode((string) ($proj['extra_links'] ?? ''), true) ?: [] as $link) {
        if (is_array($link) && preg_match('#^https://pub\.dev/packages/#', (string) ($link['url'] ?? ''))) {
            $packageLinks[] = (string) $link['url'];
        }
    }
}
$personData = [
    '@context' => 'https://schema.org',
    '@type' => 'Person',
    'name' => 'Parsa Banitaba',
    'alternateName' => 'پارسا بنی‌طباء',
    'jobTitle' => $headline,
    'description' => $summary !== '' ? mb_substr($summary, 0, 300) : null,
    'url' => $siteUrl . '/',
    'image' => $photoImage,
    'email' => !empty($profile['email']) ? 'mailto:' . $profile['email'] : null,
    'knowsAbout' => $knowsAbout ?: ['Flutter', 'Dart'],
    'worksFor' => $worksFor,
    'alumniOf' => $alumniOf ?: null,
    'address' => ['@type' => 'PostalAddress', 'addressLocality' => 'Tehran', 'addressCountry' => 'IR'],
    'sameAs' => array_values(array_unique(array_filter([$profile['github'] ?? '', $profile['linkedin'] ?? '', ...$packageLinks]))),
];
$personData = array_filter($personData, fn($v) => $v !== null && $v !== []);
// Search engines read the page as a profile page about one person, inside the site
$structuredData = [
    '@context' => 'https://schema.org',
    '@graph' => [
        ['@type' => 'WebSite', '@id' => $siteUrl . '/#website', 'url' => $siteUrl . '/', 'name' => $lang === 'fa' ? 'پارسا بنی‌طباء' : 'Parsa Banitaba', 'inLanguage' => ['fa', 'en']],
        ['@type' => 'ProfilePage', '@id' => $pageUrl . '#page', 'url' => $pageUrl, 'name' => $titles[$lang], 'inLanguage' => $lang, 'isPartOf' => ['@id' => $siteUrl . '/#website'], 'mainEntity' => ['@id' => $siteUrl . '/#person']],
        ['@id' => $siteUrl . '/#person'] + array_diff_key($personData, ['@context' => true]),
    ],
];
?>
<title><?= e($titles[$lang]) ?></title>
<meta name="description" content="<?= e($description) ?>">
<meta name="robots" content="<?= $isPreview || $editMode || $glassUi ? 'noindex, nofollow' : 'index, follow' ?>">
<link rel="canonical" href="<?= e($pageUrl) ?>">
<link rel="alternate" hreflang="fa" href="<?= e($langUrls['fa']) ?>">
<link rel="alternate" hreflang="en" href="<?= e($langUrls['en']) ?>">
<link rel="alternate" hreflang="x-default" href="<?= e($langUrls['fa']) ?>">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="<?= e($name) ?>">
<meta property="og:title" content="<?= e($name) ?> · <?= e($headline) ?>">
<meta property="og:description" content="<?= e($description) ?>">
<meta property="og:url" content="<?= e($pageUrl) ?>">
<meta property="og:image" content="<?= e($shareImage) ?>">
<meta property="og:image:secure_url" content="<?= e($shareImage) ?>">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="<?= e($name) ?>">
<meta property="og:locale" content="<?= $lang === 'fa' ? 'fa_IR' : 'en_US' ?>">
<meta property="og:locale:alternate" content="<?= $lang === 'fa' ? 'en_US' : 'fa_IR' ?>">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="<?= e($name) ?> · <?= e($headline) ?>">
<meta name="twitter:description" content="<?= e($description) ?>">
<meta name="twitter:image" content="<?= e($shareImage) ?>">
<meta name="twitter:image:alt" content="<?= e($name) ?>">
<link rel="icon" href="assets/img/favicon-32.png?v=<?= $assetVersion ?>" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="assets/img/apple-touch-icon.png?v=<?= $assetVersion ?>">
<script type="application/ld+json"><?= json_encode($structuredData, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP) ?></script>
<script>
  // Apply the saved theme before first paint to avoid a flash.
  try { var s = localStorage.getItem('theme'); if (s) document.documentElement.dataset.theme = s; } catch (e) {}
  // Projects view before first paint: #projects-ide wins, then the saved choice, then Normal.
  try {
    var pv = location.hash === '#projects-ide' ? 'ide' : localStorage.getItem('projects-view');
    document.documentElement.dataset.projectsView = pv === 'ide' ? 'ide' : 'normal';
  } catch (e) { document.documentElement.dataset.projectsView = 'normal'; }
</script>
<link rel="stylesheet" href="assets/style.css?v=<?= $assetVersion ?>">
<style id="theme"><?= theme_css($themeSettings) ?></style>
<?php if ($glassUi): ?><link rel="stylesheet" href="assets/glass.css?v=<?= $glassVersion ?>"><?php endif; ?>
<?php if ($editMode): ?>
<meta name="ve-csrf" content="<?= e($editCsrf) ?>">
<link rel="stylesheet" href="assets/visual-edit.css?v=<?= substr(md5((string) file_get_contents(__DIR__ . '/assets/visual-edit.css') . (string) file_get_contents(__DIR__ . '/assets/visual-edit.js')), 0, 8) ?>">
<?php endif; ?>
</head>
<body>
<?php foreach (['en', 'fa'] as $paneLang): $pane = $panes[$paneLang]; ?>
<div class="pane" data-pane="<?= $paneLang ?>" lang="<?= $paneLang ?>" dir="<?= $pane['dir'] ?>"<?= $paneLang === $lang ? '' : ' hidden' ?>>
<?= $paneLang === 'fa' ? suffix_ids($pane['html'], '-fa') : $pane['html'] ?>
</div>
<?php endforeach; ?>

<!-- build <?= $assetVersion ?> -->

<script src="assets/app.js?v=<?= $assetVersion ?>" defer></script>
<?php if ($glassUi): ?><script src="assets/glass.js?v=<?= $glassVersion ?>" defer></script><?php endif; ?>
<?php if ($editMode): ?><script src="assets/visual-edit.js?v=<?= substr(md5((string) file_get_contents(__DIR__ . '/assets/visual-edit.js')), 0, 8) ?>" defer></script><?php endif; ?>
</body>
</html>
