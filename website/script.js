// CertAIn website: the hero reveal and the view tabs. Nothing else runs on the page.

// Hero: the three answers start as dashed "?" boxes and resolve one by one into amber task nodes.
// Without JavaScript, or with reduced motion, the answers are simply shown.
(function () {
  var panel = document.querySelector('.unknowns');
  if (!panel) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var nodes = panel.querySelectorAll('.node');
  panel.classList.add('pending');
  // Resolve each node in turn; the spine (CSS transition delay) joins them once all three are in.
  nodes.forEach(function (n, i) { n.style.setProperty('--d', i * 320 + 'ms'); });
  requestAnimationFrame(function () {
    setTimeout(function () { panel.classList.remove('pending'); }, 650);
  });
})();

// Live demo: nothing of the app is downloaded until the visitor asks for it.
(function () {
  var frame = document.querySelector('.demo-frame');
  if (!frame) return;
  var btn = frame.querySelector('.demo-load');
  btn.addEventListener('click', function () {
    var iframe = document.createElement('iframe');
    iframe.src = frame.getAttribute('data-demo-src');
    iframe.title = 'CertAIn demo';
    frame.innerHTML = '';
    frame.appendChild(iframe);
    iframe.focus();
  });
})();

// View tabs (WAI-ARIA tabs pattern: arrow keys move between tabs).
(function () {
  var list = document.querySelector('[role="tablist"]');
  if (!list) return;
  var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
  function select(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { select(t); });
    t.addEventListener('keydown', function (e) {
      var j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
      if (j === null) return;
      e.preventDefault();
      var next = tabs[(j + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });
})();
