// Hiring: sales rep applications from the website.
//  1. An applicant fills in the short info sheet on /careers (the job ad links there).
//  2. The server saves them and emails them a private link to the longer questionnaire (/apply?t=…).
//  3. They answer the questions, upload a resume and a short video (or paste a video link) and submit.
//  4. Everything is emailed to the office (HIRING_EMAIL, default service@dentcenterphoenix.com):
//     the answers in the email, the resume attached, the video attached when it's small enough, otherwise a download link.
// Nothing public here needs a login; each questionnaire is reached only by its random token.
const crypto = require('node:crypto');

const HIRING_EMAIL = () => process.env.HIRING_EMAIL || 'service@dentcenterphoenix.com';
const SITE_URL = () => (process.env.SITE_URL || 'https://dentcenterphoenix.com').replace(/\/+$/, '');
const VIDEO_MAX_MB = () => Math.max(5, Number(process.env.APPLY_VIDEO_MAX_MB) || 50); // Supabase's free plan caps one file at 50 MB
const RESUME_MAX_MB = 10;
const ATTACH_VIDEO_MAX = 18 * 1024 * 1024; // larger videos go as a link (email providers cap a message at ~40 MB)

const HEARD_FROM = ['Facebook', 'Instagram', 'TikTok', 'Indeed', 'Craigslist', 'LinkedIn', 'Friend or referral', 'Other'];
const EXPERIENCE = ['None', 'Less than 1 year', '1–3 years', '3+ years'];

// The questionnaire. Same list drives the page and the email to the office.
const QUESTIONS = [
  { id: 'experience', label: 'Tell us about your sales experience, especially any door-to-door or outside sales.', type: 'long', required: true },
  { id: 'why', label: 'Why do you want a commission-based, door-to-door sales job?', type: 'long', required: true },
  { id: 'objection', label: 'A homeowner opens the door and says "I\'m not interested." What do you say next?', type: 'long', required: true },
  { id: 'doors', label: 'How many doors would you be willing to knock in a day?', type: 'short', required: true },
  { id: 'vehicle', label: 'Do you have a reliable vehicle, a valid driver\'s license and car insurance?', type: 'choice', options: ['Yes', 'No'], required: true },
  { id: 'heat', label: 'Can you work outside in the Oklahoma heat and cold, including weekends after a storm?', type: 'choice', options: ['Yes', 'No', 'Some weekends'], required: true },
  { id: 'travel', label: 'Would you travel to other cities to follow hail storms?', type: 'choice', options: ['Yes', 'No', 'Maybe'], required: true },
  { id: 'goal', label: 'What do you want to earn in your first year?', type: 'short', required: false },
  { id: 'start', label: 'When can you start?', type: 'short', required: true },
  { id: 'other', label: 'Anything else you want us to know?', type: 'long', required: false },
];
const VIDEO_PROMPT = 'In 2 minutes or less, tell us why you\'d be a great door-to-door salesman for The Roof Center.';

