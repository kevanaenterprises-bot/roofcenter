// Two kinds of public website, no login needed:
//
//   Roof Center's own site — sells the software to roofing companies: features, how a job flows, $799/month, FAQ and
//     a "get a demo" form (emailed to the platform owner and kept on the Companies page). Served at the root of the
//     domains in ROOFCENTER_SITE_HOSTS (e.g. roofcenter.com), and on any address under /site/ as a preview.
//
//   Each roofing company's site — for its homeowners: the company's own name, logo, phone, service area, headline and
//     photo from its Company profile and Settings → Website; services, how an insurance claim works, roofing articles,
//     and a "free roof inspection" form that puts a LEAD on the company's Customers list and tells the office.
//     Served at /w/<company id>/ on Roof Center's address, and at the company's own domain once it points here
//     (Settings → Website → your own domain; the platform owner adds that domain to the Railway service).
//
// Pages are built here from the shared stylesheet public/site/site.css; the articles are Markdown files in
// public/site/blog/ with {{company}}, {{phone}}, {{area}} and {{city}} filled in for each company. Static files
// (stylesheet, Roof Center logos) are served from /site-assets/ on every address.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SITE_DIR = path.join(__dirname, '..', 'public', 'site');
const BLOG_DIR = path.join(SITE_DIR, 'blog');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
const PRICE = () => Math.round((Number(process.env.ROOFCENTER_PRICE_CENTS) || 79900) / 100);
const TRIAL = () => Number(process.env.ROOFCENTER_TRIAL_DAYS ?? 30);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hostOf = req => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
const listEnv = v => String(v || '').split(',').map(s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
const productHosts = () => listEnv(process.env.ROOFCENTER_SITE_HOSTS);
const telOf = phone => { const d = String(phone || '').replace(/\D/g, ''); return d.length === 10 ? '+1' + d : d.length === 11 && d[0] === '1' ? '+' + d : d ? '+' + d : ''; };

// ---------- Markdown for the articles ----------
function inline(t) {
  return esc(t)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => /^(https?:\/\/|\/|#|[a-z0-9-]+(\?|#|$)|tel:|sms:|mailto:)/i.test(href) ? `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener"' : ''}>${label}</a>` : label)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
function markdown(md) {
  const out = [], lines = md.replace(/\r/g, '').split('\n');
  let para = [], list = null;
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
    if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; }
  };
  for (const raw of lines) {
    const line = raw.trimEnd(); let m;
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{2,3})\s+(.*)$/))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`); continue; }
    if ((m = line.match(/^(-|\d+\.)\s+(.*)$/))) { const tag = m[1] === '-' ? 'ul' : 'ol'; if (para.length || (list && list.tag !== tag)) flush(); list ??= { tag, items: [] }; list.items.push(m[2]); continue; }
    if (list && /^\s{2,}\S/.test(raw)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
    if (list) flush();
    para.push(line.trim());
  }
  flush();
  return out.join('\n');
}
function readPosts() {
  let files = [];
  try { files = fs.readdirSync(BLOG_DIR).filter(f => /^[a-z0-9-]+\.md$/.test(f)); } catch {}
  return files.map(f => {
    const text = fs.readFileSync(path.join(BLOG_DIR, f), 'utf8').replace(/\r/g, '');
    const fm = text.match(/^---\n([\s\S]*?)\n---\n?/), meta = {};
    if (fm) for (const l of fm[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    const body = fm ? text.slice(fm[0].length) : text;
    return { slug: f.slice(0, -3), title: meta.title || f, description: meta.description || '', tag: meta.tag || 'Roofing', order: Number(meta.order) || 99, body,
      minutes: Math.max(1, Math.round(body.split(/\s+/).length / 220)) };
  }).sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}
// {{company}}, {{phone}}, {{area}}, {{city}} in an article → this company's
const fillTokens = (text, t) => text.replace(/\{\{([a-z_]+)\}\}/g, (m, k) => k in t ? t[k] : m);

// ---------- page shell ----------
const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%2317191C'/%3E%3Cpath d='M4 13 12 6l8 7' fill='none' stroke='%23F2A900' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";
function page({ title, description, canonical, noindex, body, base = '/', jsonld, favicon = ICON }) {
  return `<!doctype html>
<html lang="en">
<head>
<base href="${esc(base)}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">\n<meta property="og:url" content="${esc(canonical)}">` : ''}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&amp;family=Barlow:wght@400;500;600;700&amp;display=swap">
<link rel="stylesheet" href="/site-assets/site.css">
<link rel="icon" href="${favicon}">
${(jsonld || []).map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
${body}
<script>
// Forms on these pages post JSON and show the answer in place
document.querySelectorAll('form[data-post]').forEach(f => f.addEventListener('submit', async e => {
  e.preventDefault();
  const msg = f.querySelector('.form-msg'), btn = f.querySelector('button[type=submit]');
  const data = Object.fromEntries(new FormData(f)); data.t = Math.round((Date.now() - (window.__t0 || 0)) / 1000);
  btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Sending…';
  try {
    const r = await fetch(f.dataset.post, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Please call us instead.');
    f.reset(); msg.className = 'form-msg ok'; msg.textContent = j.message || 'Thanks — we got it.';
  } catch (err) { msg.className = 'form-msg err'; msg.textContent = err.message; }
  btn.disabled = false;
}));
window.__t0 = Date.now();
</script>
</body>
</html>`;
}

