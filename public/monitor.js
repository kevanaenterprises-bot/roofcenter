// Monitoring page (admins): activity, screenshots and live screen view for the company
// computers. Uses helpers from app.js (api, esc, toast, fail, ME, $app) and modal() from
// integrations.js. Pictures come through our own server, which checks the login first.
const MON = { day: new Date().toISOString().slice(0, 10) };

const monOs = os => (os === 'Darwin' ? 'macOS' : os === 'Windows' ? 'Windows' : (os || ''));
const monTime = ts => (ts ? esc(String(ts).slice(11, 19)) : '—');

function wireMonDay() {
  const el = document.getElementById('mon-day');
  if (el) el.onchange = e => { MON.day = e.target.value; renderMonitor().catch(fail); };
}

async function renderMonitor() {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const d = await api('GET', '/api/monitor/overview?day=' + encodeURIComponent(MON.day));
  const head = `<div class="page-head"><div><h1>Monitoring</h1>
      <div class="sub">Company computer activity. Pick a day, then a person for apps, screenshots and live view. Times are UTC.</div></div>
    <div class="actions"><label>Day <input type="date" id="mon-day" value="${MON.day}" style="width:auto;margin-left:6px"></label>
      <button id="mon-setup-btn">⚙ Set up the agent</button></div></div>`;
  if (!d.users.length) {
    $app.innerHTML = head + `<div class="card muted">No activity recorded for ${esc(d.day)} yet. Once the agent is installed on your computers and reporting, each person shows up here.</div>` + await monSetupCard();
    wireMonDay(); wireMonSetup(); return;
  }
  $app.innerHTML = head + `<div class="table-wrap"><table>
    <tr><th>Employee</th><th>Computer</th><th>OS</th><th>Active</th><th>Idle</th><th>Last seen</th></tr>
    ${d.users.map(u => `<tr class="mon-row" data-user="${esc(u.user)}" style="cursor:pointer">
      <td><b>${esc(u.user)}</b></td><td>${esc(u.host || '')}</td><td>${esc(monOs(u.os))}</td>
      <td>${u.active_min} min</td><td class="muted">${u.idle_min} min</td>
      <td class="muted">${monTime(u.last_seen)}</td></tr>`).join('')}
  </table></div>`;
  wireMonDay(); wireMonSetup();
  $app.querySelectorAll('.mon-row').forEach(r => r.onclick = () => renderMonUser(r.dataset.user).catch(fail));
}

// The agent on each computer needs this server's address and your company's key. The key decides which company the
// computer reports to, so keep it to your own computers.
async function monSetupCard() {
  const { key } = await api('GET', '/api/monitor/agent-key');
  const server = location.origin + '/api/monitor';
  return `<div class="card" id="mon-setup"><h2>Set up the agent</h2>
    <p>Install the monitoring agent on each company computer and give it these two settings. Activity goes only to your company.</p>
    <div class="row"><div><label>MON_SERVER_URL<input readonly value="${esc(server)}" onclick="this.select()"></label></div>
      <div><label>MON_API_KEY<input readonly id="mon-key" value="${esc(key || '')}" placeholder="Click “Make a key”" onclick="this.select()"></label></div></div>
    <button id="mon-newkey" class="${key ? '' : 'primary'}">${key ? 'Make a new key' : 'Make a key'}</button>
    <p class="help">${key ? 'Making a new key stops the old one: every computer then needs the new key.' : ''} The agent shows a notice on each computer and never records keystrokes or passwords. Let your people know their computer activity is monitored, as your state's law requires.</p>
  </div>`;
}
function wireMonSetup() {
  const b = document.getElementById('mon-setup-btn');
  if (b) b.onclick = async () => { if (!document.getElementById('mon-setup')) $app.insertAdjacentHTML('beforeend', await monSetupCard()); wireMonSetup(); document.getElementById('mon-setup').scrollIntoView({ behavior: 'smooth' }); };
  const n = document.getElementById('mon-newkey');
  if (n) n.onclick = async () => {
    if (document.getElementById('mon-key').value && !confirm('Make a new key? The old key stops working right away, so every computer needs the new one.')) return;
    try { const r = await api('POST', '/api/monitor/agent-key'); document.getElementById('mon-key').value = r.key; n.textContent = 'Make a new key'; n.classList.remove('primary'); toast('New key made — put it on each computer'); } catch (err) { fail(err); }
  };
}