const RESUME_TYPES = { 'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'text/plain': 'txt' };
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/x-m4v': 'm4v' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const text = (x, max) => { const s = String(x ?? '').replace(/\r/g, '').trim(); return s ? s.slice(0, max) : ''; };

// Validates the info sheet. Throws a message string the page can show.
function cleanInfo(b) {
  const out = {
    first_name: text(b.first_name, 60), last_name: text(b.last_name, 60),
    phone: text(b.phone, 30), email: text(b.email, 200).toLowerCase(),
    city: text(b.city, 80), heard_from: HEARD_FROM.includes(b.heard_from) ? b.heard_from : '',
    experience: EXPERIENCE.includes(b.experience) ? b.experience : '',
  };
  if (!out.first_name || !out.last_name) throw 'Please enter your first and last name.';
  if (out.phone.replace(/\D/g, '').length < 10) throw 'Please enter a phone number with area code.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) throw 'Please enter a valid email address — that\'s where we send the questionnaire.';
  return out;
}

// Validates the questionnaire answers. Throws a message string.
function cleanAnswers(b) {
  const a = {};
  for (const q of QUESTIONS) {
    let v = text(b?.[q.id], q.type === 'long' ? 3000 : 200);
    if (q.type === 'choice' && v && !q.options.includes(v)) v = '';
    if (q.required && !v) throw `Please answer: ${q.label}`;
    a[q.id] = v;
  }
  return a;
}
const cleanLink = x => { const s = text(x, 500); if (!s) return ''; try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };

module.exports = function hiring({ db, route, send, readBody, readRaw, HttpError, storage, sendEmail, STAFF, clientIp, consoleUrl }) {
  db.exec(`
CREATE TABLE IF NOT EXISTS hiring_applicants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  token         TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL,
  first_name    TEXT, last_name TEXT, phone TEXT, email TEXT, city TEXT, heard_from TEXT, experience TEXT,
  status        TEXT NOT NULL DEFAULT 'new',   -- new | sent | submitted
  sent_at       TEXT, email_error TEXT,
  submitted_at  TEXT, answers TEXT,
  resume_key    TEXT, resume_name TEXT, resume_mime TEXT,
  video_key     TEXT, video_name TEXT, video_mime TEXT, video_size INTEGER, video_link TEXT,
  ip            TEXT
);`);

  // A few applications per address per hour, so the form can't be used to spam inboxes
  const hits = new Map();
  const tooMany = (ip, max) => {
    const now = Date.now(), h = hits.get(ip);
    if (!h || now - h.t > 3600_000) { hits.set(ip, { t: now, n: 1 }); if (hits.size > 5000) hits.clear(); return false; }
    return ++h.n > max;
  };

  const byToken = t => {
    if (!/^[a-f0-9]{32}$/.test(t || '')) return null;
    return db.prepare('SELECT * FROM hiring_applicants WHERE token = ?').get(t) || null;
  };
  const fullName = a => `${a.first_name} ${a.last_name}`.trim();

  // Where the questionnaire link points: the website, or the /site/ preview on the console's address when the info sheet was sent from there
  function questionnaireUrl(req, token) {
    const ref = String(req.headers.referer || '');
    let base = SITE_URL() + '/';
    try {
      const u = new URL(ref);
      if (u.pathname.startsWith('/site/') && u.origin === consoleUrl()) base = u.origin + '/site/';
      else { const city = Object.values(require('./website').CITIES).find(c => c.hosts().includes(u.hostname.toLowerCase())); if (city) base = city.url() + '/'; } // sent from dentcenterokc.com → link there
    } catch {}
    return `${base}apply?t=${token}`;
  }

  async function sendQuestionnaire(a, link) {
    const subject = 'Next step: your Roof Center sales rep questionnaire';
    const body = `Hi ${a.first_name},\n\nThanks for your interest in the door-to-door sales rep job with The Roof Center in the Oklahoma City area.\n\nThe next step is a short questionnaire. You'll also upload your resume and a quick video (2 minutes or less) telling us why you'd be a great fit. It takes about 10 minutes:\n\n${link}\n\nYou can open the link on your phone and record the video right there.\n\nQuestions? Call or text 1-800-87-DENTS or reply to this email.\n\nThe Roof Center`;
    const html = `<p>Hi ${esc(a.first_name)},</p><p>Thanks for your interest in the door-to-door sales rep job with The Roof Center in the Oklahoma City area.</p>
<p>The next step is a short questionnaire. You'll also upload your resume and a quick video (2 minutes or less) telling us why you'd be a great fit. It takes about 10 minutes.</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#F2A900;color:#17191C;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600">Open the questionnaire</a></p>
<p style="color:#5A6170">Or copy this link: ${esc(link)}</p><p>You can open the link on your phone and record the video right there.</p>
<p>Questions? Call or text 1-800-87-DENTS or reply to this email.</p><p>The Roof Center</p>`;
    return sendEmail({ to: a.email, subject, text: body, html });
  }

  // ---------- public: the info sheet ----------
  route('POST', '/api/public/careers/apply', null, async (req, res) => {
    const b = await readBody(req);
    if (b.website) return send(res, 200, { ok: true }); // honeypot: bots fill the hidden field
    if (tooMany(clientIp(req), 5)) throw new HttpError(429, 'Too many applications from this connection. Please try again later or call 1-800-87-DENTS.');
    let info;
    try { info = cleanInfo(b); } catch (msg) { if (typeof msg === 'string') throw new HttpError(400, msg); throw msg; }
    const token = crypto.randomBytes(16).toString('hex'), now = new Date().toISOString();
    const r = db.prepare(`INSERT INTO hiring_applicants (token, created_at, first_name, last_name, phone, email, city, heard_from, experience, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(token, now, info.first_name, info.last_name, info.phone, info.email, info.city, info.heard_from, info.experience, clientIp(req));
    const a = { ...info, id: Number(r.lastInsertRowid) };
    const link = questionnaireUrl(req, token);
    try {
      await sendQuestionnaire(a, link);
      db.prepare("UPDATE hiring_applicants SET status = 'sent', sent_at = ? WHERE id = ?").run(new Date().toISOString(), a.id);
    } catch (e) {
      console.error('[hiring] questionnaire email failed:', e.message);
      db.prepare('UPDATE hiring_applicants SET email_error = ? WHERE id = ?').run(String(e.message).slice(0, 500), a.id);
    }
    // Heads-up to the office, so an applicant who never finishes isn't lost
    sendEmail({ to: HIRING_EMAIL(), subject: `New sales rep applicant: ${fullName(a)}`,
      text: `${fullName(a)} filled out the info sheet. The questionnaire was emailed to them; you'll get another email when they send it back.\n\nPhone: ${a.phone}\nEmail: ${a.email}\nArea: ${a.city || '—'}\nSales experience: ${a.experience || '—'}\nHeard about us: ${a.heard_from || '—'}`,
      html: `<p><b>${esc(fullName(a))}</b> filled out the info sheet. The questionnaire was emailed to them; you'll get another email when they send it back.</p>
<table cellpadding="4">${[['Phone', a.phone], ['Email', a.email], ['Area', a.city], ['Sales experience', a.experience], ['Heard about us', a.heard_from]].map(([k, v]) => `<tr><td style="color:#5A6170">${k}</td><td>${esc(v || '—')}</td></tr>`).join('')}</table>`,
    }).catch(e => console.error('[hiring] office notice failed:', e.message));
    send(res, 200, { ok: true, first_name: a.first_name });
  });

  // ---------- public: the questionnaire ----------
  const TOKEN = '(?<token>[a-f0-9]{32})';
  route('GET', `/api/public/careers/q/${TOKEN}`, null, (req, res, p) => {
    const a = byToken(p.token);
    if (!a) throw new HttpError(404, 'This questionnaire link isn\'t valid. Check the link in your email, or call 1-800-87-DENTS.');
    send(res, 200, {
      first_name: a.first_name, submitted: a.status === 'submitted', questions: QUESTIONS, video_prompt: VIDEO_PROMPT,
      video_max_mb: VIDEO_MAX_MB(), resume_max_mb: RESUME_MAX_MB,
      resume: a.resume_key ? a.resume_name : null, video: a.video_key ? a.video_name : null,
    });
  });

  // Raw file upload: ?kind=resume|video&name=<file name>, body = the file, Content-Type = its type
  route('POST', `/api/public/careers/q/${TOKEN}/file`, null, async (req, res, p, me, url) => {
    const a = byToken(p.token);
    if (!a) throw new HttpError(404, 'This questionnaire link isn\'t valid.');
    if (a.status === 'submitted') throw new HttpError(409, 'This questionnaire was already sent in.');
    if (tooMany('up:' + p.token, 30)) throw new HttpError(429, 'Too many uploads. Please wait a bit and try again.');
    const kind = url.searchParams.get('kind');
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const name = text(url.searchParams.get('name'), 120).replace(/[^\w .()-]/g, '_') || kind;
    const declared = Number(req.headers['content-length']) || 0; // refuse big files before reading them, so the page gets the message
    if (kind === 'video' && declared > VIDEO_MAX_MB() * 1024 * 1024) throw new HttpError(413, `That video is over ${VIDEO_MAX_MB()} MB. Record a shorter one, or upload it to YouTube or Google Drive and paste the link instead.`);
    if (kind === 'resume' && declared > RESUME_MAX_MB * 1024 * 1024) throw new HttpError(413, `That file is over ${RESUME_MAX_MB} MB.`);
    if (kind === 'resume') {
      const ext = RESUME_TYPES[mime];
      if (!ext) throw new HttpError(415, 'Please upload your resume as a PDF, Word document or photo.');
      const buf = await readRaw(req, RESUME_MAX_MB * 1024 * 1024);
      if (!buf.length) throw new HttpError(400, 'That file is empty.');
      const key = `hiring/${a.id}/resume.${ext}`;
      await storage.put(key, buf, mime);
      db.prepare('UPDATE hiring_applicants SET resume_key = ?, resume_name = ?, resume_mime = ? WHERE id = ?').run(key, name, mime, a.id);
      return send(res, 200, { ok: true, name });
    }
    if (kind === 'video') {
      const ext = VIDEO_TYPES[mime];
      if (!ext) throw new HttpError(415, 'Please upload the video as an MP4, MOV or WebM file.');
      let buf;
      try { buf = await readRaw(req, VIDEO_MAX_MB() * 1024 * 1024); }
      catch (e) { if (e.status === 413) throw new HttpError(413, `That video is over ${VIDEO_MAX_MB()} MB. Record a shorter one, or upload it to YouTube or Google Drive and paste the link instead.`); throw e; }
      if (!buf.length) throw new HttpError(400, 'That file is empty.');
      const key = `hiring/${a.id}/video.${ext}`;
      await storage.put(key, buf, mime);
      db.prepare('UPDATE hiring_applicants SET video_key = ?, video_name = ?, video_mime = ?, video_size = ? WHERE id = ?').run(key, name, mime, buf.length, a.id);
      return send(res, 200, { ok: true, name });
    }
    throw new HttpError(400, 'Unknown upload');
  });

  route('POST', `/api/public/careers/q/${TOKEN}/submit`, null, async (req, res, p) => {
    let a = byToken(p.token);
    if (!a) throw new HttpError(404, 'This questionnaire link isn\'t valid.');
    if (a.status === 'submitted') throw new HttpError(409, 'This questionnaire was already sent in. Thank you!');
    const b = await readBody(req);
    let answers;
    try { answers = cleanAnswers(b.answers); } catch (msg) { if (typeof msg === 'string') throw new HttpError(400, msg); throw msg; }
    const link = cleanLink(b.video_link);
    if (!a.resume_key) throw new HttpError(400, 'Please upload your resume.');
    if (!a.video_key && !link) throw new HttpError(400, 'Please upload your video or paste a link to it.');
    db.prepare("UPDATE hiring_applicants SET status = 'submitted', submitted_at = ?, answers = ?, video_link = ? WHERE id = ?")
      .run(new Date().toISOString(), JSON.stringify(answers), link || null, a.id);
    a = db.prepare('SELECT * FROM hiring_applicants WHERE id = ?').get(a.id);
    try { await emailOffice(a, answers); }
    catch (e) { console.error('[hiring] office email failed:', e.message); db.prepare('UPDATE hiring_applicants SET email_error = ? WHERE id = ?').run(String(e.message).slice(0, 500), a.id); }
    send(res, 200, { ok: true });
  });

  // The completed application, to the office
  async function emailOffice(a, answers) {
    const attachments = [];
    const resume = await storage.get(a.resume_key);
    attachments.push({ filename: `Resume - ${fullName(a)}.${a.resume_key.split('.').pop()}`, content: resume, type: a.resume_mime });
    let videoLine = '', videoHtml = '';
    if (a.video_key) {
      const dl = `${consoleUrl()}/api/hiring/applicants/${a.id}/video`;
      if (a.video_size && a.video_size <= ATTACH_VIDEO_MAX) {
        attachments.push({ filename: `Video - ${fullName(a)}.${a.video_key.split('.').pop()}`, content: await storage.get(a.video_key), type: a.video_mime });
        videoLine = 'Video: attached';
        videoHtml = 'Attached to this email';
      } else {
        videoLine = `Video (log in to the Roof Center console to download): ${dl}`;
        videoHtml = `<a href="${esc(dl)}">Download the video</a> (you'll need to be logged in to the Roof Center console)`;
      }
    }
    if (a.video_link) { videoLine += (videoLine ? '\n' : '') + `Video link: ${a.video_link}`; videoHtml += (videoHtml ? '<br>' : '') + `<a href="${esc(a.video_link)}">${esc(a.video_link)}</a>`; }
    const info = [['Phone', a.phone], ['Email', a.email], ['Area', a.city], ['Sales experience', a.experience], ['Heard about us', a.heard_from]];
    const textBody = `${fullName(a)} sent back the sales rep questionnaire.\n\n${info.map(([k, v]) => `${k}: ${v || '—'}`).join('\n')}\n\n`
      + QUESTIONS.map(q => `${q.label}\n${answers[q.id] || '—'}`).join('\n\n') + `\n\n${videoLine}\nResume: attached\n`;
    const html = `<p><b>${esc(fullName(a))}</b> sent back the sales rep questionnaire.</p>
<table cellpadding="4">${info.map(([k, v]) => `<tr><td style="color:#5A6170">${k}</td><td>${esc(v || '—')}</td></tr>`).join('')}</table>
${QUESTIONS.map(q => `<p style="margin:16px 0 4px;color:#5A6170">${esc(q.label)}</p><p style="margin:0;white-space:pre-wrap">${esc(answers[q.id] || '—')}</p>`).join('')}
<p style="margin:16px 0 4px;color:#5A6170">Video</p><p style="margin:0">${videoHtml}</p>
<p style="margin:16px 0 4px;color:#5A6170">Resume</p><p style="margin:0">Attached to this email</p>`;
    return sendEmail({ to: HIRING_EMAIL(), subject: `Sales rep application: ${fullName(a)}`, text: textBody, html, attachments });
  }

  // ---------- office: applicants and their files (login required) ----------
  route('GET', '/api/hiring/applicants', STAFF, (req, res) => {
    const rows = db.prepare('SELECT id, created_at, first_name, last_name, phone, email, city, heard_from, experience, status, sent_at, submitted_at, answers, resume_name, video_name, video_link, email_error FROM hiring_applicants ORDER BY id DESC LIMIT 500').all();
    send(res, 200, rows.map(r => ({ ...r, answers: r.answers ? JSON.parse(r.answers) : null })));
  });
  const fileRoute = kind => route('GET', `/api/hiring/applicants/:id/${kind}`, STAFF, async (req, res, p) => {
    const a = db.prepare('SELECT * FROM hiring_applicants WHERE id = ?').get(Number(p.id));
    const key = a?.[kind + '_key'];
    if (!key) throw new HttpError(404, 'No file');
    const filename = `${kind === 'video' ? 'Video' : 'Resume'} - ${fullName(a)}.${key.split('.').pop()}`.replace(/["\\]/g, '');
    send(res, 200, await storage.get(key), { 'Content-Type': a[kind + '_mime'] || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, max-age=3600' });
  });
  fileRoute('resume'); fileRoute('video');

  return { QUESTIONS };
};
module.exports.cleanInfo = cleanInfo;
module.exports.cleanAnswers = cleanAnswers;
module.exports.QUESTIONS = QUESTIONS;
module.exports.HEARD_FROM = HEARD_FROM;
module.exports.EXPERIENCE = EXPERIENCE;