// ================= Roof Center's own site =================
const FEATURES = [
  ['🗺️', 'Canvassing app with storm maps', 'Reps see where hail fell, drop pins at every door, sign homeowners on the phone with a signature and GPS stamp, and send letters when nobody is home. Leaderboards and daily door counts keep the team honest.'],
  ['📱', 'Measure with Hover from the driveway', 'One tap sends a Hover scan to the rep\'s phone. When the 3D model is done, squares, pitch and every ridge, valley and eave land on the job by themselves.'],
  ['📦', 'Material calculator and proposals', 'Measurements become an order list — bundles with waste, starter, ridge cap, drip edge, ice & water, underlayment — and good / better / best prices at your margin, then a branded proposal in one click.'],
  ['🧾', 'Xactimate and Symbility, read for you', 'Drop the adjuster\'s estimate on a job and the claim, adjuster, RCV, ACV, depreciation and line items fill in. Each supplement shows what changed and marks the waiting supplement approved.'],
  ['🔨', 'A crew app in English and Spanish', 'Crews see their jobs with the address, roof details and directions, clock their time, tick the QC list and take finish photos with the live camera. Pay them per square, by job split or hourly.'],
  ['💵', 'The money side, tracked', 'Checks received, mortgage company checks from endorsed to released, job costs, material returns, rep commissions and QuickBooks — so you know what every job made.'],
  ['📋', 'Paperwork that doesn\'t slip', 'Permits, lien waivers, sub insurance expiry, warranties, certificates of completion and service tickets, each with a list of what\'s still open across every job.'],
  ['🌐', 'Your own website, included', 'A homeowner website with your name, logo and phone, roofing articles, and a free-inspection form that drops a lead straight onto your Customers list.'],
];
const FAQ = [
  ['Who is Roof Center for?', 'Roofing companies that do storm restoration and insurance work — the door knocking, the claim, the build and the money. It works for retail jobs too.'],
  ['How many users can I add?', 'As many as you like: office staff, sales reps, crews and inspectors. The price doesn\'t change.'],
  ['Do I need EagleView or Hover?', 'No. You can type measurements in. If you use Hover, Roof Center connects to your Hover account and Hover bills you for each scan as usual. EagleView, GAF QuickMeasure, RoofSnap and Roofr PDFs are read when you upload them.'],
  ['Does it work with Xactimate?', 'Roof Center reads the Xactimate and Symbility estimate PDFs the adjuster sends you. It doesn\'t replace Xactimate for writing your own estimates.'],
  ['Can my crews use it in Spanish?', 'Yes. The crew app switches between English and Spanish with one tap, per person.'],
  ['Is there a contract?', `No. It's month to month. The first ${TRIAL() || 30} days are free; cancel any time from Billing.`],
  ['Can I get my data out?', 'Yes. An admin can download every record as a spreadsheet, or a full backup, whenever they want.'],
];
function productHeader() {
  return `<a class="skip" href="#main">Skip to content</a>
<div class="util"><div class="wrap"><span>Built for storm restoration roofing companies</span><a class="util-phone" href="__LOGIN__">Log in →</a></div></div>
<header class="top"><div class="wrap">
  <a class="brand" href="./" aria-label="Roof Center, home"><img class="logo" src="/site-assets/logo.png" alt="Roof Center" width="168" height="48"></a>
  <nav class="nav" aria-label="Main"><a href="#features">Features</a><a href="#flow">How it works</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a></nav>
  <div class="top-cta"><a class="btn btn-primary btn-sm" href="#demo">Get a demo</a></div>
</div></header>`;
}
function productHome() {
  return `${productHeader()}
<main id="main">
<section class="dark rc-hero"><div class="wrap rc-hero-inner">
  <p class="eyebrow">Roofing CRM · Storm restoration</p>
  <h1 class="h1">Run the whole roofing company from one place.</h1>
  <p class="lead">Door knocking, Hover measurements, Xactimate estimates, supplements, crews, checks and commissions — built for storm restoration roofers, not bent into shape from something else.</p>
  <div class="row-btns"><a class="btn btn-primary btn-lg" href="#demo">Get a demo</a><a class="btn btn-ghost-dark btn-lg" href="#features">See what it does</a></div>
  <ul class="proof"><li><b>${TRIAL() || 30} days</b> free</li><li><b>Unlimited</b> users</li><li><b>$${PRICE()}</b> a month, all in</li><li><b>English &amp;</b> Spanish crew app</li></ul>
</div></section>

<section class="sec" id="features" aria-labelledby="f-h"><div class="wrap">
  <div class="sec-head"><h2 id="f-h" class="h2">Everything a storm job touches</h2><p class="lead" style="color:var(--text-2)">From the first knock to the last depreciation check, every piece lives on the job — so nothing falls between the sales team, the office and the crews.</p></div>
  <div class="rc-features">${FEATURES.map(([icon, h, p]) => `<div class="rc-feature"><div class="rc-ic" aria-hidden="true">${icon}</div><h3 class="h3">${esc(h)}</h3><p>${esc(p)}</p></div>`).join('')}</div>
</div></section>

<section class="sec tint" id="flow" aria-labelledby="w-h"><div class="wrap">
  <div class="sec-head"><h2 id="w-h" class="h2">How a job moves through Roof Center</h2></div>
  <ol class="rc-steps">
    <li><b>Knock</b><span>The rep finds the hail on the map, knocks, and signs the homeowner on the phone.</span></li>
    <li><b>Measure</b><span>A Hover scan or report fills in the roof. The calculator prices it.</span></li>
    <li><b>Claim</b><span>The adjuster's estimate is read in; supplements and mortgage checks are tracked.</span></li>
    <li><b>Build</b><span>Materials, dumpster and permit are scheduled; the crew gets the job on their phone.</span></li>
    <li><b>Get paid</b><span>Checks, depreciation and costs come in; crews and reps are paid from the numbers.</span></li>
  </ol>
</div></section>

<section class="sec" id="pricing" aria-labelledby="p-h"><div class="wrap rc-pricing">
  <div><h2 id="p-h" class="h2">One price. Everyone on the team.</h2>
    <p class="lead" style="color:var(--text-2);margin-top:12px">No per-user fees, no setup fee, no contract. Your first ${TRIAL() || 30} days are free.</p></div>
  <div class="rc-price-card">
    <div class="rc-price"><span class="rc-amt">$${PRICE()}</span><span class="rc-per">/ month</span></div>
    <ul class="checks">${['Unlimited office, sales and crew users', 'Canvassing app, crew app and office console', 'Hover connection and the material calculator', 'Xactimate & Symbility estimate reading', 'Your own homeowner website', 'Daily backups, download your data any time'].map(x => `<li><span>${esc(x)}</span></li>`).join('')}</ul>
    <a class="btn btn-primary btn-lg" href="#demo" style="width:100%">Get a demo</a>
    <p class="muted small" style="margin-top:10px">Hover, EagleView and other measurement services bill you for their reports as usual.</p>
  </div>
</div></section>

<section class="sec tint" id="faq" aria-labelledby="q-h"><div class="wrap">
  <div class="sec-head"><h2 id="q-h" class="h2">Questions roofers ask</h2></div>
  <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
</div></section>

<section class="sec dark" id="demo" aria-labelledby="d-h"><div class="wrap rc-demo">
  <div><h2 id="d-h" class="h2" style="color:#fff">See it with your own jobs</h2>
    <p class="lead" style="margin-top:12px">Tell us a little about your company and we'll set up a walkthrough — usually within a day.</p></div>
  <form class="form-box" data-post="/api/public/demo" autocomplete="on">
    <div class="fld"><label for="d-name">Your name *</label><input id="d-name" name="name" required maxlength="80" autocomplete="name"></div>
    <div class="fld"><label for="d-co">Company *</label><input id="d-co" name="company" required maxlength="120" autocomplete="organization"></div>
    <div class="fld"><label for="d-phone">Phone *</label><input id="d-phone" name="phone" required type="tel" maxlength="30" autocomplete="tel"></div>
    <div class="fld"><label for="d-email">Email *</label><input id="d-email" name="email" required type="email" maxlength="120" autocomplete="email"></div>
    <div class="fld"><label for="d-size">How many people on the team?</label><select id="d-size" name="size"><option value="">—</option><option>1–5</option><option>6–15</option><option>16–40</option><option>40+</option></select></div>
    <div class="fld"><label for="d-msg">Anything we should know?</label><textarea id="d-msg" name="message" rows="3" maxlength="2000" placeholder="e.g. we run 4 crews and 10 reps in Texas and Oklahoma"></textarea></div>
    <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <button type="submit" class="btn btn-primary btn-lg">Request a demo</button>
    <p class="form-msg" role="status" aria-live="polite"></p>
  </form>
</div></section>
</main>
<footer class="foot"><div class="wrap">
  <div class="foot-main"><img src="/site-assets/logo-light.png" alt="Roof Center" width="140" height="40" class="foot-logo"><p>The roofing CRM for storm restoration companies.</p></div>
  <nav class="foot-col" aria-label="Pages"><h2>Roof Center</h2><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href="#demo">Get a demo</a><a href="__LOGIN__">Log in</a></nav>
  <p class="foot-legal">© ${new Date().getFullYear()} Roof Center</p>
</div></footer>`;
}

