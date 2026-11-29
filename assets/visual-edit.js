// Visual editor (index.php?edit=1, signed-in admin only): drag skills, education, experience and projects into place on the real page, then Save.
// Mouse: drag any card. Touch: drag by the ⠿ handle, so the page still scrolls normally. Keyboard: focus a handle, then the arrow keys.
(function () {
  'use strict';
  const csrfMeta = document.querySelector('meta[name="ve-csrf"]');
  if (!csrfMeta) return;
  const html = document.documentElement;
  html.classList.add('ve-on');

  const ITEM = '[data-ve-skill], [data-ve-id]';
  const LIST = '[data-ve-list], [data-ve-group]';
  const panes = () => Array.from(document.querySelectorAll('.pane[data-pane="en"], .pane[data-pane="fa"]'));
  const activePane = () => panes().find((p) => !p.hidden) || panes()[0];
  const fa = () => (activePane() || {}).dataset?.pane === 'fa';

  const TEXT = {
    fa: {
      title: 'ویرایش ویژوال',
      hint: 'روی هر متن بزنید تا همان‌جا ویرایشش کنید. کارت‌ها را با موس بکشید؛ روی گوشی از دستگیره‌ی ⠿ بگیرید. برای بردن یک مهارت داخل گروه، آن را وسط کارت گروه رها کنید.',
      save: 'ذخیره', saving: 'در حال ذخیره…', undo: 'لغو همه', exit: 'خروج', back: 'برگشت یک قدم (Ctrl+Z)', fwd: 'انجام دوباره (Ctrl+Shift+Z)',
      backLabel: 'برگشت', fwdLabel: 'دوباره', undoTip: 'لغو همه‌ی تغییرات ذخیره‌نشده', exitTip: 'خروج از ویرایشگر', saveTip: 'ذخیره‌ی همه‌ی تغییرات روی سایت',
      alignL: 'چپ‌چین', alignC: 'وسط‌چین', alignR: 'راست‌چین', bigger: 'بزرگ‌تر کردن متن', smaller: 'کوچک‌تر کردن متن', reset: 'برگرداندن شکل متن به حالت اولیه',
      hide: 'پنهان کردن از سایت', show: 'نمایش دوباره در سایت', del: 'حذف', confirmDel: 'این موارد برای همیشه حذف می‌شوند: {n} مورد. ادامه می‌دهید؟',
      saved: 'ذخیره شد. سایت حالا همین شکل است.', unsaved: 'تغییرات ذخیره نشده دارید', none: 'تغییری نیست',
      failed: 'ذخیره نشد: ', offline: 'اتصال برقرار نشد. دوباره امتحان کنید.',
      handle: 'جابه‌جا کردن (موس یا کلیدهای جهت)', logo: 'عوض کردن لوگو', zoomIn: 'بزرگ‌تر کردن آیکون', full: 'همه‌ی جزئیات در پنل (لینک‌ها، تگ‌ها، فایل‌ها)', zoomOut: 'کوچک‌تر کردن آیکون', leave: 'تغییرات ذخیره نشده از بین می‌رود.',
    },
    en: {
      title: 'Visual edit',
      hint: 'Click any text to edit it in place. Drag cards with the mouse; on a phone, hold the ⠿ handle. To put a skill inside a group, drop it on the middle of the group card.',
      save: 'Save', saving: 'Saving…', undo: 'Discard all', exit: 'Exit', back: 'Undo (Ctrl+Z)', fwd: 'Redo (Ctrl+Shift+Z)',
      backLabel: 'Undo', fwdLabel: 'Redo', undoTip: 'Discard all unsaved changes', exitTip: 'Leave the editor', saveTip: 'Save all changes to the site',
      alignL: 'Align left', alignC: 'Align centre', alignR: 'Align right', bigger: 'Bigger text', smaller: 'Smaller text', reset: 'Reset text style',
      hide: 'Hide from the site', show: 'Show on the site again', del: 'Delete', confirmDel: '{n} item(s) will be deleted for good. Continue?',
      saved: 'Saved. The site now looks like this.', unsaved: 'You have unsaved changes', none: 'No changes',
      failed: 'Not saved: ', offline: 'Could not connect. Try again.',
      handle: 'Move (mouse or arrow keys)', logo: 'Change logo', zoomIn: 'Bigger icon', full: 'All details in the panel (links, tags, files)', zoomOut: 'Smaller icon', leave: 'Unsaved changes will be lost.',
    },
  };
  const tr = (key) => TEXT[fa() ? 'fa' : 'en'][key];

  // ---- Layout: what the page shows now, read from one pane ----
  const skillLayout = (pane) => {
    const grid = pane.querySelector('[data-ve-list="skills"]');
    if (!grid) return null;
    const out = [];
    grid.querySelectorAll(':scope > [data-ve-skill]:not([data-ve-deleted])').forEach((top) => {
      out.push({ name: top.dataset.veSkill, parent: '' });
      top.querySelectorAll(':scope > .skill-panel > [data-ve-skill]:not([data-ve-deleted])').forEach((child) => out.push({ name: child.dataset.veSkill, parent: top.dataset.veSkill }));
    });
    return out;
  };
  const idOrder = (pane, list) => {
    const box = pane.querySelector('[data-ve-list="' + list + '"]');
    return box ? Array.from(box.querySelectorAll(':scope > [data-ve-id]:not([data-ve-deleted])'), (el) => Number(el.dataset.veId)) : null;
  };
  // Icon zoom: a factor per icon (skill:name, tl:id, project:id), shown on the page as --icon-z on the card
  const zoomKey = (item) => {
    if (item.dataset.veSkill) return 'skill:' + item.dataset.veSkill.toLowerCase();
    const list = item.parentElement && item.parentElement.dataset.veList;
    if (list === 'projects') return 'project:' + item.dataset.veId;
    if (list === 'education' || list === 'experience') return 'tl:' + item.dataset.veId;
    return '';
  };
  const zoomOf = (item) => parseFloat(item.style.getPropertyValue('--icon-z')) || 1;
  const zoomMap = (pane) => {
    const map = {};
    pane.querySelectorAll(ITEM).forEach((item) => { const key = zoomKey(item); if (key) map[key] = zoomOf(item); });
    return map;
  };
  let zoomInit = null;
  // Hide / delete: a key per item (skill:Name, or list:id), kept as data-ve-hidden / data-ve-deleted on the card in both panes
  const itemKey = (item) => {
    if (item.dataset.veSkill) return 'skill:' + item.dataset.veSkill;
    const list = item.parentElement && item.parentElement.dataset.veList;
    return list && item.dataset.veId ? list + ':' + item.dataset.veId : '';
  };
  const itemsByKey = (key) => panes().flatMap((pane) => Array.from(pane.querySelectorAll(ITEM)).filter((el) => itemKey(el) === key));
  let hiddenInit = null;
  const flagMap = (pane, attr) => {
    const map = {};
    pane.querySelectorAll(ITEM).forEach((item) => { const key = itemKey(item); if (key && item.hasAttribute(attr)) map[key] = 1; });
    return map;
  };
  const layoutOf = (pane) => {
    const out = {};
    if (hiddenInit) {
      const now = flagMap(pane, 'data-ve-hidden');
      const changed = {};
      new Set([...Object.keys(now), ...Object.keys(hiddenInit)]).forEach((key) => { if (!now[key] !== !hiddenInit[key]) changed[key] = now[key] ? 1 : 0; });
      if (Object.keys(changed).length) out.hidden = changed;
    }
    const deleted = Object.keys(flagMap(pane, 'data-ve-deleted'));
    if (deleted.length) out.deleted = deleted;
    if (zoomInit) {
      const now = zoomMap(pane);
      const changed = {};
      Object.keys(now).forEach((key) => { if (Math.abs(now[key] - (zoomInit[key] || 1)) > 0.001) changed[key] = now[key]; });
      if (Object.keys(changed).length) out.zoom = changed;
    }
    const skills = skillLayout(pane);
    if (skills) out.skills = skills;
    ['education', 'experience', 'projects', 'papers', 'slides'].forEach((list) => { const ids = idOrder(pane, list); if (ids) out[list] = ids; });
    return out;
  };

  // ---- Skill cards change shape between the grid (card) and a group's panel (row) ----
  const asChild = (li) => {
    if (li.classList.contains('skill-child')) return;
    li.className = 'skill-child';
    li.querySelector('.skill-icon')?.classList.add('skill-icon-sm');
    li.querySelector('.skill-name')?.removeAttribute('class');
  };
  const asTop = (li) => {
    if (!li.classList.contains('skill-child')) return;
    li.className = 'skill';
    li.removeAttribute('style');
    li.querySelector('.skill-icon')?.classList.remove('skill-icon-sm');
    const label = Array.from(li.children).find((el) => el.tagName === 'SPAN' && !el.classList.contains('skill-icon'));
    if (label) label.className = 'skill-name';
  };
  const fitTo = (li, list) => {
    if (!li.dataset.veSkill) return;
    if (list.dataset.veGroup !== undefined) asChild(li); else asTop(li);
  };
  const renumber = (pane) => pane.querySelectorAll('.skill-panel[data-ve-group]').forEach((panel) => {
    panel.querySelectorAll(':scope > .skill-child').forEach((c, i) => c.style.setProperty('--i', String(i)));
  });

  // The other language pane is rearranged to match, so switching language keeps the edits
  const mirror = (from) => applyLayout(layoutOf(from), from);
  const applyLayout = (layout, except) => {
    panes().forEach((pane) => {
      if (pane === except) return;
      ['education', 'experience', 'projects', 'papers', 'slides'].forEach((list) => {
        const box = pane.querySelector('[data-ve-list="' + list + '"]');
        (layout[list] || []).forEach((id) => { const el = box && box.querySelector(':scope > [data-ve-id="' + id + '"]'); if (el) box.appendChild(el); });
      });
      const grid = pane.querySelector('[data-ve-list="skills"]');
      if (!grid || !layout.skills) return;
      const byName = new Map();
      grid.querySelectorAll('[data-ve-skill]').forEach((el) => byName.set(el.dataset.veSkill.toLowerCase(), el));
      layout.skills.forEach((entry) => {
        const el = byName.get(entry.name.toLowerCase());
        if (!el) return;
        const parent = entry.parent ? byName.get(entry.parent.toLowerCase()) : null;
        const panel = parent ? parent.querySelector(':scope > .skill-panel') : null;
        const target = panel || grid;
        fitTo(el, target);
        target.appendChild(el);
      });
      renumber(pane);
    });
  };

  // ---- Handles and logo buttons ----
  const GRIP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><g fill="currentColor"><circle cx="5.5" cy="3.5" r="1.4"/><circle cx="10.5" cy="3.5" r="1.4"/><circle cx="5.5" cy="8" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/><circle cx="5.5" cy="12.5" r="1.4"/><circle cx="10.5" cy="12.5" r="1.4"/></g></svg>';
  const PIC = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/></svg>';
  const PEN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
  const EYE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="ve-eye-off" d="M4 4l16 16"/></svg>';
  const TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
  const FULL_TABLE = { education: 'timeline', experience: 'timeline', projects: 'projects', papers: 'papers', slides: 'presentations' };
  const pendingLogos = new Map(); // lowercase skill name -> { name, file, url }
  const decorate = () => {
    panes().forEach((pane) => pane.querySelectorAll(ITEM).forEach((item) => {
      if (!item.closest(LIST) || item.querySelector(':scope > .ve-handle')) return;
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 've-handle';
      handle.innerHTML = GRIP;
      item.prepend(handle);
      if (zoomKey(item)) {
        const zoom = document.createElement('span');
        zoom.className = 've-zoom';
        zoom.innerHTML = '<button type="button" class="ve-zm">−</button><span class="ve-zv"></span><button type="button" class="ve-zp">+</button>';
        item.append(zoom);
      }
      const table = FULL_TABLE[item.parentElement.dataset.veList];
      if (table && item.dataset.veId) {
        const full = document.createElement('a');
        full.className = 've-full';
        full.href = 'admin/index.php?t=' + table + '&id=' + item.dataset.veId;
        full.target = '_blank';
        full.rel = 'noopener';
        full.innerHTML = PEN;
        item.prepend(full);
      }
      ['ve-hide', 've-del'].forEach((cls) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = cls;
        btn.innerHTML = cls === 've-hide' ? EYE : TRASH;
        item.prepend(btn);
      });
      if (item.dataset.veSkill) {
        const pic = document.createElement('button');
        pic.type = 'button';
        pic.className = 've-logo';
        pic.innerHTML = PIC;
        item.prepend(pic);
      }
    }));
    relabel();
  };
  const showZoom = () => document.querySelectorAll('.ve-zoom').forEach((box) => {
    box.querySelector('.ve-zv').textContent = Math.round(zoomOf(box.parentElement) * 100) + '%';
  });
  const setZoom = (key, z) => {
    const value = String(Math.round(Math.max(0.5, Math.min(2, z)) * 100) / 100);
    panes().forEach((pane) => pane.querySelectorAll(ITEM).forEach((item) => { if (zoomKey(item) === key) item.style.setProperty('--icon-z', value); }));
    showZoom();
  };
  const showLogo = (name, url) => {
    panes().forEach((pane) => pane.querySelectorAll('[data-ve-skill]').forEach((item) => {
      if (item.dataset.veSkill.toLowerCase() !== name) return;
      const icon = item.querySelector('.skill-head .skill-icon, :scope > .skill-icon');
      if (!icon) return;
      if (icon.dataset.veIconHtml === undefined) { icon.dataset.veIconHtml = icon.innerHTML; icon.dataset.veIconClass = icon.className; }
      if (!url) { icon.innerHTML = icon.dataset.veIconHtml; icon.className = icon.dataset.veIconClass; return; }
      icon.classList.remove('skill-initials');
      icon.classList.add('skill-logo-wrap');
      icon.innerHTML = '';
      const img = document.createElement('img');
      img.className = 'skill-logo';
      img.alt = '';
      img.width = 30;
      img.height = 30;
      img.src = url;
      icon.appendChild(img);
    }));
  };
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg';
  picker.hidden = true;
  let pickFor = null;
  picker.addEventListener('change', () => {
    const file = picker.files && picker.files[0];
    const name = pickFor;
    picker.value = '';
    pickFor = null;
    if (!file || !name) return;
    // The picture goes through the image editor (crop, background) before it is kept for Save
    editImage(file, { square: true }, (edited) => {
      const key = name.toLowerCase();
      const old = pendingLogos.get(key);
      const url = URL.createObjectURL(edited);
      pendingLogos.set(key, { name, file: edited, url });
      showLogo(key, url);
      commit();
    });
  });
  document.body.appendChild(picker);

  // ---- Image editor: crop and background removal before an upload ----
  const IMG = {
    fa: { title: 'ویرایش عکس', square: 'کادر مربع', bg: 'حذف پس‌زمینه', tol: 'حساسیت', apply: 'تأیید', original: 'بدون ویرایش', cancel: 'انصراف', reset: 'کادر کامل', hint: 'کادر را بکشید یا از گوشه‌ها بزرگ و کوچک کنید.' },
    en: { title: 'Edit picture', square: 'Square frame', bg: 'Remove background', tol: 'Sensitivity', apply: 'Apply', original: 'Use as is', cancel: 'Cancel', reset: 'Whole picture', hint: 'Drag the frame, or resize it from its corners.' },
  };
  const it = (key) => IMG[fa() ? 'fa' : 'en'][key];
  // Background: the colour of the picture's edges, flood-filled inward within the sensitivity, with a soft edge
  const removeBackground = (src, tol) => {
    const w = src.width, h = src.height;
    const ctx = src.getContext('2d');
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const corners = [0, w - 1, (h - 1) * w, h * w - 1];
    const ref = [0, 0, 0];
    corners.forEach((i) => { ref[0] += d[i * 4] / 4; ref[1] += d[i * 4 + 1] / 4; ref[2] += d[i * 4 + 2] / 4; });
    const dist = (i) => Math.hypot(d[i * 4] - ref[0], d[i * 4 + 1] - ref[1], d[i * 4 + 2] - ref[2]);
    const gone = new Uint8Array(w * h);
    const stack = [];
    const seed = (i) => { if (!gone[i] && (d[i * 4 + 3] < 10 || dist(i) <= tol)) { gone[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop();
      const x = i % w, y = (i - x) / w;
      if (x > 0) seed(i - 1);
      if (x < w - 1) seed(i + 1);
      if (y > 0) seed(i - w);
      if (y < h - 1) seed(i + w);
    }
    const soft = 28;
    for (let i = 0; i < w * h; i++) {
      if (gone[i]) { d[i * 4 + 3] = 0; continue; }
      const x = i % w, y = (i - x) / w;
      const edge = (x > 0 && gone[i - 1]) || (x < w - 1 && gone[i + 1]) || (y > 0 && gone[i - w]) || (y < h - 1 && gone[i + w]);
      if (edge) {
        const k = Math.min(1, Math.max(0, (dist(i) - tol) / soft));
        d[i * 4 + 3] = Math.round(d[i * 4 + 3] * (0.35 + 0.65 * k));
      }
    }
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').putImageData(img, 0, 0);
    return out;
  };
  const editImage = (file, opts, done) => {
    const url = URL.createObjectURL(file);
    const pic = new Image();
    pic.onerror = () => { URL.revokeObjectURL(url); done(file); };
    pic.onload = () => {
      URL.revokeObjectURL(url);
      // Work on a copy no larger than 1600px on its long side
      const scale = Math.min(1, 1600 / Math.max(pic.naturalWidth, pic.naturalHeight));
      const src = document.createElement('canvas');
      src.width = Math.max(1, Math.round(pic.naturalWidth * scale));
      src.height = Math.max(1, Math.round(pic.naturalHeight * scale));
      src.getContext('2d').drawImage(pic, 0, 0, src.width, src.height);
      let shown = src;
      const W = src.width, H = src.height;
      let square = !!opts.square;
      const full = () => {
        if (!square) return { x: 0, y: 0, w: W, h: H };
        const side = Math.min(W, H);
        return { x: (W - side) / 2, y: (H - side) / 2, w: side, h: side };
      };
      let crop = full();
      const box = document.createElement('div');
      box.className = 've-modal ve-imged';
      box.dir = fa() ? 'rtl' : 'ltr';
      box.innerHTML = '<div class="ve-form"><h3></h3><p class="ve-imged-hint"></p><div class="ve-stage"><canvas></canvas><div class="ve-crop"><i data-c="nw"></i><i data-c="ne"></i><i data-c="sw"></i><i data-c="se"></i></div></div>'
        + '<div class="ve-imged-opts"><label class="ve-check"><input type="checkbox" class="ve-sq"> <span class="l-sq"></span></label><button type="button" class="ve-btn ve-reset"></button>'
        + '<label class="ve-check"><input type="checkbox" class="ve-bg"> <span class="l-bg"></span></label><label class="ve-tol" hidden><span class="l-tol"></span> <input type="range" min="5" max="140" value="40"></label></div>'
        + '<div class="ve-form-btns"><button type="button" class="ve-btn ve-save ve-apply"></button><button type="button" class="ve-btn ve-orig"></button><button type="button" class="ve-btn ve-cancel"></button></div></div>';
      box.querySelector('h3').textContent = it('title');
      box.querySelector('.ve-imged-hint').textContent = it('hint');
      box.querySelector('.l-sq').textContent = it('square');
      box.querySelector('.l-bg').textContent = it('bg');
      box.querySelector('.l-tol').textContent = it('tol');
      box.querySelector('.ve-reset').textContent = it('reset');
      box.querySelector('.ve-apply').textContent = it('apply');
      box.querySelector('.ve-orig').textContent = it('original');
      box.querySelector('.ve-cancel').textContent = it('cancel');
      const sq = box.querySelector('.ve-sq');
      sq.checked = square;
      const canvas = box.querySelector('canvas');
      const frame = box.querySelector('.ve-crop');
      const stage = box.querySelector('.ve-stage');
      document.body.appendChild(box);
      const maxW = Math.min(520, window.innerWidth - 72);
      const maxH = Math.max(200, Math.min(window.innerHeight * 0.5, 460));
      const k = Math.min(maxW / W, maxH / H, 4);
      canvas.width = Math.round(W * k);
      canvas.height = Math.round(H * k);
      stage.style.width = canvas.width + 'px';
      stage.style.height = canvas.height + 'px';
      const draw = () => {
        const c = canvas.getContext('2d');
        c.clearRect(0, 0, canvas.width, canvas.height);
        c.drawImage(shown, 0, 0, canvas.width, canvas.height);
        frame.style.left = crop.x * k + 'px';
        frame.style.top = crop.y * k + 'px';
        frame.style.width = crop.w * k + 'px';
        frame.style.height = crop.h * k + 'px';
      };
      draw();
      // Frame: move from inside, resize from a corner; the square frame keeps its shape
      let act = null;
      frame.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        frame.setPointerCapture(ev.pointerId);
        act = { corner: ev.target.dataset.c || '', x: ev.clientX, y: ev.clientY, start: { ...crop } };
      });
      frame.addEventListener('pointermove', (ev) => {
        if (!act) return;
        const dx = (ev.clientX - act.x) / k, dy = (ev.clientY - act.y) / k;
        const s = act.start;
        const min = 16;
        if (!act.corner) {
          crop.x = Math.min(W - s.w, Math.max(0, s.x + dx));
          crop.y = Math.min(H - s.h, Math.max(0, s.y + dy));
        } else {
          let x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
          if (act.corner.includes('w')) x1 = Math.min(x2 - min, Math.max(0, s.x + dx));
          if (act.corner.includes('e')) x2 = Math.max(x1 + min, Math.min(W, x2 + dx));
          if (act.corner.includes('n')) y1 = Math.min(y2 - min, Math.max(0, s.y + dy));
          if (act.corner.includes('s')) y2 = Math.max(y1 + min, Math.min(H, y2 + dy));
          if (square) {
            const side = Math.min(x2 - x1, y2 - y1);
            if (act.corner.includes('w')) x1 = x2 - side; else x2 = x1 + side;
            if (act.corner.includes('n')) y1 = y2 - side; else y2 = y1 + side;
          }
          crop = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        }
        draw();
      });
      const stop = () => { act = null; };
      frame.addEventListener('pointerup', stop);
      frame.addEventListener('pointercancel', stop);
      sq.addEventListener('change', () => { square = sq.checked; crop = full(); draw(); });
      box.querySelector('.ve-reset').addEventListener('click', () => { crop = full(); draw(); });
      const bg = box.querySelector('.ve-bg');
      const tolBox = box.querySelector('.ve-tol');
      const tol = tolBox.querySelector('input');
      let timer = 0;
      const rebuild = () => { shown = bg.checked ? removeBackground(src, Number(tol.value)) : src; draw(); };
      bg.addEventListener('change', () => { tolBox.hidden = !bg.checked; rebuild(); });
      tol.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(rebuild, 120); });
      const close = () => box.remove();
      box.querySelector('.ve-cancel').addEventListener('click', close);
      box.querySelector('.ve-orig').addEventListener('click', () => { close(); done(file); });
      box.querySelector('.ve-apply').addEventListener('click', () => {
        // Output: the framed part, at most 1024px on its long side, as PNG (keeps the transparency)
        const f = Math.min(1, 1024 / Math.max(crop.w, crop.h));
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(crop.w * f));
        out.height = Math.max(1, Math.round(crop.h * f));
        out.getContext('2d').drawImage(shown, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);
        out.toBlob((blob) => {
          close();
          if (!blob) { done(file); return; }
          const base = (file.name || 'image').replace(/\.[^.]+$/, '');
          done(new File([blob], base + '.png', { type: 'image/png' }));
        }, 'image/png');
      });
    };
    pic.src = url;
  };

  // ---- Texts edited in place: a click turns the text into an editable field; Save writes every changed text ----
  const pendingTexts = new Map(); // "table:id:field" -> new text
  let editing = null;
  const textOf = (el) => el.innerText.replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const startText = (el, ev) => {
    if (editing) editing.blur();
    if (el.dataset.veOrig === undefined) { el.dataset.veOrig = textOf(el); el.dataset.veTid = String(++tid); }
    el.dataset.veHtml = el.dataset.veHtml || el.innerHTML;
    try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    editing = el;
    placeTextBar();
    el.focus();
    // Put the caret where the click was
    const pos = ev && document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null;
    const sel = window.getSelection();
    if (pos && el.contains(pos.startContainer)) { sel.removeAllRanges(); sel.addRange(pos); }
  };
  const noteText = (el) => {
    const key = el.dataset.veText;
    const now = textOf(el);
    if (now === el.dataset.veOrig) pendingTexts.delete(key); else pendingTexts.set(key, now);
    el.classList.toggle('ve-text-changed', pendingTexts.has(key));
    message = '';
    refresh();
  };
  const endText = (el) => {
    el.removeAttribute('contenteditable');
    if (editing === el) editing = null;
    noteText(el);
    placeTextBar();
    commit();
  };

  // ---- Alignment and size of the text being edited: a small bar above it (left / centre / right, A− A+, reset) ----
  const pendingStyles = new Map(); // "table:id:field" -> {a: 'left'|'center'|'right'|'', s: size multiplier}
  const styleOf = (el) => pendingStyles.get(el.dataset.veText) || { a: el.dataset.veBaseAlign || '', s: parseFloat(el.dataset.veBaseSize) || 1 };
  const applyTextStyle = (el) => {
    const st = styleOf(el);
    el.style.textAlign = st.a;
    el.style.display = st.a ? 'block' : '';
    el.style.fontSize = st.s !== 1 ? st.s + 'em' : '';
  };
  const textBar = document.createElement('div');
  textBar.className = 've-tb';
  textBar.hidden = true;
  const icon = (d) => ({
    left: '<path d="M4 6h16M4 12h10M4 18h16"/>', center: '<path d="M4 6h16M7 12h10M4 18h16"/>', right: '<path d="M4 6h16M10 12h10M4 18h16"/>',
  })[d];
  const barTip = { left: 'alignL', center: 'alignC', right: 'alignR', bigger: 'bigger', smaller: 'smaller', reset: 'reset' };
  const barButtons = [['left', 'a'], ['center', 'a'], ['right', 'a'], ['smaller', 'A-'], ['bigger', 'A+'], ['reset', '↺']];
  textBar.innerHTML = barButtons.map(([d, label]) => (['left', 'center', 'right'].includes(d)
    ? '<button type="button" data-do="' + d + '" aria-label="' + d + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + icon(d) + '</svg></button>'
    : '<button type="button" data-do="' + d + '" aria-label="' + d + '">' + label + '</button>')).join('');
  document.body.appendChild(textBar);
  const placeTextBar = () => {
    if (!editing) { textBar.hidden = true; return; }
    const r = editing.getBoundingClientRect();
    const half = Math.min(Math.max(r.width / 2, 110), window.innerWidth / 2 - 8);
    textBar.hidden = false;
    textBar.style.top = Math.max(8, r.top + window.scrollY - 46) + 'px';
    textBar.style.left = Math.min(Math.max(r.left + r.width / 2, half + 8), window.innerWidth - half - 8) + 'px';
  };
  // Pressing a bar button must not blur the text (that would end the edit)
  textBar.addEventListener('mousedown', (ev) => ev.preventDefault());
  textBar.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-do]');
    if (!btn || !editing) return;
    const el = editing;
    const cur = styleOf(el);
    const d = btn.dataset.do;
    let next = { a: cur.a, s: cur.s };
    if (['left', 'center', 'right'].includes(d)) next.a = cur.a === d ? '' : d;
    else if (d === 'bigger') next.s = Math.min(1.6, Math.round((cur.s + 0.1) * 100) / 100);
    else if (d === 'smaller') next.s = Math.max(0.7, Math.round((cur.s - 0.1) * 100) / 100);
    else if (d === 'reset') next = { a: '', s: 1 };
    pendingStyles.set(el.dataset.veText, next);
    applyTextStyle(el);
    el.focus();
    message = '';
    commit();
    placeTextBar();
  });
  window.addEventListener('scroll', placeTextBar, { passive: true });
  window.addEventListener('resize', placeTextBar);
  document.addEventListener('input', (ev) => { if (ev.target === editing) noteText(editing); });
  document.addEventListener('focusout', (ev) => { if (ev.target === editing) endText(ev.target); });
  document.addEventListener('keydown', (ev) => {
    if (!editing || ev.target !== editing) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      editing.innerHTML = editing.dataset.veHtml;
      editing.blur();
    } else if (ev.key === 'Enter' && !editing.hasAttribute('data-ve-multi')) {
      ev.preventDefault();
      editing.blur();
    }
  });
  // Paste as plain text, without the formatting of the page it came from
  document.addEventListener('paste', (ev) => {
    if (!editing || !editing.contains(ev.target)) return;
    ev.preventDefault();
    let text = (ev.clipboardData || window.clipboardData).getData('text/plain');
    if (!editing.hasAttribute('data-ve-multi')) text = text.replace(/\s*\n\s*/g, ' ');
    document.execCommand('insertText', false, text);
  });

  // ---- Undo / redo: every change records the editor's whole state; ↶ and ↷ (or Ctrl+Z / Ctrl+Shift+Z) step through it ----
  const undoStack = [];
  const redoStack = [];
  let current = null;
  let tid = 0;
  const snapshot = () => {
    const pane = activePane();
    const html = new Map();
    document.querySelectorAll('[data-ve-text][data-ve-orig]').forEach((el) => html.set(el.dataset.veTid, el.innerHTML));
    return {
      layout: layoutOf(pane), zoom: zoomMap(pane), hidden: flagMap(pane, 'data-ve-hidden'), deleted: flagMap(pane, 'data-ve-deleted'),
      texts: new Map(pendingTexts), styles: new Map(pendingStyles), html, logos: new Map(pendingLogos),
    };
  };
  const restore = (snap) => {
    applyLayout(snap.layout, null);
    panes().forEach((pane) => pane.querySelectorAll(ITEM).forEach((item) => {
      const zk = zoomKey(item);
      if (zk) item.style.setProperty('--icon-z', String(snap.zoom[zk] || 1));
      const key = itemKey(item);
      item.toggleAttribute('data-ve-hidden', !!snap.hidden[key]);
      item.toggleAttribute('data-ve-deleted', !!snap.deleted[key]);
    }));
    showZoom();
    pendingTexts.clear();
    snap.texts.forEach((v, k) => pendingTexts.set(k, v));
    pendingStyles.clear();
    snap.styles.forEach((v, k) => pendingStyles.set(k, v));
    document.querySelectorAll('[data-ve-text]').forEach(applyTextStyle);
    document.querySelectorAll('[data-ve-text][data-ve-orig]').forEach((el) => {
      el.innerHTML = snap.html.has(el.dataset.veTid) ? snap.html.get(el.dataset.veTid) : el.dataset.veHtml;
      el.classList.toggle('ve-text-changed', pendingTexts.has(el.dataset.veText));
    });
    pendingLogos.clear();
    snap.logos.forEach((v, k) => pendingLogos.set(k, v));
    document.querySelectorAll('[data-ve-skill] .skill-icon[data-ve-icon-html]').forEach((icon) => {
      const name = icon.closest('[data-ve-skill]').dataset.veSkill.toLowerCase();
      const entry = pendingLogos.get(name);
      showLogo(name, entry ? entry.url : '');
    });
    message = '';
    relabel();
    refresh();
  };
  // Call after every change: the state before it goes on the undo stack
  const commit = () => {
    const next = snapshot();
    if (current && JSON.stringify([current.layout, current.zoom, current.hidden, current.deleted, [...current.texts], [...current.styles], [...current.logos.keys()]])
      === JSON.stringify([next.layout, next.zoom, next.hidden, next.deleted, [...next.texts], [...next.styles], [...next.logos.keys()]])) { refresh(); return; }
    if (current) undoStack.push(current);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    current = next;
    message = '';
    relabel();
    refresh();
  };
  const step = (from, to) => {
    if (editing) editing.blur();
    if (!from.length || saving) return;
    to.push(current);
    current = from.pop();
    restore(current);
  };
  const undo = () => step(undoStack, redoStack);
  const redo = () => step(redoStack, undoStack);
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || editing || ev.target.closest('input, textarea, select, .ve-modal')) return;
    const k = ev.key.toLowerCase();
    if (k === 'z' && !ev.shiftKey) { ev.preventDefault(); undo(); } else if ((k === 'z' && ev.shiftKey) || k === 'y') { ev.preventDefault(); redo(); }
  });

  // Hide / show and delete on each card (both only take effect on Save, and both can be undone)
  const toggleHidden = (item) => {
    const key = itemKey(item);
    const hide = !item.hasAttribute('data-ve-hidden');
    itemsByKey(key).forEach((el) => el.toggleAttribute('data-ve-hidden', hide));
    commit();
  };
  const deleteItem = (item) => {
    const key = itemKey(item);
    // Skills inside a deleted group become cards of their own, right after it
    const panel = item.querySelector(':scope > .skill-panel');
    if (panel) {
      Array.from(panel.querySelectorAll(':scope > [data-ve-skill]')).reverse().forEach((child) => { asTop(child); item.after(child); });
      mirror(item.closest('.pane'));
    }
    itemsByKey(key).forEach((el) => { el.setAttribute('data-ve-deleted', ''); el.classList.remove('ve-sel'); });
    commit();
  };

  // ---- Save bar ----
  const bar = document.createElement('div');
  bar.className = 've-bar';
  bar.setAttribute('role', 'region');
  bar.innerHTML = '<div class="ve-bar-text"><strong class="ve-title"></strong><span class="ve-status" aria-live="polite"></span><span class="ve-hint"></span></div>'
    + '<div class="ve-bar-btns"><button type="button" class="ve-btn ve-icon ve-back" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg><span class="ve-lbl"></span></button><button type="button" class="ve-btn ve-icon ve-fwd" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg><span class="ve-lbl"></span></button><button type="button" class="ve-btn ve-save"></button><button type="button" class="ve-btn ve-undo"></button><button type="button" class="ve-btn ve-exit"></button></div>';
  document.body.appendChild(bar);
  const statusEl = bar.querySelector('.ve-status');
  const saveBtn = bar.querySelector('.ve-save');
  const backBtn = bar.querySelector('.ve-back');
  const fwdBtn = bar.querySelector('.ve-fwd');
  let saving = false;
  let message = '';
  let baseline = JSON.stringify(layoutOf(activePane()));
  const dirty = () => JSON.stringify(layoutOf(activePane())) !== baseline || pendingLogos.size > 0 || pendingTexts.size > 0 || pendingStyles.size > 0;
  function relabel() {
    bar.dir = fa() ? 'rtl' : 'ltr';
    bar.querySelector('.ve-title').textContent = tr('title');
    bar.querySelector('.ve-hint').textContent = tr('hint');
    saveBtn.textContent = saving ? tr('saving') : tr('save');
    bar.querySelector('.ve-undo').textContent = tr('undo');
    bar.querySelector('.ve-exit').textContent = tr('exit');
    const tip = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };
    tip(saveBtn, tr('saveTip'));
    tip(bar.querySelector('.ve-undo'), tr('undoTip'));
    tip(bar.querySelector('.ve-exit'), tr('exitTip'));
    textBar.querySelectorAll('[data-do]').forEach((b) => tip(b, tr(barTip[b.dataset.do])));
    bar.querySelector('.ve-back .ve-lbl').textContent = tr('backLabel');
    bar.querySelector('.ve-fwd .ve-lbl').textContent = tr('fwdLabel');
    document.querySelectorAll('.ve-handle').forEach((h) => { h.setAttribute('aria-label', tr('handle')); h.title = tr('handle'); });
    document.querySelectorAll('.ve-logo').forEach((h) => { h.setAttribute('aria-label', tr('logo')); h.title = tr('logo'); });
    document.querySelectorAll('.ve-full').forEach((h) => { h.setAttribute('aria-label', tr('full')); h.title = tr('full'); });
    document.querySelectorAll('.ve-hide').forEach((h) => { const label = h.parentElement.hasAttribute('data-ve-hidden') ? tr('show') : tr('hide'); h.setAttribute('aria-label', label); h.title = label; });
    document.querySelectorAll('.ve-del').forEach((h) => { h.setAttribute('aria-label', tr('del')); h.title = tr('del'); });
    backBtn.title = tr('back'); backBtn.setAttribute('aria-label', tr('back'));
    fwdBtn.title = tr('fwd'); fwdBtn.setAttribute('aria-label', tr('fwd'));
    document.querySelectorAll('.ve-zm').forEach((h) => { h.setAttribute('aria-label', tr('zoomOut')); h.title = tr('zoomOut'); });
    document.querySelectorAll('.ve-zp').forEach((h) => { h.setAttribute('aria-label', tr('zoomIn')); h.title = tr('zoomIn'); });
  }
  function refresh() {
    const d = dirty();
    saveBtn.disabled = saving || !d;
    backBtn.disabled = saving || !undoStack.length;
    fwdBtn.disabled = saving || !redoStack.length;
    bar.classList.toggle('is-dirty', d);
    statusEl.textContent = message || (d ? tr('unsaved') : tr('none'));
  }
  new MutationObserver(() => { relabel(); refresh(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });

  saveBtn.addEventListener('click', () => {
    if (saving || !dirty()) return;
    const goners = Object.keys(flagMap(activePane(), 'data-ve-deleted')).length;
    if (goners && !window.confirm(tr('confirmDel').replace('{n}', goners))) return;
    saving = true;
    message = '';
    relabel();
    refresh();
    const body = new FormData();
    body.append('csrf', csrfMeta.content);
    if (editing) editing.blur();
    const layout = layoutOf(activePane());
    if (pendingTexts.size) layout.texts = Array.from(pendingTexts, ([key, v]) => { const [t, id, f] = key.split(':'); return { t, id: Number(id), f, v }; });
    if (pendingStyles.size) layout.text_styles = Object.fromEntries(pendingStyles);
    body.append('layout', JSON.stringify(layout));
    let n = 0;
    pendingLogos.forEach((entry) => { body.append('logo_' + n, entry.file, entry.file.name); body.append('logo_name_' + n, entry.name); n += 1; });
    fetch('admin/visual.php', { method: 'POST', body, credentials: 'same-origin' })
      .then((res) => res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status })))
      .then((data) => {
        saving = false;
        if (!data.ok) { message = tr('failed') + (data.error || ''); relabel(); refresh(); return; }
        baseline = JSON.stringify(layoutOf(activePane()));
        pendingLogos.clear();
        pendingTexts.clear();
        pendingStyles.clear();
        message = tr('saved');
        relabel();
        refresh();
        // Reload so every detail (timeline dots, logos from the server) is exactly what visitors get
        setTimeout(() => { leaving = true; location.reload(); }, 900);
      })
      .catch(() => { saving = false; message = tr('offline'); relabel(); refresh(); });
  });
  let leaving = false;
  backBtn.addEventListener('click', undo);
  fwdBtn.addEventListener('click', redo);
  bar.querySelector('.ve-undo').addEventListener('click', () => { leaving = true; location.reload(); });
  bar.querySelector('.ve-exit').addEventListener('click', () => {
    if (dirty() && !window.confirm(tr('leave'))) return;
    leaving = true;
    location.href = location.pathname;
  });
  window.addEventListener('beforeunload', (ev) => { if (!leaving && dirty()) { ev.preventDefault(); ev.returnValue = ''; } });

  // ---- Dragging ----
  const accepts = (list, item) => {
    if (!list || item.contains(list)) return false;
    if (item.dataset.veSkill) {
      if (list.dataset.veList === 'skills') return true;
      // Only a single skill goes inside a group; a group never goes inside another one
      return list.dataset.veGroup !== undefined && !item.classList.contains('skill-parent');
    }
    return !!list.dataset.veList && list === item.parentElement;
  };
  let drag = null;
  let swallowClick = false;
  let scrollRaf = 0;

  const startDrag = (ev) => {
    const { item } = drag;
    const r = item.getBoundingClientRect();
    const ghost = item.cloneNode(true);
    ghost.classList.add('ve-ghost');
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.style.width = r.width + 'px';
    ghost.style.height = r.height + 'px';
    const holder = document.createElement('div');
    holder.className = 've-ghost-holder';
    holder.dir = item.closest('.pane').dir;
    holder.appendChild(ghost);
    document.body.appendChild(holder);
    drag.ghost = ghost;
    drag.holder = holder;
    drag.dx = ev.clientX - r.left;
    drag.dy = ev.clientY - r.top;
    drag.started = true;
    drag.before = JSON.stringify(layoutOf(activePane()));
    item.classList.add('ve-placeholder');
    html.classList.add('ve-dragging');
    placeGhost(ev.clientX, ev.clientY);
    autoScroll();
  };
  const placeGhost = (x, y) => {
    drag.ghost.style.left = (x - drag.dx) + 'px';
    drag.ghost.style.top = (y - drag.dy) + 'px';
  };
  const autoScroll = () => {
    cancelAnimationFrame(scrollRaf);
    const step = () => {
      if (!drag || !drag.started) return;
      const edge = 70;
      const y = drag.y;
      let dy = 0;
      if (y < edge) dy = -Math.ceil((edge - y) / 4);
      else if (y > window.innerHeight - edge) dy = Math.ceil((y - (window.innerHeight - edge)) / 4);
      if (dy) { window.scrollBy(0, dy); hitTest(drag.x, drag.y); }
      scrollRaf = requestAnimationFrame(step);
    };
    scrollRaf = requestAnimationFrame(step);
  };
  const openGroup = (parent) => {
    if (parent && !parent.classList.contains('is-open')) parent.querySelector(':scope > .skill-head')?.click();
  };
  const hitTest = (x, y) => {
    const { item } = drag;
    const el = document.elementFromPoint(x, y);
    if (!el || el.closest('.ve-bar')) return;
    let list = el.closest(LIST);
    let over = el.closest(ITEM);
    if (over && over.parentElement !== list) over = null;
    // A group card can't go into a panel: aim at the group that owns the panel instead
    if (list && !accepts(list, item) && list.dataset.veGroup !== undefined && item.dataset.veSkill) {
      over = list.closest('[data-ve-skill]');
      list = over ? over.parentElement : null;
    }
    // A single skill over the middle of a group card goes into that group on drop; staying there a moment also opens the group.
    // Over the card's edges it just moves past the group, like any other card.
    const leaf = item.dataset.veSkill && !item.classList.contains('skill-parent');
    const group = leaf ? el.closest('.skill-parent') : null;
    let into = null;
    if (group && group !== item && !el.closest('.skill-panel') && group.parentElement && group.parentElement.dataset.veList === 'skills') {
      const r = (group.querySelector(':scope > .skill-head') || group).getBoundingClientRect();
      const rel = (x - r.left) / Math.max(1, r.width);
      if (rel > 0.22 && rel < 0.78 && y >= r.top && y <= r.bottom) into = group;
    }
    if (into !== drag.into) {
      if (drag.into) drag.into.classList.remove('ve-drop-into');
      clearTimeout(drag.hoverTimer);
      drag.into = into;
      if (into) {
        into.classList.add('ve-drop-into');
        if (!into.classList.contains('is-open')) drag.hoverTimer = setTimeout(() => openGroup(into), 650);
      }
    }
    if (into) return;
    if (!list || !accepts(list, item)) return;
    if (over === item || (over && item.contains(over))) { drag.last = null; return; }
    if (over) {
      if (over === drag.last) return;
      let before = true;
      if (item.parentElement === list) {
        const kids = Array.from(list.children);
        before = kids.indexOf(item) > kids.indexOf(over);
        // Move only once the pointer is past the target's middle, coming from the item's side, so two cards of different sizes don't keep trading places.
        // Over a group card, a single skill has to reach the group's far edge: the middle means "put it inside".
        const r = (over.querySelector(':scope > .skill-head') || over).getBoundingClientRect();
        const ir = item.getBoundingClientRect();
        const sameRow = Math.abs((r.top + r.height / 2) - (ir.top + ir.height / 2)) < Math.min(r.height, ir.height) / 2;
        let rel = sameRow ? (x - r.left) / Math.max(1, r.width) : (y - r.top) / Math.max(1, r.height);
        if (sameRow && list.closest('[dir="rtl"]')) rel = 1 - rel;
        const edge = leaf && over.classList.contains('skill-parent') ? 0.22 : 0.5;
        if (before ? rel > 1 - edge : rel < edge) return;
      } else {
        const r = over.getBoundingClientRect();
        before = y < r.top + r.height / 2;
      }
      fitTo(item, list);
      if (before) over.before(item); else over.after(item);
      drag.last = over;
    } else if (item.parentElement !== list && list.dataset.veGroup !== undefined) {
      fitTo(item, list);
      list.appendChild(item);
      drag.last = null;
    }
  };
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    cancelAnimationFrame(scrollRaf);
    clearTimeout(d.hoverTimer);
    if (!d.started) return;
    if (d.into) {
      d.into.classList.remove('ve-drop-into');
      const panel = d.into.querySelector(':scope > .skill-panel');
      if (panel) { fitTo(d.item, panel); panel.appendChild(d.item); }
    }
    d.holder.remove();
    d.item.classList.remove('ve-placeholder');
    html.classList.remove('ve-dragging');
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
    const pane = d.item.closest('.pane');
    renumber(pane);
    if (JSON.stringify(layoutOf(pane)) !== d.before) { message = ''; mirror(pane); commit(); }
    refresh();
  };

  document.addEventListener('pointerdown', (ev) => {
    if (drag || saving) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.target.closest('.ve-logo, .ve-full, .ve-hide, .ve-del, .ve-zoom, .ve-bar, input, select, textarea, [contenteditable]')) return;
    const handle = ev.target.closest('.ve-handle');
    // Touch and pen drag only from the handle, so a finger on a card still scrolls the page
    if (!handle && ev.pointerType !== 'mouse') return;
    const item = (handle || ev.target).closest(ITEM);
    const pane = item && item.closest('.pane');
    if (!item || !pane || pane.hidden || !item.closest(LIST)) return;
    drag = { item, into: null, id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, started: false, last: null };
    if (handle) { ev.preventDefault(); startDrag(ev); }
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    if (!drag.started) {
      if (Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 6) return;
      startDrag(ev);
    }
    ev.preventDefault();
    placeGhost(ev.clientX, ev.clientY);
    hitTest(ev.clientX, ev.clientY);
  }, { passive: false });
  document.addEventListener('pointerup', (ev) => { if (drag && ev.pointerId === drag.id) endDrag(); });
  document.addEventListener('pointercancel', (ev) => { if (drag && ev.pointerId === drag.id) endDrag(); });
  // While dragging on a touch screen the page must not scroll under the finger
  document.addEventListener('touchmove', (ev) => { if (drag && drag.started) ev.preventDefault(); }, { passive: false });
  document.addEventListener('dragstart', (ev) => { if (ev.target.closest && ev.target.closest(ITEM)) ev.preventDefault(); });

  document.addEventListener('click', (ev) => {
    if (swallowClick) { ev.preventDefault(); ev.stopPropagation(); swallowClick = false; return; }
    const flagBtn = ev.target.closest('.ve-hide, .ve-del');
    if (flagBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const item = flagBtn.closest(ITEM);
      if (flagBtn.classList.contains('ve-hide')) toggleHidden(item); else deleteItem(item);
      return;
    }
    const zoomBtn = ev.target.closest('.ve-zm, .ve-zp');
    if (zoomBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const item = zoomBtn.closest(ITEM);
      setZoom(zoomKey(item), zoomOf(item) + (zoomBtn.classList.contains('ve-zp') ? 0.1 : -0.1));
      commit();
      return;
    }
    if (ev.target.closest('.ve-zoom')) { ev.preventDefault(); ev.stopPropagation(); return; }
    const pic = ev.target.closest('.ve-logo');
    if (pic) {
      ev.preventDefault();
      ev.stopPropagation();
      pickFor = pic.closest('[data-ve-skill]').dataset.veSkill;
      picker.click();
      return;
    }
    const handle = ev.target.closest('.ve-handle');
    if (handle) { ev.preventDefault(); ev.stopPropagation(); return; }
    if (ev.target.closest('.ve-full')) return;
    const textEl = ev.target.closest('[data-ve-text]');
    if (textEl && !textEl.closest('.pane').hidden) {
      ev.preventDefault();
      if (textEl !== editing) startText(textEl, ev);
    }
    // A tap or click on a card selects it, which shows its zoom and logo controls (one card at a time)
    const picked = ev.target.closest(ITEM);
    if (picked && picked.closest(LIST) && !picked.closest('.pane').hidden) {
      document.querySelectorAll('.ve-sel').forEach((el) => { if (el !== picked) el.classList.remove('ve-sel'); });
      picked.classList.add('ve-sel');
    } else if (!ev.target.closest('.ve-bar, .ve-tb')) {
      document.querySelectorAll('.ve-sel').forEach((el) => el.classList.remove('ve-sel'));
    }
    // Links inside the cards don't navigate away from the editor
    const link = ev.target.closest('a[href]');
    if (link && link.closest(ITEM)) ev.preventDefault();
  }, true);

  // Keyboard: arrow keys on a focused handle move its card one place
  document.addEventListener('keydown', (ev) => {
    const handle = ev.target.closest && ev.target.closest('.ve-handle');
    if (!handle) return;
    const keys = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
    let step = keys[ev.key];
    if (!step) return;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') step *= handle.closest('[dir="rtl"]') ? -1 : 1;
    ev.preventDefault();
    const item = handle.closest(ITEM);
    const sibling = step < 0 ? item.previousElementSibling : item.nextElementSibling;
    if (!sibling || !sibling.matches(ITEM)) return;
    if (step < 0) sibling.before(item); else sibling.after(item);
    handle.focus();
    const pane = item.closest('.pane');
    renumber(pane);
    message = '';
    mirror(pane);
    commit();
  });

  // ---- "+ Add" under every list: a small form that creates the item right away, then the page reloads with it ----
  const FIELDS = {
    skills: [['name', 'name'], ['parent', 'parent'], ['image', 'logo']],
    education: [['title', 'titleEn'], ['title_fa', 'titleFa'], ['org', 'orgEn'], ['org_fa', 'orgFa'], ['period', 'periodEn'], ['period_fa', 'periodFa'], ['city', 'cityEn'], ['city_fa', 'cityFa'], ['website', 'website'], ['image', 'logo']],
    projects: [['title', 'titleEn'], ['title_fa', 'titleFa'], ['summary', 'summaryEn', 'long'], ['summary_fa', 'summaryFa', 'long'], ['tags', 'tags'], ['url', 'website'], ['github_url', 'github'], ['image', 'icon']],
    papers: [['title', 'titleEn'], ['title_fa', 'titleFa'], ['pdf', 'pdf'], ['image', 'cover']],
    slides: [['title', 'titleEn'], ['title_fa', 'titleFa'], ['event', 'event'], ['pptx', 'pptx'], ['pdf', 'pdf'], ['image', 'cover']],
  };
  FIELDS.experience = FIELDS.education;
  const ADD = {
    fa: {
      add: '+ افزودن', skills: 'مهارت جدید', education: 'تحصیلات جدید', experience: 'سابقه‌ی کاری جدید', projects: 'پروژه‌ی جدید', papers: 'پژوهش جدید', slides: 'اسلاید جدید',
      name: 'اسم مهارت', parent: 'داخل گروه', noParent: 'بدون گروه (کارت جدا)', logo: 'لوگو (اختیاری)', icon: 'آیکون (اختیاری)', cover: 'عکس جلد (اختیاری)',
      titleEn: 'عنوان (انگلیسی)', titleFa: 'عنوان (فارسی)', orgEn: 'مؤسسه یا شرکت (انگلیسی)', orgFa: 'مؤسسه یا شرکت (فارسی)', periodEn: 'بازه‌ی زمانی (انگلیسی)', periodFa: 'بازه‌ی زمانی (فارسی)',
      cityEn: 'شهر (انگلیسی)', cityFa: 'شهر (فارسی)', website: 'وب‌سایت', summaryEn: 'توضیح (انگلیسی)', summaryFa: 'توضیح (فارسی)', tags: 'تگ‌ها (با کاما جدا کنید)', github: 'لینک گیت‌هاب',
      pdf: 'فایل PDF', pptx: 'فایل PPTX', event: 'رویداد یا درس', create: 'افزودن', cancel: 'انصراف', adding: 'در حال افزودن…', saveFirst: 'اول تغییرات فعلی را ذخیره کنید، بعد مورد جدید اضافه کنید.',
    },
    en: {
      add: '+ Add', skills: 'New skill', education: 'New education', experience: 'New experience', projects: 'New project', papers: 'New research', slides: 'New slides',
      name: 'Skill name', parent: 'Inside group', noParent: 'No group (own card)', logo: 'Logo (optional)', icon: 'Icon (optional)', cover: 'Cover image (optional)',
      titleEn: 'Title (English)', titleFa: 'Title (Persian)', orgEn: 'Organisation (English)', orgFa: 'Organisation (Persian)', periodEn: 'Period (English)', periodFa: 'Period (Persian)',
      cityEn: 'City (English)', cityFa: 'City (Persian)', website: 'Website', summaryEn: 'Summary (English)', summaryFa: 'Summary (Persian)', tags: 'Tags (comma separated)', github: 'GitHub link',
      pdf: 'PDF file', pptx: 'PPTX file', event: 'Event or course', create: 'Add', cancel: 'Cancel', adding: 'Adding…', saveFirst: 'Save the current changes first, then add the new item.',
    },
  };
  const at = (key) => ADD[fa() ? 'fa' : 'en'][key];
  const ACCEPT = { image: '.png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg', pdf: '.pdf,application/pdf', pptx: '.pptx' };
  const addTiles = () => panes().forEach((pane) => pane.querySelectorAll('[data-ve-list]').forEach((list) => {
    if (list.nextElementSibling && list.nextElementSibling.classList.contains('ve-add')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 've-add';
    btn.dataset.veAdd = list.dataset.veList;
    list.after(btn);
  }));
  const labelAdds = () => document.querySelectorAll('.ve-add').forEach((b) => { b.textContent = at('add') + ' · ' + at(b.dataset.veAdd); });
  let modal = null;
  const closeModal = () => { if (modal) { modal.remove(); modal = null; } };
  const openAdd = (type) => {
    if (dirty()) { message = at('saveFirst'); refresh(); return; }
    closeModal();
    modal = document.createElement('div');
    modal.className = 've-modal';
    modal.dir = fa() ? 'rtl' : 'ltr';
    const form = document.createElement('form');
    form.className = 've-form';
    form.noValidate = true;
    form.innerHTML = '<h3></h3><div class="ve-fields"></div><p class="ve-err" hidden></p><div class="ve-form-btns"><button type="submit" class="ve-btn ve-save"></button><button type="button" class="ve-btn ve-cancel"></button></div>';
    form.querySelector('h3').textContent = at(type);
    const box = form.querySelector('.ve-fields');
    FIELDS[type].forEach(([name, label, kind]) => {
      const wrap = document.createElement('label');
      wrap.className = 've-field';
      const span = document.createElement('span');
      span.textContent = at(label);
      wrap.appendChild(span);
      let input;
      if (name === 'parent') {
        input = document.createElement('select');
        input.add(new Option(at('noParent'), ''));
        activePane().querySelectorAll('[data-ve-list="skills"] > .skill-parent').forEach((g) => input.add(new Option(g.dataset.veSkill, g.dataset.veSkill)));
      } else if (ACCEPT[name]) {
        input = document.createElement('input');
        input.type = 'file';
        input.accept = ACCEPT[name];
        if (name === 'image') {
          // Each picked picture opens the image editor; the edited PNG is what gets uploaded
          const thumb = document.createElement('img');
          thumb.className = 've-thumb';
          thumb.alt = '';
          thumb.hidden = true;
          input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            input.veEdited = null;
            thumb.hidden = true;
            if (!file) return;
            editImage(file, { square: type !== 'papers' && type !== 'slides' }, (edited) => {
              input.veEdited = edited;
              thumb.src = URL.createObjectURL(edited);
              thumb.hidden = false;
            });
          });
          wrap.appendChild(thumb);
        }
      } else if (kind === 'long') {
        input = document.createElement('textarea');
        input.rows = 3;
      } else {
        input = document.createElement('input');
        input.type = name === 'website' || name.endsWith('url') ? 'url' : 'text';
        if (name.endsWith('_fa')) input.dir = 'rtl'; else if (name !== 'name') input.dir = 'ltr';
      }
      input.name = name;
      wrap.appendChild(input);
      box.appendChild(wrap);
    });
    const submit = form.querySelector('.ve-save');
    submit.textContent = at('create');
    form.querySelector('.ve-cancel').textContent = at('cancel');
    form.querySelector('.ve-cancel').addEventListener('click', closeModal);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) closeModal(); });
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const body = new FormData(form);
      body.append('csrf', csrfMeta.content);
      body.append('action', 'add');
      body.append('type', type === 'skills' ? 'skill' : type);
      // A picture edited in the image editor replaces the chosen file
      form.querySelectorAll('input[type="file"]').forEach((input) => { if (input.veEdited) body.set(input.name, input.veEdited, 'image.png'); });
      submit.disabled = true;
      submit.textContent = at('adding');
      const err = form.querySelector('.ve-err');
      fetch('admin/visual.php', { method: 'POST', body, credentials: 'same-origin' })
        .then((res) => res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status })))
        .then((data) => {
          if (data.ok) { leaving = true; location.reload(); return; }
          err.hidden = false;
          err.textContent = data.error || tr('offline');
          submit.disabled = false;
          submit.textContent = at('create');
        })
        .catch(() => { err.hidden = false; err.textContent = tr('offline'); submit.disabled = false; submit.textContent = at('create'); });
    });
    modal.appendChild(form);
    document.body.appendChild(modal);
    const first = form.querySelector('input, select, textarea');
    if (first) first.focus();
  };
  document.addEventListener('click', (ev) => {
    const add = ev.target.closest('.ve-add');
    if (add) { ev.preventDefault(); openAdd(add.dataset.veAdd); }
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && modal) closeModal(); });
  addTiles();
  new MutationObserver(labelAdds).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  labelAdds();

  zoomInit = zoomMap(activePane());
  hiddenInit = flagMap(activePane(), 'data-ve-hidden');
  decorate();
  showZoom();
  baseline = JSON.stringify(layoutOf(activePane()));
  current = snapshot();
  refresh();
})();
