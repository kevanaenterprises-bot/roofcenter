// Time clock widget — used in the valet phone app (home screen) and the office console (⏱ in the top menu).
// Each punch asks the browser for a GPS fix first; if location is off, the punch still saves (flagged for the office).
window.DCClock = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dur = m => { m = Math.max(0, Math.round(m || 0)); const h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
  async function call(method, path, body) {
    const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }
  function locate() {
    return new Promise(resolve => {
      if (!navigator.geolocation) return resolve({ error: 'this device has no location' });
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
        e => resolve({ error: e.code === 1 ? 'location blocked' : e.code === 3 ? 'location timed out' : 'location unavailable' }),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    });
  }
  const BTN = { in: ['🟢 Clock in', 'primary'], lunch_start: ['🍔 Start lunch', ''], lunch_end: ['↩︎ End lunch', 'primary'], out: ['🔴 Clock out', 'danger'] };

  // Render the clock into an element. opts: { source: 'phone' | 'console', toast(msg, isErr), big: bool }
  async function mount(el, opts = {}) {
    const toast = opts.toast || ((m) => alert(m));
    let s;
    try { s = await call('GET', '/api/clock/me'); } catch (e) { el.innerHTML = ''; return; }
    const timeOf = p => p ? p.time : '';
    const now = Date.now();
    const runFor = s.since ? (now - Date.parse(s.since)) / 60000 : 0;
    const todayWorked = s.today.reduce((a, x) => a + (x.worked_min || 0), 0);
    const head = s.status === 'out' ? '<b>Off the clock</b>'
      : s.stale ? `<b style="color:#b42318">Still clocked in since ${esc(new Date(s.since).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</b> — you may have forgotten to clock out. Tell the office the time you left.`
      : s.status === 'lunch' ? '<b>On lunch</b>' : `<b>On the clock</b> · ${dur(runFor)}`;
    const rows = s.today.map(x => `<div class="dcc-row">${x.in ? 'In ' + esc(timeOf(x.in)) : ''}${x.lunch_out ? ' · Lunch ' + esc(timeOf(x.lunch_out)) + (x.lunch_in ? '–' + esc(timeOf(x.lunch_in)) : '') : ''}${x.out ? ' · Out ' + esc(timeOf(x.out)) : ''}${x.flags.length ? ' <span class="dcc-flag">⚑</span>' : ''}</div>`).join('');
    el.innerHTML = `<div class="dcc ${opts.big ? 'dcc-big' : ''}">
      <div class="dcc-head"><span class="dcc-dot dcc-${s.stale ? 'warn' : s.status}"></span><div>${head}</div></div>
      ${rows ? `<div class="dcc-today">Today: ${rows}<div class="dcc-sum">Worked today ${dur(todayWorked)} · This week ${dur(s.week_min)}</div></div>` : s.week_min ? `<div class="dcc-today"><div class="dcc-sum">This week ${dur(s.week_min)}</div></div>` : ''}
      <div class="dcc-btns">${s.allowed.map(k => `<button type="button" class="${BTN[k][1]} ${opts.big ? 'big' : ''}" data-punch="${k}">${BTN[k][0]}</button>`).join('')}</div>
      <div class="dcc-note">Your location is saved with each punch.</div>
    </div>`;
    el.querySelectorAll('[data-punch]').forEach(b => b.onclick = async () => {
      const kind = b.dataset.punch;
      if (kind === 'out' && !confirm('Clock out for the day?')) return;
      el.querySelectorAll('[data-punch]').forEach(x => { x.disabled = true; });
      b.textContent = 'Getting your location…';
      const loc = await locate();
      try {
        const r = await call('POST', '/api/clock/punch', { kind, source: opts.source || 'phone', tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy, geo_error: loc.error });
        toast(r.message + (loc.error ? ` (${loc.error} — the office will see it without a location)` : ''), !!r.punch.flagged);
      } catch (e) { toast(e.message, true); }
      mount(el, opts);
      opts.onChange?.();
    });
    return s;
  }
  // Small status text for a menu button: "⏱ 3h 12m" or "⏱ Clock in"
  async function badge() {
    try {
      const s = await call('GET', '/api/clock/me');
      if (s.status === 'out') return { text: '⏱ Clock in', on: false };
      if (s.stale) return { text: '⏱ Clocked in?', on: true, warn: true };
      if (s.status === 'lunch') return { text: '⏱ On lunch', on: true };
      return { text: '⏱ ' + dur((Date.now() - Date.parse(s.since)) / 60000), on: true };
    } catch { return null; }
  }
  return { mount, badge, dur, locate };
})();
