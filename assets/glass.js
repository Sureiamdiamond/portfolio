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

    // Liquid drops: the nav highlight and the Normal/IDE selector are two glass drops each, joined by an SVG "goo" filter.
    // The leading drop runs to the new target, the trailing one follows on a softer spring, so they stretch apart
    // through a thin neck and melt back into one drop, like Apple's Liquid Glass.
    if (!document.getElementById('g-filters')) {
      var svgNS = 'http://www.w3.org/2000/svg';
      var holder = document.createElementNS(svgNS, 'svg');
      holder.setAttribute('id', 'g-filters');
      holder.setAttribute('aria-hidden', 'true');
      holder.setAttribute('width', '0'); holder.setAttribute('height', '0');
      holder.style.position = 'absolute';
      holder.innerHTML = '<filter id="g-goo" x="-20%" y="-60%" width="140%" height="220%" color-interpolation-filters="sRGB">' +
        '<feGaussianBlur in="SourceGraphic" stdDeviation="4" result="b"/>' +
        '<feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" result="goo"/>' +
        '<feGaussianBlur in="goo" stdDeviation="1.6" result="soft"/>' +
        '<feSpecularLighting in="soft" surfaceScale="2" specularConstant=".55" specularExponent="30" lighting-color="#ffffff" result="spec"><feDistantLight azimuth="240" elevation="48"/></feSpecularLighting>' +
        '<feComposite in="spec" in2="goo" operator="in" result="shine"/>' +
        '<feComposite in="goo" in2="shine" operator="arithmetic" k1="0" k2="1" k3=".45" k4="0"/>' +
        '</filter>';
      document.body.appendChild(holder);
    }

    function Drops(host, cls) {
      var layer = document.createElement('span');
      layer.className = 'g-goo ' + cls;
      layer.setAttribute('aria-hidden', 'true');
      layer.innerHTML = '<i></i><i></i><b></b>';
      host.prepend(layer);
      var els = layer.querySelectorAll('i'), neck = layer.querySelector('b');
      // a = trailing drop (soft spring), b = leading drop (stiff spring)
      var st = [{ x: 0, w: 0, vx: 0, vw: 0, tx: 0, tw: 0, k: 200, c: 22 }, { x: 0, w: 0, vx: 0, vw: 0, tx: 0, tw: 0, k: 380, c: 30 }];
      var raf = 0, last = 0, shown = false;
      function draw() {
        st.forEach(function (d, i) {
          var squash = Math.min(.28, Math.abs(d.vx) / 2600);
          els[i].style.transform = 'translateX(' + d.x.toFixed(2) + 'px) scaleY(' + (1 - squash).toFixed(3) + ')';
          els[i].style.width = Math.max(0, d.w).toFixed(2) + 'px';
        });
        // The neck: a thin bridge between the two drops that thins out as they pull apart, then snaps
        var c0 = st[0].x + st[0].w / 2, c1 = st[1].x + st[1].w / 2, gap = Math.abs(c1 - c0);
        var thick = gap < 4 ? 0 : Math.max(0, 1 - gap / 320);
        if (thick < .12) { neck.style.opacity = '0'; return; }
        neck.style.opacity = '1';
        neck.style.transform = 'translateX(' + Math.min(c0, c1).toFixed(2) + 'px) scaleY(' + thick.toFixed(3) + ')';
        neck.style.width = gap.toFixed(2) + 'px';
      }
      function step(t) {
        var dt = last ? Math.max(.001, Math.min(.032, (t - last) / 1000)) : .016; last = t;
        var moving = false;
        st.forEach(function (d) {
          var ax = d.k * (d.tx - d.x) - d.c * d.vx, aw = d.k * (d.tw - d.w) - d.c * d.vw;
          d.vx += ax * dt; d.vw += aw * dt; d.x += d.vx * dt; d.w += d.vw * dt;
          if (Math.abs(d.tx - d.x) > .3 || Math.abs(d.vx) > 4 || Math.abs(d.tw - d.w) > .3 || Math.abs(d.vw) > 4) moving = true;
          else { d.x = d.tx; d.w = d.tw; d.vx = d.vw = 0; }
        });
        draw();
        raf = moving ? requestAnimationFrame(step) : 0;
      }
      function kick() { if (!raf) { last = 0; raf = requestAnimationFrame(step); } }
      return {
        // lead: where the leading drop goes; rest: where the trailing drop goes (usually the same)
        to: function (lead, rest, instant) {
          if (!lead) { layer.classList.remove('on'); shown = false; return; }
          rest = rest || lead;
          st[1].tx = lead.offsetLeft + 2; st[1].tw = lead.offsetWidth - 4;
          st[0].tx = rest.offsetLeft + 2; st[0].tw = rest.offsetWidth - 4;
          if (!shown || instant || reduce) {
            st.forEach(function (d) { d.x = d.tx; d.w = d.tw; d.vx = d.vw = 0; });
            draw(); layer.classList.add('on'); shown = true; return;
          }
          kick();
        }
      };
    }

    // Nav: the drop sits under the section on screen; hovering a link pulls a second drop out toward it
    document.querySelectorAll('.nav-links').forEach(function (nav) {
      if (nav.closest('.pt-window')) return;
      var links = Array.prototype.filter.call(nav.querySelectorAll('a[href^="#"]'), function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
      if (!links.length) return;
      // The «پ» mark lives inside the first link in the markup; take it out so it is never part of a tab or its drop
      var mark = nav.querySelector('a .p-mark');
      if (mark) nav.insertBefore(mark, links[0]);
      var drops = Drops(nav, 'g-goo-nav');
      var current = null, hover = null, lockUntil = 0, lockT = 0;
      // A click jumps the drop straight to that tab and holds it there while the page scrolls past the other sections
      function unlockSoon() { clearTimeout(lockT); lockT = setTimeout(function () { lockUntil = 0; }, 180); }
      links.forEach(function (a) {
        a.addEventListener('click', function () {
          lockUntil = Date.now() + 3000;
          hover = null;
          setActive(a);
        });
      });
      addEventListener('scroll', function () { if (lockUntil) unlockSoon(); }, { passive: true });
      addEventListener('wheel', function () { lockUntil = 0; }, { passive: true });
      addEventListener('touchstart', function () { lockUntil = 0; }, { passive: true });
      function update(instant) {
        if (current && !current.offsetParent) return;
        drops.to(hover || current, hover || current, instant);
      }
      function setActive(a) {
        links.forEach(function (l) { l.classList.toggle('g-active', l === a); }); current = a; update();
        // On phones the tab row scrolls sideways: bring the active tab into the middle
        if (a && nav.scrollWidth > nav.clientWidth + 2) nav.scrollTo({ left: a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });
      }
      links.forEach(function (a) {
        a.addEventListener('mouseenter', function () { hover = a; update(); });
        a.addEventListener('focus', function () { hover = a; update(); });
        a.addEventListener('blur', function () { hover = null; update(); });
      });
      nav.addEventListener('mouseleave', function () { hover = null; update(); });
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (e) {
            if (e.isIntersecting && !(lockUntil && Date.now() < lockUntil)) setActive(links.find(function (l) { return l.getAttribute('href').slice(1) === e.target.id; }));
          });
        }, { rootMargin: '-45% 0px -50% 0px' });
        links.forEach(function (a) { io.observe(document.getElementById(a.getAttribute('href').slice(1))); });
      }
      addEventListener('resize', function () { update(true); });
      // The tabs change size when the top bar shrinks or grows: keep the drop glued to the tab the whole way
      if ('ResizeObserver' in window) {
        var roT = 0;
        new ResizeObserver(function () { update(true); clearTimeout(roT); roT = setTimeout(function () { update(true); }, 120); }).observe(nav);
        links.forEach(function (a) { new ResizeObserver(function () { update(true); }).observe(a); });
      }
      nav.closest('.topbar') && nav.closest('.topbar').addEventListener('transitionend', function () { update(true); });
      new MutationObserver(function () { update(true); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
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

    // Normal / IDE switch: the dark drop pours from one button into the other
    document.querySelectorAll('.view-switch').forEach(function (sw) {
      var drops = Drops(sw, 'g-goo-switch');
      sw.classList.add('g-has-drop');
      var prev = null;
      function sync(instant) {
        var on = sw.querySelector('button.on');
        if (!on || !on.offsetParent) return;
        if (prev && prev !== on && !instant) {
          drops.to(on, prev);
          setTimeout(function () { drops.to(on, on); }, 90);
        } else drops.to(on, on, instant);
        prev = on;
      }
      new MutationObserver(function () { sync(false); }).observe(sw, { subtree: true, attributes: true, attributeFilter: ['class'] });
      addEventListener('resize', function () { sync(true); });
      new MutationObserver(function () { sync(true); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
      sync(true);
    });

    // Clear glass lens (Chromium desktop and Android): each small glass control bends the page behind its rim,
    // using a displacement map drawn for its own size. Safari and Firefox keep the plain clear glass.
    var lensOk = !!window.chrome && !/iPhone|iPad|Macintosh.*Safari(?!.*Chrome)/.test(navigator.userAgent) && CSS.supports('backdrop-filter', 'url(#a)');
    if (lensOk && !document.documentElement.classList.contains('g-no-lens')) {
      var lensN = 0, maps = {};
      function lensMap(w, h, r, bezel) {
        var key = w + 'x' + h + 'r' + r;
        if (maps[key]) return maps[key];
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var ctx = cv.getContext('2d'), img = ctx.createImageData(w, h), p = img.data;
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
          // signed distance to the rounded rectangle edge, and the inward normal
          var qx = Math.max(Math.abs(x + .5 - w / 2) - (w / 2 - r), 0), qy = Math.max(Math.abs(y + .5 - h / 2) - (h / 2 - r), 0);
          var inner = Math.min(Math.max(Math.abs(x + .5 - w / 2) - (w / 2 - r), Math.abs(y + .5 - h / 2) - (h / 2 - r)), 0);
          var dist = r - (Math.sqrt(qx * qx + qy * qy) + inner);
          var nx = 0, ny = 0;
          if (qx > 0 || qy > 0) { var l = Math.sqrt(qx * qx + qy * qy) || 1; nx = qx / l; ny = qy / l; }
          else if (w / 2 - Math.abs(x + .5 - w / 2) < h / 2 - Math.abs(y + .5 - h / 2)) nx = 1; else ny = 1;
          nx *= Math.sign(x + .5 - w / 2); ny *= Math.sign(y + .5 - h / 2);
          var m = dist < bezel ? Math.pow(1 - Math.max(dist, 0) / bezel, 2) : 0;
          var i = (y * w + x) * 4;
          p[i] = 128 + nx * m * 127; p[i + 1] = 128 + ny * m * 127; p[i + 2] = 128; p[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return (maps[key] = cv.toDataURL());
      }
      function lens(el) {
        var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
        if (w < 8 || h < 8 || w * h > 160000) return;
        var r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2);
        var id = el.dataset.gLens || ('g-lens-' + (++lensN));
        el.dataset.gLens = id;
        var f = document.getElementById(id);
        if (!f) { f = document.createElementNS('http://www.w3.org/2000/svg', 'filter'); f.setAttribute('id', id); document.getElementById('g-filters').appendChild(f); }
        f.setAttribute('x', '0'); f.setAttribute('y', '0'); f.setAttribute('width', w); f.setAttribute('height', h);
        f.setAttribute('filterUnits', 'userSpaceOnUse'); f.setAttribute('color-interpolation-filters', 'sRGB');
        var scale = Math.min(14, Math.max(6, h * .22));
        f.innerHTML = '<feImage href="' + lensMap(w, h, r, Math.min(10, h / 3)) + '" x="0" y="0" width="' + w + '" height="' + h + '" result="m"/>' +
          '<feDisplacementMap in="SourceGraphic" in2="m" scale="' + scale + '" xChannelSelector="R" yChannelSelector="G"/>';
        el.classList.add('g-lens');
        el.style.setProperty('--g-lens', 'url(#' + id + ')');
      }
      var lensSel = '.topbar, .tool, .btn-outline, .pill, .view-switch, .chip-icon, .to-top, .skill:not(.skill-parent), .skill-parent, .cc';
      function lensAll() { document.querySelectorAll('.pane:not([hidden]) ' + lensSel.split(', ').join(', .pane:not([hidden]) ') + ', .cv-dock .to-top').forEach(lens); }
      requestAnimationFrame(lensAll);
      var lensT = 0;
      addEventListener('resize', function () { clearTimeout(lensT); lensT = setTimeout(lensAll, 250); });
      new MutationObserver(function () { setTimeout(lensAll, 60); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    }

    // Top bar: small as soon as the page leaves the top, full size again only back at the very top
    var compact = null;
    function barSize() {
      var want = scrollY > 40;
      if (want === compact) return;
      var first = compact === null; compact = want;
      var calm = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';
      document.querySelectorAll('.topbar').forEach(function (t) {
        // Width can't transition to fit-content, so measure the end width and animate between pixel values
        var wide = innerWidth > 960 && t.offsetParent !== null && !first && !calm;
        var w0 = wide ? t.getBoundingClientRect().width : 0;
        var phone = innerWidth <= 760 && t.offsetParent !== null && !first && !calm;
        if (phone) {
          // Phones go from two rows to one, which CSS can't transition. FLIP: measure where «پ» and the tabs are,
          // switch the layout, then slide them from their old place to the new one while the glass changes height.
          var inner = t.querySelector('.topbar-inner');
          var movers = [t.querySelector('.p-mark-top'), t.querySelector('.nav-links')].filter(Boolean);
          var btns = Array.prototype.slice.call(t.querySelectorAll('.nav-actions > :not(.p-mark-top)'));
          // A previous switch may still be mid-way: start from clean, current positions
          clearTimeout(t._gbt); btns.forEach(function (b) { b.removeAttribute('style'); });
          var h0 = t.getBoundingClientRect().height;
          var r0 = movers.map(function (m) { return m.getBoundingClientRect(); });
          var b0 = btns.map(function (b) { return b.getBoundingClientRect(); });
          t.classList.toggle('g-compact', compact);
          // Going small: the buttons leave the layout, so hold each one where it was and fade it out quickly
          if (compact) btns.forEach(function (b, k) {
            var r = b0[k]; if (!r.width) return;
            b.style.cssText += ';display:inline-flex;position:fixed;margin:0;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;box-sizing:border-box;white-space:nowrap;opacity:1;transition:none;pointer-events:none';
          });
          var h1 = t.getBoundingClientRect().height;
          var ease = 'cubic-bezier(.22,1,.36,1)';
          movers.forEach(function (m, k) {
            var r1 = m.getBoundingClientRect();
            m.style.transition = 'none';
            m.style.transform = 'translate(' + (r0[k].left - r1.left) + 'px,' + (r0[k].top - r1.top) + 'px)';
          });
          if (!compact) btns.forEach(function (b) { b.style.transition = 'none'; b.style.opacity = '0'; b.style.transform = 'translateY(-8px) scale(.9)'; });
          t.style.overflow = 'hidden'; t.style.height = h0 + 'px';
          void t.offsetHeight;
          t.style.transition = 'height .5s ' + ease + ', box-shadow .4s, background-color .4s';
          t.style.height = h1 + 'px';
          movers.forEach(function (m) { m.style.transition = 'transform .5s ' + ease; m.style.transform = ''; });
          if (compact) btns.forEach(function (b) { b.style.transition = 'opacity .16s ease, transform .3s ' + ease; b.style.opacity = '0'; b.style.transform = 'translateY(-6px) scale(.9)'; });
          if (!compact) btns.forEach(function (b) { b.style.transition = 'opacity .35s ease .12s, transform .45s ' + ease + ' .08s'; b.style.opacity = ''; b.style.transform = ''; });
          clearTimeout(t._gbt); t._gbt = setTimeout(function () {
            t.style.height = ''; t.style.overflow = ''; t.style.transition = '';
            movers.forEach(function (m) { m.style.transition = ''; m.style.transform = ''; });
            btns.forEach(function (b) { b.removeAttribute('style'); });
          }, 650);
          return;
        }
        if (!wide) { t.classList.toggle('g-compact', compact); return; }
        // Measure the end width without transitions, then go back and let everything move together
        t.classList.add('g-measure'); t.style.width = '';
        t.classList.toggle('g-compact', compact);
        var w1 = t.getBoundingClientRect().width;
        t.classList.toggle('g-compact', !compact); void t.offsetWidth;
        t.style.width = w0 + 'px'; void t.offsetWidth;
        t.classList.remove('g-measure'); void t.offsetWidth;
        t.classList.toggle('g-compact', compact);
        t.style.transition = 'width .55s cubic-bezier(.22,1,.36,1), box-shadow .4s, background-color .4s';
        t.style.width = w1 + 'px';
        clearTimeout(t._gbt); t._gbt = setTimeout(function () { t.style.width = ''; t.style.transition = ''; }, 600);
      });
    }
    addEventListener('scroll', barSize, { passive: true });
    barSize();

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
