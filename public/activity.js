// Usage log: counts time the app is on screen and in use (no input for 2 minutes = idle), and which page.
(() => {
  const APP = location.pathname.startsWith('/driver') ? 'valet' : location.pathname.startsWith('/canvass') ? 'canvass' : 'console';
  let lastInput = Date.now(), pending = 0, page = location.hash, tick = Date.now();
  ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach(e => addEventListener(e, () => { lastInput = Date.now(); }, { passive: true, capture: true }));
  const active = () => document.visibilityState === 'visible' && Date.now() - lastInput < 120000;
  const flush = () => {
    const secs = Math.round(pending); pending = 0;
    fetch('/api/activity/ping', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: APP, page, seconds: secs }) }).catch(() => {});
  };
  setInterval(() => { const now = Date.now(); if (active()) pending += (now - tick) / 1000; tick = now; }, 1000);
  setInterval(() => { if (pending >= 1) flush(); }, 30000);
  addEventListener('hashchange', () => { flush(); page = location.hash; });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else { tick = Date.now(); lastInput = Date.now(); } });
  setTimeout(flush, 1500); // record the visit right away
})();
