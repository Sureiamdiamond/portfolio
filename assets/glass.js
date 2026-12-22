// Glass UI preview: ambient light, scroll progress, sliding nav pill, pointer light on cards and staggered card entrances.
// Runs only on pages that have html.ui-glass (opened with ?ui=glass).
(function () {
  var root = document.documentElement;
  if (!root.classList.contains('ui-glass')) return;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches || root.dataset.motion === 'off';
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }
  ready(function () {
    var amb = document.createElement('div');
    amb.className = 'g-ambient';
    amb.setAttribute('aria-hidden', 'true');
    amb.innerHTML = '<i></i><i></i><i></i><i></i>';
    document.body.prepend(amb);
    var bar = document.createElement('div');
    bar.className = 'g-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);

    // Cards inside each section come in one after another
    document.querySelectorAll('.reveal').forEach(function (sec) {
      sec.querySelectorAll('.card, .media-card, .tl-item, .edu-item, .skill-grid > li, .contact-cards .cc').forEach(function (el, i) {
        el.classList.add('g-stagger');
        el.style.setProperty('--gi', Math.min(i, 10));
      });
    });

    // Scroll: progress line and a stronger top bar once the page moves; one rAF per frame
    var ticking = false;
    function onScroll() {
      ticking = false;
      var max = document.documentElement.scrollHeight - innerHeight;
      bar.style.setProperty('--g-p', max > 0 ? Math.min(1, scrollY / max).toFixed(4) : 0);
      document.querySelectorAll('.topbar').forEach(function (t) { t.classList.toggle('g-scrolled', scrollY > 8); });
    }
    addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    onScroll();

    // Nav: a glass pill slides under the link of the section on screen
    document.querySelectorAll('.nav-links').forEach(function (nav) {
      if (nav.closest('.pt-window')) return;
      var links = Array.prototype.filter.call(nav.querySelectorAll('a[href^="#"]'), function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
      if (!links.length) return;
      var pill = document.createElement('span');
      pill.className = 'g-navpill';
      nav.prepend(pill);
      var current = null;
      var at = null, settle = 0;
      function place(a) {
        if (!a || !a.offsetParent) { pill.classList.remove('on'); at = null; return; }
        if (a === at) return;
        var x = a.offsetLeft, w = a.offsetWidth;
        clearTimeout(settle);
        if (at && pill.classList.contains('on') && !reduce) {
          // Liquid travel: stretch over both links first, then let the drop settle on the new one
          var x0 = Math.min(x, at.offsetLeft), x1 = Math.max(x + w, at.offsetLeft + at.offsetWidth);
          pill.classList.add('g-stretch');
          pill.style.width = (x1 - x0) + 'px';
          pill.style.transform = 'translateX(' + x0 + 'px)';
          settle = setTimeout(function () {
            pill.classList.remove('g-stretch');
            pill.style.width = w + 'px';
            pill.style.transform = 'translateX(' + x + 'px)';
          }, 170);
        } else {
          pill.style.width = w + 'px';
          pill.style.transform = 'translateX(' + x + 'px)';
        }
        pill.classList.add('on');
        at = a;
      }
      function setActive(a) { links.forEach(function (l) { l.classList.toggle('g-active', l === a); }); current = a; place(a); }
      links.forEach(function (a) {
        a.addEventListener('mouseenter', function () { place(a); });
        a.addEventListener('focus', function () { place(a); });
      });
      nav.addEventListener('mouseleave', function () { place(current); });
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (e) {
            if (e.isIntersecting) setActive(links.find(function (l) { return l.getAttribute('href').slice(1) === e.target.id; }));
          });
        }, { rootMargin: '-45% 0px -50% 0px' });
        links.forEach(function (a) { io.observe(document.getElementById(a.getAttribute('href').slice(1))); });
      }
      addEventListener('resize', function () { at = null; place(current); });
    });

    // Pointer light: the rim and the spot follow the mouse; cards lean a little toward it
    if (finePointer && !reduce) {
      var lit = null;
      document.addEventListener('pointermove', function (e) {
        var c = e.target.closest && e.target.closest('.card, .media-card, .tl-card, .row, .topbar, .btn-outline, .tool, .skill, .cc');
        if (lit && lit !== c) { lit.style.removeProperty('--rx'); lit.style.removeProperty('--ry'); }
        lit = c;
        if (!c) return;
        var r = c.getBoundingClientRect();
        var px = e.clientX - r.left, py = e.clientY - r.top;
        c.style.setProperty('--mx', px + 'px');
        c.style.setProperty('--my', py + 'px');
        if (c.matches('.card, .media-card, .tl-card') && r.width < 700) {
          c.style.setProperty('--ry', ((px / r.width - .5) * 5).toFixed(2) + 'deg');
          c.style.setProperty('--rx', ((.5 - py / r.height) * 5).toFixed(2) + 'deg');
        }
      }, { passive: true });
      document.addEventListener('pointerleave', function () { if (lit) { lit.style.removeProperty('--rx'); lit.style.removeProperty('--ry'); lit = null; } });
    }

    // Jelly release: after a press, the glass wobbles back into shape
    if (!reduce) {
      document.addEventListener('pointerup', function (e) {
        var t = e.target.closest && e.target.closest('.btn, .tool, .view-switch button, .skill-head, .cc, .to-top, .cv-fab, .pcard-menu-btn');
        if (!t) return;
        t.classList.remove('g-wobble'); void t.offsetWidth; t.classList.add('g-wobble');
        t.addEventListener('animationend', function () { t.classList.remove('g-wobble'); }, { once: true });
      });
    }

    // Normal / IDE switch: a dark drop slides under the chosen button
    document.querySelectorAll('.view-switch').forEach(function (sw) {
      var drop = document.createElement('span');
      drop.className = 'g-vdrop';
      sw.prepend(drop);
      sw.classList.add('g-has-drop');
      function sync() {
        var on = sw.querySelector('button.on');
        if (!on || !on.offsetParent) return;
        drop.style.width = on.offsetWidth + 'px';
        drop.style.transform = 'translateX(' + on.offsetLeft + 'px)';
      }
      new MutationObserver(sync).observe(sw, { subtree: true, attributes: true, attributeFilter: ['class'] });
      addEventListener('resize', sync);
      sync();
      document.addEventListener('visibilitychange', sync);
      new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    });

    // Top bar: smaller while scrolling down, full size again when scrolling up or near the top
    var lastY = scrollY, compact = false;
    addEventListener('scroll', function () {
      var y = scrollY, d = y - lastY;
      if (Math.abs(d) < 6) return;
      var want = d > 0 && y > 160;
      if (want !== compact) {
        compact = want;
        document.querySelectorAll('.topbar').forEach(function (t) { t.classList.toggle('g-compact', compact); });
      }
      lastY = y;
    }, { passive: true });

    // Once a section's cards have arrived, they drop the entrance delay so hover and tilt respond at once
    if ('MutationObserver' in window) {
      var mo = new MutationObserver(function (list) {
        list.forEach(function (m) {
          var sec = m.target;
          if (!sec.classList.contains('in') || sec.dataset.gDone) return;
          sec.dataset.gDone = '1';
          setTimeout(function () { sec.querySelectorAll('.g-stagger').forEach(function (el) { el.classList.remove('g-stagger'); }); }, 1800);
        });
      });
      document.querySelectorAll('.reveal').forEach(function (sec) { mo.observe(sec, { attributes: true, attributeFilter: ['class'] }); });
    }
  });
})();
