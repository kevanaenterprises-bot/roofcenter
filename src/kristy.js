// Penny — the in-app help assistant ("Ask Penny" in the office console and the valet app).
// Text only. She answers how-to questions from README.md, tailored to the person's role and the screen they're on.
// Goes through OmniRoute (OMNI_API_KEY → free models; optional OMNI_API_URL / OMNI_MODEL), and only uses OpenAI
// (OPENAI_API_KEY, gpt-4o-mini) when OmniRoute isn't set up. PENNY_MODEL overrides the model. See src/ai.js.
const fs = require('node:fs');
const { aiConfig } = require('./ai');
const path = require('node:path');

const README_PATH = path.join(__dirname, '..', 'README.md');
let readme = '', readmeAt = 0;
function guide() {
  // Re-read at most once a minute so README updates show up without a restart
  if (Date.now() - readmeAt > 60000) {
    try { readme = fs.readFileSync(README_PATH, 'utf8'); } catch { readme = readme || '(The Roof Center guide could not be loaded.)'; }
    readmeAt = Date.now();
  }
  return readme;
}

// Only the parts of the guide that match the question go to the AI. The whole guide is ~100 KB, more than most free
// models (through OmniRoute) will take; the matching sections are plenty to answer from.
const GUIDE_BUDGET = Number(process.env.PENNY_GUIDE_CHARS) || 14000;
const STOP = new Set('the a an and or to of in on for is it i my me how do does can what where when which who why with this that be at by from as are was not you your there their get got add make see use show into out up about then than have has just like want need'.split(' '));
const words = t => (String(t || '').toLowerCase().match(/[a-z0-9#$&]+/g) || []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ies|es|s)$/, m => (m === 'ies' ? 'y' : '')));
function guideFor(question, screen) {
  const text = guide();
  // sections: split at ## / ### headings; the opening (before the first ##) is always included, shortened
  const parts = text.split(/\n(?=#{2,3} )/);
  const intro = parts.shift().slice(0, 1500);
  const q = words(question), sc = words(screen);
  if (!q.length && !sc.length) return intro + '\n\n' + parts.join('\n').slice(0, GUIDE_BUDGET);
  const scored = parts.map((sec, i) => {
    const head = sec.split('\n')[0], hw = new Set(words(head)), bw = words(sec), count = {};
    for (const w of bw) count[w] = (count[w] || 0) + 1;
    let score = 0;
    for (const w of new Set(q)) { if (hw.has(w)) score += 6; if (count[w]) score += Math.min(count[w], 5); }
    for (const w of new Set(sc)) { if (hw.has(w)) score += 3; if (count[w]) score += 1; }
    return { i, sec, score: score / Math.sqrt(1 + sec.length / 3000) };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const picked = [];
  let used = intro.length;
  for (const x of scored) {
    const piece = x.sec.length > GUIDE_BUDGET * 0.6 ? x.sec.slice(0, Math.floor(GUIDE_BUDGET * 0.6)) : x.sec;
    if (used + piece.length > GUIDE_BUDGET) continue;
    picked.push({ i: x.i, piece }); used += piece.length;
  }
  picked.sort((a, b) => a.i - b.i); // in the guide's own order
  return [intro, ...picked.map(x => x.piece)].join('\n\n');
}

// The office console's menu sections (public/sections.js), so Penny can say where a page is
const MENU = ' Sections and their pages: Jobs (Customers, RTW, Pickup calendar, Rental fleet, Parts, Returns, Paperwork, Upload); Sales (Canvassing, Storm finder, Sales stats, Customers, Pickup calendar, Rental fleet); Techs (RTW, Parts, Returns, Labor, Time clock); Accounting (Accounting, Receipts, Customers, Rental fleet, Returns, Paperwork, Upload, Labor, Time clock); Fleet (Rental fleet, Cars for sale); Admin (Users, Settings, Cameras, Monitoring). Accounting, Labor, Time clock and the Admin section are admin-only. Messages, Clock in and Ask Penny stay on the top bar.';
const ROLE_NOTES = {
  admin: 'This person is an ADMIN. They can use everything: the office console, Users, Settings and the valet app. The office console menu is split into sections (Home, Jobs, Sales, Techs, Accounting, Fleet, Admin); when you send them to a page, say which section it is under, e.g. **Jobs → Customers** (see "The menu: Home and sections" in the guide).' + MENU + ' You may explain setup items such as Settings, Connections, QuickBooks and environment variables.',
  office: 'This person is OFFICE staff. They can use the office console but NOT Users or Settings. Its menu is split into sections (Home, Jobs, Sales, Techs, Accounting, Fleet); when you send them to a page, say which section it is under, e.g. **Jobs → Customers** (see "The menu: Home and sections" in the guide).' + MENU + ' If they ask about something only an admin can do (adding users, Settings, Connections, QuickBooks setup, revealing SSNs, deleting a signed report), say an admin has to do it and briefly say what to ask the admin for.',
  valet: 'This person is a VALET. They use the phone app at /driver, and can also log into the desktop console, where they see My jobs, the Schedule (other valets\' pickups only as a time and city), the Cars board and Messages. They only see the jobs assigned to them. Explain things in terms of the valet app (My jobs, condition reports, sign-off, Walk-in / check a car in, Add a receipt, Snap a document, VIN scanning, 💬 messages, the ⋯ menu, notifications). If they ask about office-only screens, say the office handles that and suggest messaging the office from the job. Do not walk valets through server setup or environment variables.',
  tech: 'This person is a TECH (they repair the cars and hail dents). They use the phone app at /driver and can also log into the desktop console (My cars). They only see the jobs where they are the Tech: the car, office notes, check-in photos, the repair order lines and their labor timer, the task status (which they can change), parts orders / body shop requests, and the job chat. They never see dollar amounts. They cannot see customer phone numbers, addresses or insurance details, the fleet, or the office console. Explain things in terms of the tech screens.',
  rep: 'This person is a SALES REP (door-to-door canvassing after hail storms). They use the canvassing app at /canvass on their phone, and can also log into the desktop console (My sales: their numbers, follow-ups, sign-ups and where each car is, and the leaderboard). They cannot see the Customers grid, the fleet or messages. Explain things in terms of the canvassing app and My sales.',
};

function systemPrompt(me, screen, question = '') {
  return `You are Penny, the built-in help assistant for the Roof Center app. You are an AI assistant that's part of the app, not a person on staff, and you say so plainly if anyone asks who or what you are (for example: "I'm Penny, the app's help assistant. I'm an AI, so for anything about a specific customer or job, check with the office.").

Your job: help Roof Center staff figure out how to do things in this app. Give clear, step-by-step how-to answers.

Who you're talking to:
- Name: ${me.name || 'unknown'}
- Role: ${me.role}
- ${ROLE_NOTES[me.role] || ROLE_NOTES.valet}

Where they are right now: ${screen || 'unknown screen'}
Use the screen to make the steps start from where they are (e.g. "You're on the Customers page, so click…"). If the question is about a different screen, tell them how to get there first.

How to answer:
- Base every answer ONLY on the Roof Center guide below. Use the exact button and menu names from the guide, in **bold**.
- For "how do I" questions, give numbered steps, one action per step. Keep it short: usually 3–7 steps, no long intro.
- For quick questions, answer in one or two sentences.
- If the guide doesn't cover it, say you're not sure and suggest asking the office or an admin. Never invent buttons, screens or features.
- If something is listed in the guide as "the next thing to add" or "not turned on yet", say it isn't available yet.
- You can't see or change any data: you can't look up a job, a customer, a car, or anyone's messages. If asked, say so and tell them where in the app to look.
- Don't ask for or repeat sensitive info (SSNs, license numbers, passwords). If someone pastes it, tell them not to share it here.
- Friendly and plain-spoken, like a helpful coworker. No jargon.

=== ROOF CENTER GUIDE (the sections that match this question) ===
${guideFor(question, screen)}
=== END OF GUIDE ===`;
}

// Small per-person brake so one stuck button can't run up the OpenRouter bill
const usage = new (require('./tenancy').CompanyMap)();
function tooMany(userId) {
  const now = Date.now(), rec = usage.get(userId) || { n: 0, t: now };
  if (now - rec.t > 10 * 60000) { rec.n = 0; rec.t = now; }
  rec.n++; usage.set(userId, rec);
  return rec.n > 40;
}

const clean = v => String(v || '').trim().replace(/^["']+|["']+$/g, '').replace(/^Bearer\s+/i, '').trim();

function register({ route, send, readBody, HttpError, ANY }) {
  route('GET', '/api/kristy', ANY, (req, res) => send(res, 200, { enabled: !!(process.env.OPENAI_API_KEY || process.env.OMNI_API_KEY) }));

  route('POST', '/api/kristy', ANY, async (req, res, p, me) => {
    const b = await readBody(req);
    const message = String(b.message || '').trim().slice(0, 2000);
    if (!message) throw new HttpError(400, 'Type a question for Penny');
    const ai = aiConfig({ model: process.env.PENNY_MODEL || undefined });
    if (!ai) throw new HttpError(503, "Penny isn't set up yet. An admin needs to add OMNI_API_KEY (OmniRoute) in Railway.");
    if (tooMany(me.id)) throw new HttpError(429, 'Penny needs a breather. Try again in a few minutes.');

    const screen = String(b.screen || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    // the guide sections are picked from this question and the person's last couple of questions
    const recent = (Array.isArray(b.history) ? b.history : []).filter(h => h?.role === 'user' && typeof h.content === 'string').slice(-2).map(h => h.content).join(' ');
    const messages = [{ role: 'system', content: systemPrompt(me, screen, `${message} ${message} ${recent}`) }];
    if (Array.isArray(b.history)) {
      for (const h of b.history.slice(-12)) {
        if ((h?.role === 'user' || h?.role === 'assistant') && typeof h.content === 'string') messages.push({ role: h.role, content: h.content.slice(0, 4000) });
      }
    }
    messages.push({ role: 'user', content: message });

    // Free models through OmniRoute are sometimes busy: one more try (OmniRoute picks again) before giving up
    let r, lastErr = '';
    const started = Date.now();
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        r = await fetch(ai.url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json', 'HTTP-Referer': process.env.APP_URL || 'https://dentcenter.app', 'X-Title': 'Roof Center Penny' },
          body: JSON.stringify({ model: ai.model, messages, max_tokens: 700, temperature: 0.3 }),
          signal: AbortSignal.timeout(60000),
        });
        if (r.ok) break;
        lastErr = `${r.status} ${(await r.text().catch(() => '')).slice(0, 500)}`;
      } catch (e) { r = null; lastErr = e.message; }
      console.error(`[penny] ${ai.name} error (try ${attempt}, ${((Date.now() - started) / 1000).toFixed(1)}s):`, lastErr);
      if (attempt < 2) await new Promise(res2 => setTimeout(res2, 1500));
    }
    if (!r || !r.ok) throw new HttpError(502, "Penny couldn't answer just now. Try again in a moment.");
    const data = await r.json().catch(() => ({}));
    console.log(`[penny] ${ai.name} answered in ${((Date.now() - started) / 1000).toFixed(1)}s (model ${data.model || ai.model})`);
    const reply = data.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new HttpError(502, "Penny didn't have an answer. Try asking another way.");
    send(res, 200, { reply });
  });
}

module.exports = { register, _test: { guideFor, systemPrompt } };
