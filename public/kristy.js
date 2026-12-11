// "Ask Penny" — the in-app help assistant, shared by the office console and the valet app.
// Adds an Ask Penny button (console: in the top menu; valet app: in the header) and a chat panel.
// Text only; answers come from /api/kristy, which knows the person's role and uses the README as its guide.
(() => {
  const isCanvass = location.pathname.startsWith('/canvass');
  const isValet = location.pathname.startsWith('/driver') || isCanvass; // the phone apps: valet / tech app and the canvassing app
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Just enough formatting for step-by-step answers: **bold**, `code`, numbered and bulleted lists
  function format(text) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    let html = '', list = null;
    const close = () => { if (list) { html += `</${list}>`; list = null; } };
    for (const raw of String(text).split('\n')) {
      const line = raw.trim();
      let m;
      if ((m = line.match(/^\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
      else if (!line) close();
      else { close(); html += `<p>${inline(line.replace(/^#+\s*/, ''))}</p>`; }
    }
    close();
    return html;
  }

  // What the person is looking at, so Penny can start her steps from there
  function currentScreen() {
    if (isValet) {
      const t = document.getElementById('title')?.textContent.trim();
      const h = document.querySelector('#app h1, #app h2')?.textContent.trim();
      return `${isCanvass ? 'Canvassing app' : 'Valet app'} — ${[t, h].filter(Boolean).join(' · ') || 'home (My jobs)'}`;
    }
    const hash = location.hash || '#/';
    const h = document.querySelector('#app h1, #app h2')?.textContent.trim();
    // the office menu is split into sections (public/sections.js): say the page and the section it's under
    if (window.Sections && document.getElementById('secnav')) {
      const page = Sections.PAGES[Sections.pageFor(hash)];
      const sec = document.querySelector('#secnav [data-sec].active');
      const secName = sec ? (sec.dataset.sec === 'home' ? 'Home' : sec.querySelector('.sec-btn')?.textContent.replace('▾', '').trim()) : '';
      return `Office console — ${page ? page.label + ' page' : hash.startsWith('#/home') ? 'Home page' : 'page ' + hash}${secName && secName !== 'Home' ? ' (under the ' + secName + ' section)' : ''}${h ? ' · ' + h : ''} (${hash})`;
    }
    const active = [...document.querySelectorAll('#nav a')].find(a => a.getAttribute('href') === hash || (hash.startsWith(a.getAttribute('href') + '/') && a.getAttribute('href') !== '#/'));
    return `Office console — ${active ? active.textContent.trim() + ' page' : 'page ' + hash}${h ? ' · ' + h : ''} (${hash})`;
  }

  let history = [];
  try { history = JSON.parse(sessionStorage.getItem('kristy-history') || '[]'); } catch { history = []; }
  const save = () => { try { sessionStorage.setItem('kristy-history', JSON.stringify(history.slice(-20))); } catch {} };

  let panel = null;
  function build() {
    panel = document.createElement('div');
    panel.className = 'kristy hidden' + (isValet ? ' kristy-phone' : '');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Ask Penny');
    panel.innerHTML = `
      <div class="kristy-head">
        <div><b>Ask Penny</b><span>The app's help assistant (AI)</span></div>
        <button type="button" class="kristy-new" title="Start over">New</button>
        <button type="button" class="kristy-close" aria-label="Close">✕</button>
      </div>
      <div class="kristy-log"></div>
      <form class="kristy-form">
        <textarea rows="1" placeholder="How do I…?"></textarea>
        <button type="submit">Ask</button>
      </form>
      <div class="kristy-foot">Penny explains how to use the app. She can't see your jobs or customers — please don't type personal info.</div>`;
    document.body.appendChild(panel);
    const log = panel.querySelector('.kristy-log'), form = panel.querySelector('form'), box = form.querySelector('textarea');

    const render = (pending) => {
      const intro = `<div class="kristy-msg bot"><div class="kristy-bubble"><p>Hi! I'm Penny, the app's help assistant. Ask me how to do something — like <i>${isCanvass ? '"How do I sign up a customer?"' : isValet ? '"How do I do a rental return?"' : '"How do I schedule a pickup?"'}</i> — and I'll walk you through it.</p></div></div>`;
      log.innerHTML = intro + history.map(m => `<div class="kristy-msg ${m.role === 'user' ? 'me' : 'bot'}${m.error ? ' err' : ''}"><div class="kristy-bubble">${m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : format(m.content)}</div></div>`).join('')
        + (pending ? '<div class="kristy-msg bot"><div class="kristy-bubble kristy-typing"><i></i><i></i><i></i></div></div>' : '');
      log.scrollTop = log.scrollHeight;
    };
    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 120) + 'px'; };
    box.addEventListener('input', grow);
    box.addEventListener('keydown', e => { if (matchMedia('(pointer: fine)').matches && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    panel.querySelector('.kristy-close').onclick = close;
    panel.querySelector('.kristy-new').onclick = () => { history = []; save(); render(); box.focus(); };
    let busy = false;
    form.onsubmit = async e => {
      e.preventDefault();
      const message = box.value.trim();
      if (!message || busy) return;
      busy = true; box.value = ''; grow();
      const past = history.filter(m => !m.error).map(({ role, content }) => ({ role, content }));
      history.push({ role: 'user', content: message }); render(true);
      // Long waits: say so, so it doesn't look frozen
      const slow = setTimeout(() => { const t = log.querySelector('.kristy-typing'); if (t) t.insertAdjacentHTML('beforeend', '<span style="margin-left:6px;font-size:13px;color:#66727f">Still thinking…</span>'); }, 10000);
      try {
        const r = await fetch('/api/kristy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, history: past, screen: currentScreen() }) });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Penny couldn\'t answer just now.');
        history.push({ role: 'assistant', content: data.reply });
      } catch (err) {
        history.push({ role: 'assistant', content: err.message === 'Failed to fetch' ? 'No connection — try again when you have signal.' : err.message, error: true });
      }
      clearTimeout(slow);
      busy = false; save(); render(); box.focus();
    };
    panel._render = render;
    panel._box = box;
  }
  function open() {
    if (!panel) build();
    panel._render();
    panel.classList.remove('hidden');
    document.body.classList.add('kristy-open');
    if (!isValet) panel._box.focus();
  }
  function close() { panel?.classList.add('hidden'); document.body.classList.remove('kristy-open'); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel && !panel.classList.contains('hidden')) close(); });

  // The button only shows once someone is logged in, following the app's own menu/header buttons
  function addButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isValet ? 'kristy-btn-phone hidden' : 'link kristy-btn';
    btn.setAttribute('aria-label', 'Ask Penny for help');
    btn.innerHTML = isValet ? '<span>?</span>' : 'Ask Penny';
    btn.onclick = () => (panel && !panel.classList.contains('hidden') ? close() : open());
    if (isValet) {
      const msgs = document.getElementById('msgs'), menu = document.getElementById('menu');
      const anchor = msgs || menu;
      if (!anchor) return;
      anchor.parentNode.insertBefore(btn, anchor);
      if (isCanvass) {
        // the canvassing app has no header button to follow: show Penny whenever the log-in form isn't on screen
        const app = document.getElementById('app');
        const follow = () => btn.classList.toggle('hidden', !app || !!app.querySelector('input[type="password"]') || !app.children.length);
        if (app) new MutationObserver(follow).observe(app, { childList: true, subtree: true });
        follow();
        return;
      }
      const follow = () => btn.classList.toggle('hidden', anchor.classList.contains('hidden'));
      new MutationObserver(follow).observe(anchor, { attributes: true, attributeFilter: ['class'] });
      follow();
    } else {
      const nav = document.getElementById('nav'), who = document.getElementById('who');
      if (!nav) return;
      nav.insertBefore(btn, who || null);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton); else addButton();
  window.Penny = { open, close };
})();
