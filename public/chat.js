// Shared chat component for the office console and the valet app.
// DCChat.on(fn)            — subscribe to live events ({type:'message'|'read', data})
// DCChat.mount(el, opts)   — render a conversation into el
window.DCChat = (() => {
  const listeners = new Set();
  let es = null;
  function connect() {
    if (es) return;
    es = new EventSource('/api/events');
    // one listener failing must never stop the others
    const fire = (type, raw) => { const data = JSON.parse(raw); listeners.forEach(fn => { try { fn({ type, data }); } catch (err) { console.error(err); } }); };
    for (const t of ['message', 'read', 'job', 'lists', 'track', 'rtw', 'returns', 'mail']) es.addEventListener(t, e => fire(t, e.data));
  }
  function on(fn) { connect(); listeners.add(fn); return () => listeners.delete(fn); }
  function stop() { if (es) { es.close(); es = null; } }

  // Screen language (public/i18n.js) when the page has it; plain English otherwise
  const T = (s, v) => (window.t ? window.t(s, v) : s), LOC = () => (window.DCLang ? DCLang.locale : 'en-US');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
  const dayLabel = d => {
    const t = new Date(), y = new Date(Date.now() - 864e5);
    if (d.toDateString() === t.toDateString()) return T('Today');
    if (d.toDateString() === y.toDateString()) return T('Yesterday');
    return d.toLocaleDateString(LOC(), { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
  };
  const timeLabel = d => d.toLocaleTimeString(LOC(), { hour: 'numeric', minute: '2-digit' });

  // opts: { key, meId, placeholder, emptyText, highlightId, onError }
  async function mount(el, opts) {
    el.innerHTML = `<div class="dcchat"><div class="dcchat-log"><div class="dcchat-empty">${T('Loading…')}</div></div>
      <form class="dcchat-form"><textarea rows="1" placeholder="${esc(opts.placeholder || T('Type a message…'))}"></textarea><button type="submit" class="dcchat-send" aria-label="${T('Send')}">${T('Send')}</button></form></div>`;
    const log = el.querySelector('.dcchat-log'), form = el.querySelector('form'), box = form.querySelector('textarea');
    let messages = [], lastDay = null;

    const bubble = m => {
      const d = new Date(m.created_at), mine = m.sender_id === opts.meId;
      const day = dayLabel(d);
      const sep = day !== lastDay ? `<div class="dcchat-day">${day}</div>` : '';
      lastDay = day;
      return `${sep}<div class="dcchat-msg ${mine ? 'mine' : ''} ${m.pending ? 'pending' : ''}" data-mid="${m.id}">
        ${mine ? '' : `<div class="dcchat-who">${esc(m.sender_name)}</div>`}
        <div class="dcchat-bubble">${linkify(m.body)}</div><div class="dcchat-time">${m.pending ? T('Sending…') : timeLabel(d)}</div></div>`;
    };
    const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const render = (scroll = true) => {
      lastDay = null;
      log.innerHTML = messages.length ? messages.map(bubble).join('') : `<div class="dcchat-empty">${esc(opts.emptyText || T('No messages yet.'))}</div>`;
      if (scroll) log.scrollTop = log.scrollHeight;
    };
    const markRead = () => fetch(`/api/threads/${opts.key}/read`, { method: 'POST' }).catch(() => {});

    try {
      const r = await fetch(`/api/threads/${opts.key}/messages`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || T('Could not load messages'));
      messages = data.messages;
      render();
      if (opts.highlightId) {
        const hit = log.querySelector(`[data-mid="${opts.highlightId}"]`);
        if (hit) { hit.classList.add('hit'); hit.scrollIntoView({ block: 'center' }); }
      }
      markRead();
      if (opts.onLoad) opts.onLoad(data.thread);
    } catch (e) { log.innerHTML = `<div class="dcchat-empty">${esc(e.message)}</div>`; return; }

    const off = on(ev => {
      if (!el.isConnected) { off(); return; }
      if (ev.type !== 'message' || ev.data.thread_key !== opts.key) return;
      if (messages.some(m => m.id === ev.data.id)) return;
      const stick = atBottom() || ev.data.sender_id === opts.meId;
      messages = messages.filter(m => !(m.pending && m.sender_id === ev.data.sender_id && m.body === ev.data.body));
      messages.push(ev.data);
      render(false);
      if (stick) log.scrollTop = log.scrollHeight;
      if (document.visibilityState === 'visible') markRead();
    });

    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 140) + 'px'; };
    box.addEventListener('input', grow);
    const desktop = matchMedia('(pointer: fine)').matches;
    box.addEventListener('keydown', e => { if (desktop && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.onsubmit = async e => {
      e.preventDefault();
      const body = box.value.trim();
      if (!body) return;
      const temp = { id: 'tmp' + Date.now(), sender_id: opts.meId, body, created_at: new Date().toISOString(), pending: true };
      messages.push(temp); render(); box.value = ''; grow(); box.focus();
      try {
        const r = await fetch(`/api/threads/${opts.key}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || T('Not sent'));
        messages = messages.filter(m => m !== temp);
        if (!messages.some(m => m.id === data.id)) messages.push(data);
        render();
      } catch (err) {
        messages = messages.filter(m => m !== temp); render(); box.value = body; grow();
        (opts.onError || alert)(err.message === 'Failed to fetch' ? T('No connection — message not sent.') : err.message);
      }
    };
    return off;
  }
  return { on, mount, stop, esc };
})();
