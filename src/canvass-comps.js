// Canvassing competitions — the manager sets up a contest (most doors knocked, most doors scouted, most sign-ups…)
// for one day or several, with a prize and an end time. Reps see the live standings on their phones;
// when the time runs out the results are locked in and every rep in it gets a notification with the final standings and the prize.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS canvass_comps (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  metric       TEXT NOT NULL,              -- knocks | scouts | talks | leads | signed
  starts_at    TEXT NOT NULL,              -- ISO time (UTC)
  ends_at      TEXT NOT NULL,
  prize        TEXT,
  prize_photo  TEXT,                       -- storage key
  rep_ids      TEXT,                       -- JSON list of user ids; empty = every rep
  notes        TEXT,
  created_by   INTEGER,
  created_at   TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at  TEXT,                       -- set when the results were locked in
  results      TEXT                        -- JSON final standings
);
CREATE INDEX IF NOT EXISTS idx_ccomps_end ON canvass_comps(finished_at, ends_at);
`);

const METRICS = {
  knocks: { label: 'Most doors knocked', unit: 'doors knocked', short: 'knocks' },
  scouts: { label: 'Most doors scouted', unit: 'doors scouted', short: 'scouted' },
  talks:  { label: 'Most conversations', unit: 'talks', short: 'talks' },
  leads:  { label: 'Most leads', unit: 'leads', short: 'leads' },
  signed: { label: 'Most sign-ups', unit: 'sign-ups', short: 'signed' },
};
const iso = x => { const d = new Date(x); return isNaN(d) ? null : d.toISOString(); };
const nowIso = () => new Date().toISOString();

function register(deps, { tally, isStaff, STAFF, CANVASS }) {
  const { route, send, readBody, readRaw, HttpError, storage, str, push, pushTo } = deps;

  const repIdsOf = c => { try { const a = JSON.parse(c.rep_ids || 'null'); return Array.isArray(a) && a.length ? a.map(Number) : null; } catch { return null; } };
  // Who is in it: the reps the manager picked, or every active rep
  const participants = c => repIdsOf(c) || db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'rep'").all().map(u => u.id);
  const stateOf = c => c.finished_at ? 'ended' : nowIso() < c.starts_at ? 'upcoming' : 'live';

  // Ranked by the chosen number; a tie goes to whoever reached it first
  function standings(c, until) {
    const end = until < c.ends_at ? until : c.ends_at;
    const rows = c.starts_at > end ? [] : tally({ ts: [c.starts_at, end] }, participants(c));
    const ids = new Set(participants(c));
    const list = rows.filter(r => r.rep_id != null && ids.has(r.rep_id)).map(r => ({ rep_id: r.rep_id, name: r.name, score: r[c.metric] || 0, at: r.at[c.metric] || null }));
    // reps with no activity yet are still in the race at 0
    for (const u of db.prepare(`SELECT id, name FROM users WHERE id IN (${[...ids].map(() => '?').join(',') || 'NULL'})`).all(...ids))
      if (!list.some(x => x.rep_id === u.id)) list.push({ rep_id: u.id, name: u.name, score: 0, at: null });
    list.sort((a, b) => b.score - a.score || (a.at || '~').localeCompare(b.at || '~') || a.name.localeCompare(b.name));
    list.forEach((x, i) => { x.rank = i + 1; });
    return list;
  }
  function out(c, me) {
    const st = stateOf(c), m = METRICS[c.metric] || METRICS.knocks;
    const rows = c.finished_at ? JSON.parse(c.results || '[]') : st === 'live' ? standings(c, nowIso()) : standings(c, c.starts_at).map(x => ({ ...x, score: 0 }));
    const ids = repIdsOf(c);
    const mine = rows.find(r => r.rep_id === me.id);
    const winner = c.finished_at && rows[0] && rows[0].score > 0 ? rows[0] : null;
    return {
      id: c.id, name: c.name, metric: c.metric, metric_label: m.label, unit: m.unit, short: m.short,
      starts_at: c.starts_at, ends_at: c.ends_at, finished_at: c.finished_at, state: st,
      prize: c.prize, notes: c.notes, photo_url: c.prize_photo ? `/api/canvass/comps/${c.id}/photo?v=${encodeURIComponent(c.prize_photo.slice(-12))}` : null,
      rep_ids: ids, all_reps: !ids, standings: rows.map(({ at, ...r }) => r), winner: winner ? { rep_id: winner.rep_id, name: winner.name, score: winner.score } : null,
      me: mine ? { rank: mine.rank, score: mine.score, of: rows.length } : null,
    };
  }
  const get = id => { const c = db.prepare('SELECT * FROM canvass_comps WHERE id = ?').get(Number(id)); if (!c) throw new HttpError(404, 'Competition not found'); return c; };
  const canSee = (c, me) => isStaff(me) || participants(c).includes(me.id) || (c.finished_at && JSON.parse(c.results || '[]').some(r => r.rep_id === me.id));
  const everyone = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office','rep')").all().map(u => u.id);
  const staffIds = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
  const fmtWhen = s => new Date(s).toLocaleString('en-US', { timeZone: process.env.TZ || 'America/Phoenix', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // ---- lock in the results when the time runs out, and tell everyone ----
  const busy = new (require('./tenancy').CompanySet)(); // one at a time, per company
  async function finishDue() {
    if (busy.has('x')) return; busy.add('x');
    try {
      for (const c of db.prepare('SELECT * FROM canvass_comps WHERE finished_at IS NULL AND ends_at <= ?').all(nowIso())) {
        const rows = standings(c, c.ends_at);
        const done = db.prepare('UPDATE canvass_comps SET finished_at = ?, results = ? WHERE id = ? AND finished_at IS NULL').run(nowIso(), JSON.stringify(rows), c.id);
        if (!done.changes) continue;
        const m = METRICS[c.metric] || METRICS.knocks, win = rows[0] && rows[0].score > 0 ? rows[0] : null;
        const headline = win ? `${win.name} wins${c.prize ? ' ' + c.prize : ''} with ${win.score} ${m.unit}!` : `No one scored${c.prize ? ' — the prize stays on the table' : ''}.`;
        const url = `/canvass#/comp/${c.id}`;
        for (const r of rows) {
          const body = win && r.rep_id === win.rep_id ? `🥇 You won${c.prize ? ' ' + c.prize : ''} with ${win.score} ${m.unit}! Tap to see the final standings.`
            : `${headline} You finished #${r.rank} of ${rows.length} with ${r.score}. Tap to see the final standings.`;
          push.notify([r.rep_id], { title: `🏆 ${c.name} is over`, body, url, tag: 'comp-' + c.id, urgent: true }).catch(() => {});
        }
        const inIt = new Set(rows.map(r => r.rep_id));
        push.notify(staffIds().filter(id => !inIt.has(id)), { title: `🏆 ${c.name} is over`, body: headline, url: `/#/canvass`, tag: 'comp-' + c.id }).catch(() => {});
        pushTo(everyone(), 'comp', { id: c.id, ended: true });
      }
    } catch (e) { console.error('[comps]', e.message); }
    finally { busy.delete('x'); }
  }
  setInterval(finishDue, 30 * 1000).unref?.();
  setTimeout(finishDue, 5000).unref?.();

  // ---- reading ----
  route('GET', '/api/canvass/comps', CANVASS, async (req, res, p, me, url) => {
    await finishDue();
    const ended = Math.min(100, Number(url.searchParams.get('ended')) || 20);
    const open = db.prepare('SELECT * FROM canvass_comps WHERE finished_at IS NULL ORDER BY ends_at').all();
    const past = db.prepare('SELECT * FROM canvass_comps WHERE finished_at IS NOT NULL ORDER BY ends_at DESC LIMIT ?').all(ended * (isStaff(me) ? 1 : 3));
    send(res, 200, { metrics: METRICS, now: nowIso(), comps: [...open, ...past].filter(c => canSee(c, me)).slice(0, open.length + ended).map(c => out(c, me)) });
  });
  route('GET', '/api/canvass/comps/:id', CANVASS, async (req, res, p, me) => {
    await finishDue();
    const c = get(p.id);
    if (!canSee(c, me)) throw new HttpError(404, 'Competition not found');
    send(res, 200, out(c, me));
  });
  route('GET', '/api/canvass/comps/:id/photo', CANVASS, async (req, res, p) => {
    const c = get(p.id);
    if (!c.prize_photo) throw new HttpError(404, 'No prize photo');
    send(res, 200, await storage.get(c.prize_photo), { 'Content-Type': c.prize_photo.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
  });

  // ---- setting up (office only) ----
  function clean(b, ex = {}) {
    const c = {
      name: b.name !== undefined ? str(b.name, 80) : ex.name,
      metric: b.metric !== undefined ? b.metric : ex.metric,
      starts_at: b.starts_at !== undefined ? iso(b.starts_at) : ex.starts_at,
      ends_at: b.ends_at !== undefined ? iso(b.ends_at) : ex.ends_at,
      prize: b.prize !== undefined ? str(b.prize, 200) : (ex.prize ?? null),
      notes: b.notes !== undefined ? str(b.notes, 1000) : (ex.notes ?? null),
      rep_ids: ex.rep_ids ?? null,
    };
    if (b.rep_ids !== undefined) {
      const ids = Array.isArray(b.rep_ids) ? [...new Set(b.rep_ids.map(Number).filter(Boolean))] : [];
      for (const id of ids) if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id)) throw new HttpError(400, 'One of the reps picked no longer has a login');
      c.rep_ids = ids.length ? JSON.stringify(ids) : null;
    }
    if (!c.name) throw new HttpError(400, 'Give the competition a name');
    if (!METRICS[c.metric]) throw new HttpError(400, 'Pick what the competition counts');
    if (!c.starts_at) throw new HttpError(400, 'Pick when it starts');
    if (!c.ends_at) throw new HttpError(400, 'Pick when it ends');
    if (c.ends_at <= c.starts_at) throw new HttpError(400, 'The end time has to be after the start time');
    if (!ex.id && c.ends_at <= nowIso()) throw new HttpError(400, 'The end time has already passed');
    if (c.rep_ids === null && !db.prepare("SELECT 1 FROM users WHERE active = 1 AND role = 'rep'").get()) throw new HttpError(400, 'There are no reps yet — add them under Users with the Rep role');
    return c;
  }
  route('POST', '/api/canvass/comps', STAFF, async (req, res, p, me) => {
    const c = clean(await readBody(req));
    const id = Number(db.prepare('INSERT INTO canvass_comps (name, metric, starts_at, ends_at, prize, notes, rep_ids, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.name, c.metric, c.starts_at, c.ends_at, c.prize, c.notes, c.rep_ids, me.id).lastInsertRowid);
    const saved = get(id), m = METRICS[c.metric];
    const when = nowIso() < c.starts_at ? `Starts ${fmtWhen(c.starts_at)}, ends ${fmtWhen(c.ends_at)}` : `On now until ${fmtWhen(c.ends_at)}`;
    push.notify(participants(saved).filter(x => x !== me.id), { title: `🏆 New competition: ${c.name}`, body: `${m.label}. ${when}.${c.prize ? ' Prize: ' + c.prize : ''}`, url: `/canvass#/comp/${id}`, tag: 'comp-' + id }).catch(() => {});
    pushTo(everyone(), 'comp', { id });
    send(res, 201, out(saved, me));
  });
  route('PUT', '/api/canvass/comps/:id', STAFF, async (req, res, p, me) => {
    const ex = get(p.id);
    if (ex.finished_at) throw new HttpError(400, 'This competition is over and its results are locked in');
    const c = clean(await readBody(req), ex);
    db.prepare('UPDATE canvass_comps SET name = ?, metric = ?, starts_at = ?, ends_at = ?, prize = ?, notes = ?, rep_ids = ? WHERE id = ?')
      .run(c.name, c.metric, c.starts_at, c.ends_at, c.prize, c.notes, c.rep_ids, ex.id);
    await finishDue(); // if the end time was moved into the past, finish it now
    pushTo(everyone(), 'comp', { id: ex.id });
    send(res, 200, out(get(ex.id), me));
  });
  route('POST', '/api/canvass/comps/:id/end', STAFF, async (req, res, p, me) => {
    const ex = get(p.id);
    if (ex.finished_at) throw new HttpError(400, 'This competition is already over');
    const now = nowIso();
    db.prepare('UPDATE canvass_comps SET ends_at = ?, starts_at = MIN(starts_at, ?) WHERE id = ?').run(now, now, ex.id);
    await finishDue();
    send(res, 200, out(get(ex.id), me));
  });
  route('DELETE', '/api/canvass/comps/:id', STAFF, async (req, res, p) => {
    const c = get(p.id);
    if (c.prize_photo) await storage.remove(c.prize_photo).catch(() => {});
    db.prepare('DELETE FROM canvass_comps WHERE id = ?').run(c.id);
    pushTo(everyone(), 'comp', { id: c.id, deleted: true });
    send(res, 200, { ok: true });
  });
  route('POST', '/api/canvass/comps/:id/photo', STAFF, async (req, res, p) => {
    const c = get(p.id);
    const buf = await readRaw(req, 12e6);
    if (buf.length < 100) throw new HttpError(400, 'No photo received');
    const png = buf[0] === 0x89 && buf[1] === 0x50;
    if (!png && !(buf[0] === 0xff && buf[1] === 0xd8)) throw new HttpError(400, 'Photos must be JPEG or PNG');
    const key = `comps/${c.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${png ? 'png' : 'jpg'}`;
    await storage.put(key, buf, png ? 'image/png' : 'image/jpeg');
    if (c.prize_photo) await storage.remove(c.prize_photo).catch(() => {});
    db.prepare('UPDATE canvass_comps SET prize_photo = ? WHERE id = ?').run(key, c.id);
    pushTo(everyone(), 'comp', { id: c.id });
    send(res, 200, out(get(c.id), { id: 0 }));
  });
  route('DELETE', '/api/canvass/comps/:id/photo', STAFF, async (req, res, p) => {
    const c = get(p.id);
    if (c.prize_photo) await storage.remove(c.prize_photo).catch(() => {});
    db.prepare('UPDATE canvass_comps SET prize_photo = NULL WHERE id = ?').run(c.id);
    send(res, 200, { ok: true });
  });

  // For the rep's map chip: the competitions they're in right now, and where they stand
  function liveFor(me) {
    return db.prepare('SELECT * FROM canvass_comps WHERE finished_at IS NULL AND starts_at <= ? AND ends_at > ?').all(nowIso(), nowIso())
      .filter(c => participants(c).includes(me.id)).map(c => {
        const o = out(c, me);
        return { id: o.id, name: o.name, short: o.short, ends_at: o.ends_at, me: o.me, leader: o.standings[0] ? { name: o.standings[0].name, score: o.standings[0].score } : null };
      });
  }
  return { liveFor, finishDue, METRICS };
}

module.exports = { register, METRICS };
