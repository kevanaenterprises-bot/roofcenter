// Office console: Storm Finder — the big hail storms anywhere in the lower 48 (src/storms.js), worst first, with the
// cities each one hit, a button that opens the hail swath on the Canvassing map, and the catastrophic-storm alert.
// Uses helpers from app.js (api, esc, toast, fail, $app, ME) and notify.js (DCPush).
const SF = { days: 30, min: '1.5', city: false, sort: 'worst', data: null };
const SF_TIER = {
  catastrophic: { label: 'Catastrophic', cls: 'sf-cat' }, major: { label: 'Major', cls: 'sf-major' },
  significant: { label: 'Significant', cls: 'sf-sig' }, minor: { label: 'Minor', cls: 'sf-minor' },
};
const sfIn = n => n ? `${Number(n).toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}"` : '?';
const sfPop = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : Math.round(n / 1000) + 'k';
const sfDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const sfAgo = d => { const n = Math.round((new Date(new Date().toLocaleDateString('en-CA') + 'T12:00:00') - new Date(d + 'T12:00:00')) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
const sfTime = s => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// hail size names people use at the door
const sfName = n => n >= 4.5 ? 'softball' : n >= 4 ? 'grapefruit' : n >= 2.75 ? 'baseball' : n >= 2.5 ? 'tennis ball' : n >= 2 ? 'hen egg' : n >= 1.75 ? 'golf ball' : n >= 1.5 ? 'ping-pong ball' : n >= 1.25 ? 'half dollar' : n >= 1 ? 'quarter' : 'penny';

async function renderStorms() {
  $app.innerHTML = `
  <div class="page-head"><div><h1>🌩️ Storm finder</h1>
    <div class="sub">The biggest hail anywhere in the lower 48, worst first, so you can decide where to send the crew. From the National Weather Service's hail reports (spotters, police, the public), updated every 15 minutes.</div></div>
    <div class="actions"><a class="btn" href="#/canvass">← Canvassing map</a></div></div>
  <div class="card">
    <div class="cv-toolbar">
      <div class="seg" id="sf-days">${[[3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days']].map(([k, l]) => `<button data-d="${k}" class="${SF.days === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label class="sf-inline">Hail at least <select id="sf-min">${[['1', '1" (quarter)'], ['1.5', '1½" (ping-pong)'], ['1.75', '1¾" (golf ball)'], ['2', '2" (hen egg)'], ['2.5', '2½" (tennis ball)']].map(([v, l]) => `<option value="${v}" ${SF.min === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="sf-inline"><input type="checkbox" id="sf-city" ${SF.city ? 'checked' : ''}> Only storms that hit a city of 100k+</label>
      <span style="flex:1"></span>
      <label class="sf-inline">Sort <select id="sf-sort"><option value="worst">Worst first</option><option value="newest">Newest first</option><option value="city">Biggest city hit</option></select></label>
    </div>
    <div id="sf-tiles"></div>
    <div id="sf-list"><p class="muted">Loading storms from the National Weather Service… (the first time can take up to a minute)</p></div>
    <p class="help">A storm is every hail report on one storm day (5 a.m.–5 a.m. Arizona time) within 25 miles of another. <b>Catastrophic</b> = baseball-size (2¾") or bigger, or 8+ reports of 2"+. <b>Major</b> = 2"+, or 3+ golf-ball reports. Cities hit = cities of about 100k+ people within 15 miles of a 1"+ report. Reports keep coming in for a day or two after a storm, and spotters don't cover every town, so a storm can be bigger than it looks here. Use <b>Open the swath</b> to see the radar's hail map before you send anyone.</p>
  </div>
  <div class="card" id="sf-alert"><p class="muted">Loading alert settings…</p></div>`;
  document.getElementById('sf-sort').value = SF.sort;
  document.querySelectorAll('#sf-days button').forEach(b => b.onclick = () => { SF.days = Number(b.dataset.d); document.querySelectorAll('#sf-days button').forEach(x => x.classList.toggle('on', x === b)); loadStorms(); });
  document.getElementById('sf-min').onchange = e => { SF.min = e.target.value; drawStorms(); };
  document.getElementById('sf-city').onchange = e => { SF.city = e.target.checked; drawStorms(); };
  document.getElementById('sf-sort').onchange = e => { SF.sort = e.target.value; drawStorms(); };
  drawAlertCard();
  await loadStorms();
}

async function loadStorms() {
  const box = document.getElementById('sf-list');
  if (!box) return;
  const want = SF.days;
  if (SF.data?.days !== want) box.innerHTML = '<p class="muted">Loading storms from the National Weather Service…</p>';
  try { const d = await api('GET', `/api/storms?days=${want}`); if (want === SF.days) { SF.data = d; drawStorms(); } }
  catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

function drawStorms() {
  const box = document.getElementById('sf-list'), tiles = document.getElementById('sf-tiles');
  if (!box || !SF.data) return;
  const min = Number(SF.min);
  let list = SF.data.storms.filter(s => s.max_in >= min && (!SF.city || s.cities.some(c => c.pop >= 100e3)));
  if (SF.sort === 'newest') list = [...list].sort((a, b) => b.last.localeCompare(a.last));
  else if (SF.sort === 'city') list = [...list].sort((a, b) => (b.cities[0]?.pop || 0) - (a.cities[0]?.pop || 0) || b.score - a.score);
  const cat = list.filter(s => s.tier === 'catastrophic'), metro = list.filter(s => s.cities.some(c => c.pop >= 100e3));
  const biggest = list.reduce((a, s) => (!a || s.max_in > a.max_in ? s : a), null);
  const newest = list.reduce((a, s) => (!a || s.last > a.last ? s : a), null);
  tiles.innerHTML = `<div class="grid tiles" style="margin-top:14px">
    <div class="tile"><div class="label">Storms</div><div class="value">${list.length}</div><div class="hint">${esc(sfIn(min))}+ hail, last ${SF.days} days</div></div>
    <div class="tile ${cat.length ? 'red' : ''}"><div class="label">Catastrophic</div><div class="value">${cat.length}</div><div class="hint">${cat.length ? `${cat.filter(s => metro.includes(s)).length} of them hit a city of 100k+` : `${metro.length} storm${metro.length === 1 ? '' : 's'} hit a city of 100k+`}</div></div>
    <div class="tile"><div class="label">Biggest hail</div><div class="value">${biggest ? esc(sfIn(biggest.max_in)) : '—'}</div><div class="hint">${biggest ? esc(biggest.label) + ' · ' + esc(sfDay(biggest.day)) : 'none'}</div></div>
    <div class="tile"><div class="label">Latest storm</div><div class="value" style="font-size:20px">${newest ? esc(sfAgo(newest.day)) : '—'}</div><div class="hint">${newest ? esc(newest.label) : 'none'}</div></div>
  </div>`;
  const stale = SF.data.fetch_error ? `<p class="cv-hailbar err">Couldn't reach the National Weather Service just now (${esc(SF.data.fetch_error)}). ${SF.data.updated_at ? 'Showing what was saved ' + esc(sfTime(SF.data.updated_at)) + '.' : ''} <button class="small" id="sf-retry">Try again</button></p>` : '';
  if (!list.length) {
    box.innerHTML = stale + `<p class="muted" style="padding:10px 0">No storms with ${esc(sfIn(min))}+ hail${SF.city ? ' in a city of 100k+' : ''} in the last ${SF.days} days.${min > 1 ? ' Try a smaller hail size or a longer period.' : ''} Late fall and winter are usually quiet; hail season peaks April to July.</p>`;
  } else {
    box.innerHTML = stale + `<div class="sf-list">${list.map(stormRow).join('')}</div>`;
    box.querySelectorAll('[data-more]').forEach(b => b.onclick = () => { const el = document.getElementById('sfm-' + b.dataset.more); el.classList.toggle('hidden'); b.textContent = el.classList.contains('hidden') ? 'Reports ▾' : 'Reports ▴'; });
  }
  document.getElementById('sf-retry')?.addEventListener('click', loadStorms);
}

function stormRow(s, i) {
  const t = SF_TIER[s.tier] || SF_TIER.minor;
  const big = s.cities.filter(c => c.pop >= 100e3);
  const where = big.length ? big.slice(0, 4).map(c => `<b>${esc(c.name)}</b> <span class="muted">${sfPop(c.pop)} · ${esc(sfIn(c.size))}</span>`).join(' · ')
    : s.nearest ? `<span class="muted">No big city hit · ${s.nearest.mi} mi from ${esc(s.nearest.name)}</span>` : '';
  const towns = s.towns.map(x => x.name).slice(0, 6).join(' · ');
  const [lat, lng] = s.biggest_at;
  const swath = `#/canvass?hail=${s.day}&at=${lat.toFixed(4)},${lng.toFixed(4)}`;
  const gmap = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  return `<div class="sf-row">
    <div class="sf-size ${t.cls}"><div class="sf-in">${esc(sfIn(s.max_in))}</div><div class="sf-nm">${esc(sfName(s.max_in))}</div></div>
    <div class="sf-main">
      <div class="sf-title"><span class="badge ${t.cls}">${t.label}</span> <b>${esc(s.label)}</b> <span class="muted">· ${esc(sfDay(s.day))} (${esc(sfAgo(s.day))})</span></div>
      <div class="sf-where">${where}</div>
      <div class="muted sf-towns">${s.count} hail report${s.count === 1 ? '' : 's'}${s.n2 ? ` · <b style="color:var(--red)">${s.n2} of 2"+</b>` : ''}${s.n175 > s.n2 ? ` · ${s.n175} of 1¾"+` : ''}${towns ? ' · ' + esc(towns) : ''}</div>
      <div id="sfm-${i}" class="hidden sf-reports">${s.reports.map(r => `<div><b>${esc(sfIn(r.size))}</b> ${esc(r.place)} <span class="muted">· ${esc(sfTime(r.when))}${r.source ? ' · ' + esc(r.source) : ''}</span>${r.remark ? `<div class="muted"><i>${esc(r.remark)}</i></div>` : ''}</div>`).join('')}${s.count > s.reports.length ? `<div class="muted">…and ${s.count - s.reports.length} smaller reports. Open the swath to see them all.</div>` : ''}</div>
    </div>
    <div class="sf-act"><a class="btn primary small" href="${swath}">🗺️ Open the swath</a><a class="btn small" href="${gmap}" target="_blank" rel="noopener">Google Maps ↗</a><button class="small" data-more="${i}">Reports ▾</button></div>
  </div>`;
}

// 🔔 the catastrophic-storm alert
async function drawAlertCard() {
  const box = document.getElementById('sf-alert');
  if (!box) return;
  let a;
  try { a = await api('GET', '/api/storms/alerts'); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const admin = ME.role === 'admin', on = a.storm_alert_on !== '0';
  const names = a.users.filter(u => a.recipients.includes(u.id)).map(u => u.name);
  const opt = (list, v) => list.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${l}</option>`).join('');
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap"><div><h2 style="margin:0">🔔 Catastrophic storm alert</h2>
      <div class="help" style="margin:2px 0 0">${on ? `<b style="color:var(--green)">On.</b> When a storm with <b>${esc(sfIn(a.storm_alert_min))}+</b> hail hits ${Number(a.storm_alert_pop) ? `within <b>${esc(a.storm_alert_miles)} miles</b> of a city of <b>${esc(a.storm_alert_pop)}k+</b> people` : '<b>anywhere</b> in the lower 48'}, ${names.length ? esc(names.join(', ')) : 'nobody yet'} get${names.length === 1 ? 's' : ''} a phone notification${a.storm_alert_emails ? ', and an email goes to ' + esc(a.storm_alert_emails) : ''}. Checked every 20 minutes; one alert per storm, plus one more if it grows by ¾" or more.` : '<b>Off.</b> Nobody is notified about new storms.'}</div></div>
      <div id="sf-push"></div></div>
    ${admin ? `<form id="sf-af" style="margin-top:14px">
      <label class="sf-inline" style="margin-bottom:10px"><input type="checkbox" name="on" ${on ? 'checked' : ''}> Send storm alerts</label>
      <div class="row">
        <div><label>Hail at least<select name="min">${opt([['1.5', '1½" (ping-pong)'], ['1.75', '1¾" (golf ball)'], ['2', '2" (hen egg)'], ['2.5', '2½" (tennis ball)'], ['2.75', '2¾" (baseball)'], ['3', '3"+']], a.storm_alert_min)}</select></label></div>
        <div><label>Near a city of<select name="pop">${opt([['0', 'Anywhere (no city needed)'], ['50', '50k+ people'], ['100', '100k+ people'], ['250', '250k+ people'], ['500', '500k+ people']], a.storm_alert_pop)}</select></label></div>
        <div><label>Within<select name="miles">${opt([['10', '10 miles'], ['15', '15 miles'], ['25', '25 miles'], ['50', '50 miles']], a.storm_alert_miles)}</select></label></div>
      </div>
      <label>Phone notifications go to</label>
      <div class="sf-people">${a.users.map(u => `<label class="sf-inline"><input type="checkbox" name="u" value="${u.id}" ${a.recipients.includes(u.id) ? 'checked' : ''}> ${esc(u.name)} <span class="muted">${a.devices[u.id] ? `· ${a.devices[u.id]} device${a.devices[u.id] > 1 ? 's' : ''}` : '· no devices yet'}</span></label>`).join('')}</div>
      <div class="help">Each person turns on notifications once per phone or computer, with the 🔔 <b>Get alerts on this device</b> button above (or under their name in the menu). On iPhone, add the console to the Home Screen first.</div>
      <label style="margin-top:10px">Also email<input name="emails" value="${esc(a.storm_alert_emails || '')}" placeholder="you@thedentcenter.com, partner@…"></label>
      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="primary" type="submit">Save</button><button type="button" id="sf-test">Send a test alert</button></div>
    </form>` : '<p class="help">Only an admin can change who gets the alert.</p>'}`;
  drawPushButton();
  const f = document.getElementById('sf-af');
  if (!f) return;
  const body = () => ({ storm_alert_on: f.on.checked, storm_alert_min: f.min.value, storm_alert_pop: f.pop.value, storm_alert_miles: f.miles.value,
    storm_alert_users: [...f.querySelectorAll('[name=u]:checked')].map(x => Number(x.value)), storm_alert_emails: f.emails.value });
  f.onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/storms/alerts', body()); toast('Alert settings saved'); drawAlertCard(); } catch (err) { fail(err); } };
  document.getElementById('sf-test').onclick = async () => {
    try {
      await api('PUT', '/api/storms/alerts', body());
      const r = await api('POST', '/api/storms/alerts/test');
      toast(!r.users && !r.emails ? 'Nobody to send to yet: tick a person or add an email'
        : [r.users ? (r.devices ? `Test sent to ${r.devices} device${r.devices > 1 ? 's' : ''}` : 'Nobody picked has turned on notifications on a device yet') : '', r.emails ? `emailed ${r.emails}` : ''].filter(Boolean).join(' · '));
      drawAlertCard();
    } catch (err) { fail(err); }
  };
}

async function drawPushButton() {
  const box = document.getElementById('sf-push');
  if (!box || typeof DCPush === 'undefined') return;
  const st = await DCPush.state().catch(() => 'unsupported');
  box.innerHTML = st === 'on' ? '<span class="badge b-ok">🔔 Notifications on for this device</span>'
    : st === 'off' ? '<button class="primary small" id="sf-pon">🔔 Get alerts on this device</button>'
    : `<span class="help">${esc(DCPush.help(st))}</span>`;
  document.getElementById('sf-pon')?.addEventListener('click', async () => { try { await DCPush.enable(); toast('Notifications are on for this device'); drawAlertCard(); } catch (err) { fail(err); } });
}