// ================= a roofing company's site =================
const SERVICES = [
  ['Roof replacement', 'Tear-off to the deck, new underlayment, flashing and ventilation, and the shingle line you choose — usually done in a day or two.'],
  ['Storm & hail damage', 'We document the damage, meet your adjuster on the roof, and make sure everything the storm damaged is on the claim.'],
  ['Roof repairs & leaks', 'Missing shingles, lifted flashing, pipe boots and leaks found and fixed before they turn into ceiling stains.'],
  ['Gutters', 'Seamless gutters and downspouts replaced or repaired, often on the same insurance claim as the roof.'],
  ['Free roof inspections', 'A full inspection with photos, whether you think there\'s storm damage or just want to know how much life your roof has left.'],
];
function companyInfo(BRAND, getSettings, companyId) {
  const b = BRAND.profile(), s = getSettings();
  const area = (s.website_area || '').trim();
  const city = (area.split(/[,;\n]/)[0] || '').trim() || (b.address[1] || '').replace(/,.*$/, '').trim() || 'your area';
  return {
    id: companyId, name: b.name, legal: b.legal, phone: b.phone, tel: telOf(b.phone), email: b.email, address: b.address, license: b.license, hasLogo: b.hasLogo,
    headline: (s.website_headline || '').trim() || 'Storm damage? We\'ll handle the roof — and the insurance claim.',
    intro: (s.website_intro || '').trim() || `${b.name} inspects, documents and replaces storm-damaged roofs, and works with your insurance company from the first inspection to the final check. Start with a free roof inspection.`,
    area: area || city, city, warranty: (s.website_warranty || '').trim() || 'Workmanship warranty on every roof',
    years: (s.website_years || '').trim(), domain: (s.website_domain || '').trim().toLowerCase(), hero: !!s.website_hero_key,
    enabled: s.website_enabled !== '0',
  };
}
function companyHeader(c, current) {
  const nav = [['./#services', 'services', 'Services'], ['insurance', 'insurance', 'Insurance claims'], ['blog', 'blog', 'Roofing tips'], ['./#inspection', 'inspection', 'Free inspection']];
  return `<a class="skip" href="#main">Skip to content</a>
<div class="util"><div class="wrap"><span class="util-status"><span class="dot"></span>Serving ${esc(c.area)}</span>${c.phone ? `<a class="util-phone" href="tel:${c.tel}">Call or text ${esc(c.phone)}</a>` : ''}</div></div>
<header class="top"><div class="wrap">
  <a class="brand" href="./" aria-label="${esc(c.name)}, home">${c.hasLogo ? `<img class="logo" src="logo" alt="${esc(c.name)}" height="48">` : `<span class="brand-name">${esc(c.name)}</span>`}</a>
  <nav class="nav" aria-label="Main">${nav.map(([h, k, l]) => `<a href="${h}"${k === current ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  <div class="top-cta">${c.phone ? `<a class="btn btn-call btn-sm" href="tel:${c.tel}">Call ${esc(c.phone)}</a>` : `<a class="btn btn-primary btn-sm" href="./#inspection">Free inspection</a>`}</div>
</div></header>`;
}
function companyFooter(c) {
  return `<footer class="foot"><div class="wrap">
  <div class="foot-main"><p class="foot-name">${esc(c.name)}</p><p>${c.address.map(esc).join('<br>')}${c.phone ? `<br><a href="tel:${c.tel}">${esc(c.phone)}</a>` : ''}${c.email ? `<br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}</p>
    ${c.license ? `<p class="muted-dark">License ${esc(c.license)}</p>` : ''}</div>
  <nav class="foot-col" aria-label="Pages"><h2>Pages</h2><a href="./#services">Services</a><a href="insurance">Insurance claims</a><a href="blog">Roofing tips</a><a href="./#inspection">Free inspection</a><a href="__LOGIN__">Staff login</a></nav>
  <p class="foot-legal">© ${new Date().getFullYear()} ${esc(c.legal)} · Serving ${esc(c.area)}</p>
</div></footer>`;
}
function inspectionForm(c) {
  return `<section class="sec dark" id="inspection" aria-labelledby="i-h"><div class="wrap rc-demo">
  <div><h2 id="i-h" class="h2" style="color:#fff">Get a free roof inspection</h2>
    <p class="lead" style="margin-top:12px">Tell us where the house is and the best way to reach you. We'll call to set a time — there's no cost and no obligation.</p>
    ${c.phone ? `<p class="lead" style="margin-top:16px">Rather talk now? <a href="tel:${c.tel}" style="color:var(--amber)">${esc(c.phone)}</a></p>` : ''}</div>
  <form class="form-box" data-post="/api/public/w/${c.id}/inspection" autocomplete="on">
    <div class="fld"><label for="i-name">Your name *</label><input id="i-name" name="name" required maxlength="80" autocomplete="name"></div>
    <div class="fld"><label for="i-phone">Phone *</label><input id="i-phone" name="phone" required type="tel" maxlength="30" autocomplete="tel"></div>
    <div class="fld"><label for="i-email">Email</label><input id="i-email" name="email" type="email" maxlength="120" autocomplete="email"></div>
    <div class="fld"><label for="i-addr">Street address *</label><input id="i-addr" name="address" required maxlength="160" autocomplete="street-address"></div>
    <div class="fld-row"><div class="fld"><label for="i-city">City</label><input id="i-city" name="city" maxlength="60" autocomplete="address-level2"></div>
      <div class="fld"><label for="i-zip">Zip</label><input id="i-zip" name="zip" inputmode="numeric" maxlength="10" autocomplete="postal-code"></div></div>
    <div class="fld"><label for="i-msg">What's going on with the roof?</label><textarea id="i-msg" name="message" rows="3" maxlength="2000" placeholder="e.g. hail last week, a few shingles in the yard, a stain on the bedroom ceiling"></textarea></div>
    <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <button type="submit" class="btn btn-primary btn-lg">Request my free inspection</button>
    <p class="form-msg" role="status" aria-live="polite"></p>
  </form>
</div></section>`;
}
function companyHome(c, posts) {
  return `${companyHeader(c, 'home')}
<main id="main">
<section class="dark rc-hero${c.hero ? ' has-photo' : ''}">${c.hero ? '<img class="hero-img" src="hero" alt="" width="1920" height="1080">' : '<div class="rc-roofline" aria-hidden="true"></div>'}<div class="wrap rc-hero-inner">
  <h1 class="h1">${esc(c.headline)}</h1>
  <p class="lead">${esc(c.intro)}</p>
  <div class="row-btns"><a class="btn btn-primary btn-lg" href="#inspection">Get a free inspection</a>${c.phone ? `<a class="btn btn-ghost-dark btn-lg" href="tel:${c.tel}">Call ${esc(c.phone)}</a>` : ''}</div>
  <ul class="proof"><li><b>Free</b> inspections</li><li><b>Every</b> insurance company</li>${c.license ? '<li><b>Licensed</b> &amp; insured</li>' : ''}<li><b>Warranty</b>${esc(c.warranty)}</li>${c.years ? `<li><b>${esc(c.years)}</b> years roofing</li>` : ''}</ul>
</div></section>

<section class="sec" id="services" aria-labelledby="s-h"><div class="wrap">
  <div class="sec-head"><h2 id="s-h" class="h2">What we do</h2></div>
  <div class="rc-features rc-services">${SERVICES.map(([h, p]) => `<div class="rc-feature"><h3 class="h3">${esc(h)}</h3><p>${esc(p)}</p></div>`).join('')}</div>
</div></section>

<section class="sec tint" aria-labelledby="h-h"><div class="wrap">
  <div class="sec-head"><h2 id="h-h" class="h2">From storm to new roof</h2></div>
  <ol class="rc-steps">
    <li><b>Free inspection</b><span>We go over the whole roof and show you photos of what we find.</span></li>
    <li><b>Your claim</b><span>If there's storm damage, we help you file and meet your adjuster on the roof.</span></li>
    <li><b>Pick your roof</b><span>Choose the shingle and color. We order everything and schedule the build.</span></li>
    <li><b>New roof</b><span>Most roofs are done in a day or two, with a full clean-up and a magnet sweep of the yard.</span></li>
  </ol>
  <p style="margin-top:22px"><a href="insurance">How insurance claims work →</a></p>
</div></section>

${inspectionForm(c)}

${posts.length ? `<section class="sec" aria-labelledby="b-h"><div class="wrap"><div class="sec-head"><h2 id="b-h" class="h2">Roofing tips</h2></div>
  <div class="posts">${posts.slice(0, 3).map(p => postCard(p)).join('')}</div></div></section>` : ''}
</main>
${companyFooter(c)}`;
}
const postCard = p => `<a class="post-card" href="blog/${p.slug}"><span class="post-tag">${esc(p.tag)}</span><h2>${esc(p.title)}</h2><p>${esc(p.description)}</p><span class="post-meta">${p.minutes} min read</span></a>`;
function companyInsurance(c) {
  const steps = [
    ['Get the roof inspected', 'Before you call your insurance company, have a roofer look. If there\'s no real storm damage, there\'s no point filing — and a claim stays on your record.'],
    ['File the claim', 'Call your insurance company or file in their app with the date of the storm. You\'ll get a claim number and an adjuster.'],
    ['The adjuster inspects', 'We meet your adjuster on the roof so nothing is missed: shingles, ridge, vents, flashing, gutters and anything else the storm hit.'],
    ['You get the estimate and a first check', 'The insurance company sends its estimate and a check for the actual cash value (ACV) — the replacement cost minus depreciation and your deductible.'],
    ['Supplements', 'If the estimate leaves out something the job needs — code items, drip edge, decking — we send the insurance company a supplement with photos and measurements.'],
    ['We build, you get the rest', 'Once the roof is done, we send the certificate of completion and your insurance company releases the recoverable depreciation.'],
  ];
  const faq = [
    ['Do I have to use the roofer my insurance company suggests?', 'No. You choose your contractor.'],
    ['Will you pay or waive my deductible?', 'No. Your deductible is your share of the claim, and covering or waiving it is illegal in many states. Be careful with any roofer who offers to.'],
    ['What if my mortgage company is on the check?', 'That\'s common. The mortgage company has to endorse it, and some hold the money and release it in steps. We\'ve done it many times and will walk you through it.'],
    ['How long do I have to file?', 'It depends on your policy — often one or two years from the storm, sometimes less. Check your policy, or ask us to look at it with you.'],
  ];
  return `${companyHeader(c, 'insurance')}
<main id="main">
<section class="dark"><div class="wrap" style="padding-top:72px;padding-bottom:64px;display:flex;flex-direction:column;gap:20px">
  <h1 class="h1" style="font-size:clamp(40px,5.4vw,68px);max-width:15em">How a roof insurance claim works</h1>
  <p class="lead">Six steps from the storm to a new roof — and what we do at each one.</p>
</div></section>
<section class="sec"><div class="wrap"><ol class="rc-steps rc-steps-long">${steps.map(([h, p]) => `<li><b>${esc(h)}</b><span>${esc(p)}</span></li>`).join('')}</ol></div></section>
<section class="sec tint"><div class="wrap"><div class="sec-head"><h2 class="h2">Common questions</h2></div>
  <div class="faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></div></section>
${inspectionForm(c)}
</main>
${companyFooter(c)}`;
}
function companyBlog(c, posts) {
  return `${companyHeader(c, 'blog')}
<main id="main">
<section class="dark"><div class="wrap" style="padding-top:72px;padding-bottom:64px;display:flex;flex-direction:column;gap:20px">
  <h1 class="h1" style="font-size:clamp(40px,5.4vw,68px);max-width:14em">Roofing tips</h1>
  <p class="lead">Straight answers about storm damage, insurance claims and new roofs from ${esc(c.name)}.</p>
</div></section>
<section class="sec"><div class="wrap"><div class="posts">${posts.map(p => postCard(p)).join('')}</div></div></section>
</main>
${companyFooter(c)}`;
}
function companyPost(c, post, posts, tokens) {
  const more = posts.filter(p => p !== post).slice(0, 3);
  return `${companyHeader(c, 'blog')}
<main id="main">
<article class="sec" style="padding-top:56px"><div class="wrap article">
  <a class="back" href="blog">← All roofing tips</a>
  <header class="article-head"><span class="post-tag">${esc(post.tag)}</span><h1 class="h2">${esc(fillTokens(post.title, tokens))}</h1><p class="lead">${esc(fillTokens(post.description, tokens))}</p><span class="post-meta">${post.minutes} min read</span></header>
  <div class="prose">${markdown(fillTokens(post.body, tokens))}</div>
  <aside class="article-cta dark"><h2 class="h3">Storm damage? Get a free inspection.</h2><p class="muted">${esc(c.name)} works with every insurance company.</p><div class="row-btns"><a class="btn btn-primary" href="./#inspection">Request an inspection</a>${c.phone ? `<a class="btn btn-ghost-dark" href="tel:${c.tel}">Call ${esc(c.phone)}</a>` : ''}</div></aside>
</div></article>
${more.length ? `<section class="sec tint"><div class="wrap"><h2 class="h2" style="font-size:clamp(26px,3vw,34px);margin-bottom:28px">Keep reading</h2><div class="posts">${more.map(p => postCard(p)).join('')}</div></div></section>` : ''}
</main>
${companyFooter(c)}`;
}
const notFoundBody = home => `<main id="main"><section class="sec"><div class="wrap" style="padding:96px 24px;text-align:center"><h1 class="h1" style="font-size:56px">Page not found</h1><p class="lead" style="margin:16px 0 28px;color:var(--text-2)">That page isn't here.</p><a class="btn btn-primary" href="${home}">Go to the home page</a></div></section></main>`;

module.exports = function website({ db, route, send, readBody, readRaw, HttpError, ADMIN, TENANCY, BRAND, getSettings, storage, sendEmail, createLead, push }) {
  // ---------- where staff log in: the console's own address ----------
  function consoleUrl(req) {
    const rpd = process.env.RAILWAY_PUBLIC_DOMAIN;
    for (const c of [process.env.CONSOLE_URL, process.env.APP_URL, rpd && (/^https?:\/\//i.test(rpd) ? rpd : 'https://' + rpd)]) {
      if (!c) continue;
      try { const u = new URL(c); if (!productHosts().includes(u.hostname.toLowerCase()) && !domainMap().has(u.hostname.toLowerCase())) return u.origin; } catch {}
    }
    return req ? `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}` : '';
  }

  // ---------- company domains → company id (rebuilt every minute, and right after Settings are saved) ----------
  let MAP = null, MAP_AT = 0;
  function domainMap() {
    if (MAP && Date.now() - MAP_AT < 60e3) return MAP;
    const m = new Map();
    for (const co of TENANCY.companies()) {
      try {
        const d = TENANCY.runAs(co.id, () => String(getSettings().website_domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
        if (d) { m.set(d, co.id); m.set(d.startsWith('www.') ? d.slice(4) : 'www.' + d, co.id); }
      } catch { /* company database not ready */ }
    }
    MAP = m; MAP_AT = Date.now();
    return m;
  }
  const refreshDomains = () => { MAP = null; };

  // ---------- Settings → Website (company admins) ----------
  route('GET', '/api/website/status', ADMIN, (req, res) => {
    const id = TENANCY.companyId(), c = companyInfo(BRAND, getSettings, id);
    send(res, 200, { id, url: `${consoleUrl(req)}/w/${id}/`, domain: c.domain || null, domain_url: c.domain ? `https://${c.domain}/` : null, enabled: c.enabled, hero: c.hero,
      leads: db.prepare("SELECT COUNT(*) AS n FROM job_changes WHERE field = 'created' AND new_value LIKE 'Website request%' AND created_at > ?").get(new Date(Date.now() - 30 * 864e5).toISOString()).n });
  });
  route('POST', '/api/website/refresh', ADMIN, (req, res) => { refreshDomains(); send(res, 200, { ok: true }); });
  route('POST', '/api/website/hero', ADMIN, async (req, res) => {
    const buf = await readRaw(req, 8e6);
    const png = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!png && !jpg) throw new HttpError(400, 'The photo has to be a JPG or PNG');
    const key = `branding/website-hero-${Date.now()}.${png ? 'png' : 'jpg'}`;
    await storage.put(key, buf, png ? 'image/png' : 'image/jpeg');
    db.prepare("INSERT INTO settings (key, value) VALUES ('website_hero_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key);
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/website/hero', ADMIN, (req, res) => { db.prepare("DELETE FROM settings WHERE key = 'website_hero_key'").run(); send(res, 200, { ok: true }); });

  // ---------- forms (no login) ----------
  const recent = new Map(); // ip → [times]
  function guard(req, b, max = 5) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now(), list = (recent.get(ip) || []).filter(t => now - t < 3600e3);
    if (list.length >= max) throw new HttpError(429, 'Too many requests from here — please call us instead.');
    list.push(now); recent.set(ip, list);
    if (recent.size > 5000) recent.clear();
    // bots: fill the hidden field, or send the form in under 3 seconds
    return !(String(b.website || '').trim() || (Number(b.t) >= 0 && Number(b.t) < 3));
  }
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  route('POST', '/api/public/demo', null, async (req, res) => {
    const b = await readBody(req);
    if (!guard(req, b)) return send(res, 200, { message: 'Thanks — we\'ll be in touch.' });
    const d = { name: str(b.name, 80), company: str(b.company, 120), phone: str(b.phone, 30), email: str(b.email, 120), size: str(b.size, 20), message: str(b.message, 2000) };
    if (!d.name || !d.company || !d.phone || !/^\S+@\S+\.\S+$/.test(d.email)) throw new HttpError(400, 'Please fill in your name, company, phone and email.');
    // kept with the platform owner's company (the Companies page lists them), and emailed
    const owner = TENANCY.companies({ all: true })[0]?.id || 1;
    await TENANCY.runAs(owner, async () => {
      db.exec('CREATE TABLE IF NOT EXISTS site_demo_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, company TEXT, phone TEXT, email TEXT, size TEXT, message TEXT, created_at TEXT DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\')))');
      db.prepare('INSERT INTO site_demo_requests (name, company, phone, email, size, message) VALUES (?, ?, ?, ?, ?, ?)').run(d.name, d.company, d.phone, d.email, d.size || null, d.message || null);
      const to = process.env.ROOFCENTER_SALES_EMAIL || getSettings().manager_emails || BRAND.profile().email;
      if (to) await sendEmail({ to, subject: `Roof Center demo request: ${d.company}`, text: Object.entries(d).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}).catch(e => console.error('[demo email]', e.message));
    });
    send(res, 200, { message: `Thanks, ${d.name.split(' ')[0]} — we'll call you within a business day to set up your demo.` });
  });
  route('GET', '/api/website/demo-requests', ADMIN, (req, res) => {
    let rows = [];
    try { rows = db.prepare('SELECT * FROM site_demo_requests ORDER BY id DESC LIMIT 200').all(); } catch { /* none yet */ }
    send(res, 200, rows);
  });
  route('POST', '/api/public/w/:id/inspection', null, async (req, res, p) => {
    const companyId = Number(p.id);
    if (!TENANCY.companyRow(companyId)) throw new HttpError(404, 'Not found');
    const b = await readBody(req);
    if (!guard(req, b, 4)) return send(res, 200, { message: 'Thanks — we\'ll call you to set up your inspection.' });
    const d = { name: str(b.name, 80), phone: str(b.phone, 30), email: str(b.email, 120), address: str(b.address, 160), city: str(b.city, 60), zip: str(b.zip, 10), message: str(b.message, 2000) };
    if (!d.name || !d.phone || !d.address) throw new HttpError(400, 'Please fill in your name, phone and street address.');
    if (d.email && !/^\S+@\S+\.\S+$/.test(d.email)) throw new HttpError(400, 'That email doesn\'t look right.');
    const out = await TENANCY.runAs(companyId, async () => {
      if (getSettings().website_enabled === '0') throw new HttpError(404, 'Not found');
      const job = createLead(d);
      const b2 = BRAND.profile(), to = getSettings().manager_emails || b2.email;
      if (to) await sendEmail({ to, subject: `New inspection request: ${d.name}, ${d.address}`,
        text: `${d.name} asked for a free roof inspection on your website.\n\nPhone: ${d.phone}${d.email ? `\nEmail: ${d.email}` : ''}\nAddress: ${[d.address, d.city, d.zip].filter(Boolean).join(', ')}\n${d.message ? `\n"${d.message}"\n` : ''}\nIt's on your Customers list as job ${job.number} (LEAD).` }).catch(e => console.error('[lead email]', e.message));
      return { phone: b2.phone };
    });
    send(res, 200, { message: `Thanks, ${d.name.split(' ')[0]}! We'll call you soon to set up your free inspection.${out.phone ? ` If it's urgent, call ${out.phone}.` : ''}` });
  });

  // ---------- serving ----------
  const html = (res, code, body, extra = {}) => send(res, code, body, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', ...extra });
  function serveAsset(res, rel) {
    const file = path.normalize(path.join(SITE_DIR, rel));
    if (!file.startsWith(SITE_DIR + path.sep) || /\.(md|html)$/.test(file)) { send(res, 404, 'Not found'); return true; }
    fs.readFile(file, (err, data) => err ? send(res, 404, 'Not found') : send(res, 200, data, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' }));
    return true;
  }
  function serveProduct(req, res, rel, { base, preview }) {
    const login = consoleUrl(req) || '/';
    if (rel === '' || rel === 'index.html') {
      const canonical = preview ? null : `https://${hostOf(req)}/`;
      html(res, 200, page({ title: 'Roof Center — the roofing CRM for storm restoration companies', canonical, noindex: preview, base,
        description: `Door knocking, Hover measurements, Xactimate estimates, supplements, crews and commissions in one place. $${PRICE()} a month, unlimited users, ${TRIAL() || 30} days free.`,
        body: productHome().replaceAll('__LOGIN__', esc(login)),
        jsonld: [{ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Roof Center', applicationCategory: 'BusinessApplication', operatingSystem: 'Web, iOS, Android',
          offers: { '@type': 'Offer', price: String(PRICE()), priceCurrency: 'USD' } }] }), preview ? { 'X-Robots-Tag': 'noindex' } : {});
      return true;
    }
    if (rel === 'login' || rel === 'staff') { res.writeHead(302, { Location: login }); res.end(); return true; }
    html(res, 404, page({ title: 'Page not found | Roof Center', description: '', noindex: true, base, body: productHeader().replaceAll('__LOGIN__', esc(login)) + notFoundBody('./') }));
    return true;
  }
  async function serveCompany(req, res, companyId, rel, { base, preview }) {
    if (!TENANCY.companyRow(companyId)) return false;
    return TENANCY.runAs(companyId, async () => {
      const c = companyInfo(BRAND, getSettings, companyId);
      if (!c.enabled) { html(res, 404, page({ title: 'Not found', description: '', noindex: true, body: notFoundBody('/') })); return true; }
      const login = esc(consoleUrl(req) || '/');
      if (rel === 'logo') { const l = await BRAND.logo(); if (!l) { send(res, 404, 'No logo'); return true; } send(res, 200, l.data, { 'Content-Type': l.type, 'Cache-Control': 'public, max-age=300' }); return true; }
      if (rel === 'hero') {
        const key = getSettings().website_hero_key; if (!key) { send(res, 404, 'No photo'); return true; }
        try { send(res, 200, await storage.get(key), { 'Content-Type': /\.png$/.test(key) ? 'image/png' : 'image/jpeg', 'Cache-Control': 'public, max-age=300' }); } catch { send(res, 404, 'No photo'); }
        return true;
      }
      const posts = readPosts();
      const tokens = { company: c.name, phone: c.phone || 'us', area: c.area, city: c.city };
      const origin = c.domain && !preview ? `https://${hostOf(req)}` : null;
      if (rel === 'robots.txt') { send(res, 200, preview ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, { 'Content-Type': 'text/plain' }); return true; }
      if (rel === 'sitemap.xml') {
        const urls = ['', 'insurance', 'blog', ...posts.map(p => 'blog/' + p.slug)].map(u => `  <url><loc>${esc((origin || '') + '/' + u)}</loc></url>`).join('\n');
        send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, { 'Content-Type': 'application/xml; charset=utf-8' });
        return true;
      }
      const biz = { '@context': 'https://schema.org', '@type': 'RoofingContractor', name: c.name, ...(c.phone ? { telephone: c.phone } : {}), areaServed: c.area.split(/[,;\n]/).map(s => s.trim()).filter(Boolean),
        ...(c.address.length ? { address: { '@type': 'PostalAddress', streetAddress: c.address[0], addressLocality: c.address[1] || '' } } : {}), ...(origin ? { url: origin + '/' } : {}) };
      const common = { base, noindex: preview, favicon: c.hasLogo ? `${base}logo` : ICON };
      let body = null, title, description, jsonld;
      if (rel === '' || rel === 'index.html') { title = `${c.name} — Roofing in ${c.city}`; description = c.intro; body = companyHome(c, posts); jsonld = [biz]; }
      else if (rel === 'insurance') { title = `How roof insurance claims work | ${c.name}`; description = `The six steps from a storm to a new roof, and how ${c.name} helps with your insurance claim.`; body = companyInsurance(c); }
      else if (rel === 'blog') { title = `Roofing tips | ${c.name}`; description = `Straight answers about storm damage, insurance claims and new roofs from ${c.name}.`; body = companyBlog(c, posts); }
      else if (/^blog\/[a-z0-9-]+$/.test(rel)) {
        const post = posts.find(p => p.slug === rel.slice(5));
        if (post) { title = `${fillTokens(post.title, tokens)} | ${c.name}`; description = fillTokens(post.description, tokens); body = companyPost(c, post, posts, tokens);
          jsonld = [{ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: title, description, author: { '@type': 'Organization', name: c.name } }]; }
      }
      if (!body) { html(res, 404, page({ ...common, title: `Page not found | ${c.name}`, description: '', noindex: true, body: companyHeader(c, '').replaceAll('__LOGIN__', login) + notFoundBody('./') + companyFooter(c).replaceAll('__LOGIN__', login) })); return true; }
      html(res, 200, page({ ...common, title, description, jsonld, canonical: origin ? origin + '/' + rel.replace(/^index\.html$/, '') : null, body: body.replaceAll('__LOGIN__', login) }), preview ? { 'X-Robots-Tag': 'noindex' } : {});
      return true;
    });
  }
  // a page built asynchronously always ends with an answer, even when it fails
  function guarded(res, promise) {
    Promise.resolve(promise).then(done => { if (!done && !res.headersSent) send(res, 404, 'Not found'); })
      .catch(e => { if (!(e instanceof HttpError)) console.error('[website]', e); if (!res.headersSent) send(res, e.status || 500, e.status ? e.message : 'Something went wrong'); });
    return true;
  }
  // Returns true when the request was a website page (answered now or shortly)
  function serve(req, res, url) {
    const p = url.pathname, host = hostOf(req);
    if (p.startsWith('/site-assets/')) return serveAsset(res, p.slice('/site-assets/'.length));
    // a company's own domain
    const coByDomain = domainMap().get(host);
    if (coByDomain && !p.startsWith('/api/') && !/^\/(driver|canvass|vendor|w)(\/|\.|$)/.test(p)) {
      const rel = decodeURIComponent(p.slice(1)).replace(/\/+$/, '');
      return guarded(res, serveCompany(req, res, coByDomain, rel, { base: '/', preview: false }));
    }
    // /w/<company id>/… on any address (preview until the company's domain points here)
    let m;
    if ((m = p.match(/^\/w\/(\d+)(\/.*)?$/))) {
      if (!m[2]) { res.writeHead(301, { Location: p + '/' }); res.end(); return true; }
      const rel = decodeURIComponent(m[2].slice(1)).replace(/\/+$/, '');
      return guarded(res, serveCompany(req, res, Number(m[1]), rel, { base: `/w/${m[1]}/`, preview: true }));
    }
    // Roof Center's own site
    const onProduct = productHosts().includes(host);
    if (p === '/robots.txt') { send(res, 200, onProduct ? 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /w/\n' : 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain' }); return true; }
    if (p === '/site') { res.writeHead(301, { Location: '/site/' }); res.end(); return true; }
    if (p.startsWith('/site/')) return serveProduct(req, res, decodeURIComponent(p.slice(6)).replace(/\/+$/, ''), { base: '/site/', preview: !onProduct });
    if (onProduct && !p.startsWith('/api/') && !/^\/(driver|canvass|vendor)(\/|\.|$)/.test(p)) return serveProduct(req, res, decodeURIComponent(p.slice(1)).replace(/\/+$/, ''), { base: '/', preview: false });
    return false;
  }
  return { serve, consoleUrl, refreshDomains };
};
module.exports.readPosts = readPosts;
module.exports.markdown = markdown;