async function renderMonUser(user) {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const d = await api('GET', `/api/monitor/user?user=${encodeURIComponent(user)}&day=${encodeURIComponent(MON.day)}`);
  const maxm = Math.max(1, ...d.apps.map(a => a.minutes));
  $app.innerHTML = `<div class="page-head">
      <div><div class="muted"><a href="#/monitor">← All people</a></div><h1>${esc(user)}</h1><div class="sub">${esc(d.day)}</div></div>
      <div class="actions"><button id="mon-live" class="btn">● Watch live</button></div></div>

    <div class="card"><h2>Top applications (active time)</h2>
      ${d.apps.length ? d.apps.map(a => `<div style="display:flex;align-items:center;gap:10px;margin:6px 0">
        <div style="width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.app || '—')}</div>
        <div style="flex:1;background:rgba(127,127,127,.2);border-radius:4px;height:8px;overflow:hidden"><span style="display:block;height:100%;width:${Math.round(a.minutes * 100 / maxm)}%;background:#3e82f7"></span></div>
        <div class="muted" style="width:62px;text-align:right">${a.minutes} min</div></div>`).join('')
        : '<p class="muted">No active app data for this day.</p>'}
    </div>

    <div class="card"><h2>Screenshots</h2>
      ${d.shots.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${d.shots.map(sh =>
        `<a href="/api/monitor/screenshot?id=${sh.id}" target="_blank" title="${monTime(sh.ts)} UTC">
          <img loading="lazy" src="/api/monitor/screenshot?id=${sh.id}" style="width:150px;border-radius:6px;display:block"></a>`).join('')}</div>`
        : '<p class="muted">No screenshots for this day.</p>'}
    </div>

    <div class="card"><h2>Recent activity</h2><div class="table-wrap"><table>
      <tr><th>Time</th><th>App</th><th>Window / page</th><th>State</th></tr>
      ${d.timeline.map(t => `<tr><td class="muted">${monTime(t.ts)}</td><td>${esc(t.app || '')}</td>
        <td class="muted" style="max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.window_title || '')}</td>
        <td>${t.state === 'active' ? '<span class="badge">active</span>' : '<span class="badge b-soon">idle</span>'}</td></tr>`).join('')}
    </table></div></div>`;
  document.getElementById('mon-live').onclick = () => openMonLive(user);
}

// Live screen view: ask the agent (via a server flag it polls) to stream ~1 fps while open.
function openMonLive(user) {
  const u = encodeURIComponent(user);
  const keep = () => api('POST', `/api/monitor/live/start?user=${u}`, {}).catch(() => {});
  const stop = () => { try { navigator.sendBeacon?.(`/api/monitor/live/stop?user=${u}`); } catch {} api('POST', `/api/monitor/live/stop?user=${u}`, {}).catch(() => {}); };
  keep();
  const m = modal(`<h2>● Live — ${esc(user)}</h2>
    <div class="cam-big" style="background:#000;min-height:240px"><img alt="live screen"><div class="cam-msg">Waiting for the agent to send a frame…</div></div>
    <p class="help">The agent streams about one frame a second while this window is open, and stops when you close it.</p>`, true);
  const img = m.el.querySelector('img'), msg = m.el.querySelector('.cam-msg');
  const keepTimer = setInterval(() => { if (document.body.contains(m.el)) keep(); }, LIVE_KEEPALIVE_MS);
  (async function loop() {
    while (document.body.contains(m.el)) {
      if (!document.hidden) {
        await new Promise(r => {
          const probe = new Image();
          probe.onload = () => { if (img.dataset.blob) {} img.src = probe.src; msg.textContent = ''; r(); };
          probe.onerror = () => { msg.textContent = 'No signal yet — is the computer on and the agent running?'; r(); };
          probe.src = `/api/monitor/live/frame.jpg?user=${u}&t=${Date.now()}`;
        });
      }
      await new Promise(r => setTimeout(r, 1000));
    }
    clearInterval(keepTimer); stop();
  })();
}
const LIVE_KEEPALIVE_MS = 10000; // refresh the live request well before its 20s server TTL
