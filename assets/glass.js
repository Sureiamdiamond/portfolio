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
      function place(a) {
        if (!a || !a.offsetParent) { pill.classList.remove('on'); return; }
        pill.style.width = a.offsetWidth + 'px';
        pill.style.transform = 'translateX(' + a.offsetLeft + 'px)';
        pill.classList.add('on');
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
      addEventListener('resize', function () { place(current); });
    });

    // Pointer light on cards (mouse only)
    if (finePointer && !reduce) {
      document.addEventListener('pointermove', function (e) {
        var c = e.target.closest && e.target.closest('.card, .media-card, .tl-card, .row');
        if (!c) return;
        var r = c.getBoundingClientRect();
        c.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        c.style.setProperty('--my', (e.clientY - r.top) + 'px');
      }, { passive: true });
    }
  });
})();
