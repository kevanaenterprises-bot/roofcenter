// Public websites: dentcenterphoenix.com and dentcenterokc.com — home, insurance, Fleet Sales, blog, careers, staff login.
// One set of pages in public/site/ serves both cities: the domain picks the city (CITIES below), and the pages fill in
// its name, phone, address and wording from {{tokens}}, <!--if okc-->…<!--endif--> blocks and the shared header and
// footer (<!--@header-->, <!--@footer-->). Served at the sites' own domains (SITE_HOSTS, OKC_HOSTS) and, on any
// address, under /site/ (preview; add ?city=okc to preview Oklahoma City — it's remembered for the visit).
// Fleet Sales reads the cars the office has put on the website with one click (Sales fleet → car → "List on website").
// Nothing here needs a login, so only listing-safe fields ever leave this file: no costs, plates, unit numbers or internal notes.
const fs = require('node:fs');
const path = require('node:path');

const SITE_DIR = path.join(__dirname, '..', 'public', 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
// Clean addresses → files
const PAGES = { '': 'index.html', 'insurance': 'insurance.html', 'fleet-sales': 'fleet-sales.html', 'staff': 'staff.html', 'login': 'staff.html', 'careers': 'careers.html', 'apply': 'apply.html' };
const LOCATIONS = { AZ: 'Phoenix, AZ', DAL: 'Dallas, TX' };

// ---------- the two cities ----------
const list = (v, d) => String(v || d).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const CITIES = {
  phx: {
    key: 'phx', name: 'Phoenix', state: 'AZ', brand: 'The Roof Center Phoenix', open: true,
    phone: '(602) 905-1566', tel: '+16029051566', email: 'service@dentcenterphoenix.com',
    street: '2510 W Dunlap Ave, Suite 100', locality: 'Phoenix, AZ 85021', postal: '85021', region: 'US-AZ',
    status: 'Now open in Phoenix', where: 'at our Phoenix shop on W Dunlap Ave',
    area: 'Phoenix, Glendale, Peoria, Scottsdale, Tempe, Mesa, Chandler and the rest of the Valley',
    areas: ['Phoenix', 'Glendale', 'Peoria', 'Scottsdale', 'Paradise Valley', 'Tempe', 'Mesa', 'Chandler', 'Gilbert', 'Surprise', 'Sun City', 'Avondale', 'Goodyear', 'Cave Creek'],
    hosts: () => list(process.env.SITE_HOSTS, 'dentcenterphoenix.com,www.dentcenterphoenix.com'),
    url: () => (process.env.SITE_URL || 'https://dentcenterphoenix.com').replace(/\/+$/, ''),
  },
  okc: {
    key: 'okc', name: 'Oklahoma City', state: 'OK', brand: 'The Roof Center Oklahoma City', open: false,
    phone: '800-87-DENTS', tel: '+18008733687', email: 'service@dentcenterokc.com',
    street: '', locality: 'Oklahoma City, OK', postal: '', region: 'US-OK',
    status: 'Opening soon in Oklahoma City', where: 'at our new Oklahoma City shop',
    area: 'Oklahoma City, Edmond, Norman, Moore, Yukon, Mustang, Midwest City and the rest of the metro',
    areas: ['Oklahoma City', 'Edmond', 'Norman', 'Moore', 'Yukon', 'Mustang', 'Midwest City', 'Del City', 'Bethany', 'Piedmont', 'Choctaw', 'Newcastle'],
    hosts: () => list(process.env.OKC_HOSTS, 'dentcenterokc.com,www.dentcenterokc.com'),
    url: () => (process.env.OKC_SITE_URL || 'https://dentcenterokc.com').replace(/\/+$/, ''),
  },
};
const cookieOf = (req, k) => (String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + k + '=([a-z]+)')) || [])[1];
// The city a request is for: its domain, or on a preview address ?city=okc (remembered in a cookie), else Phoenix
function cityFor(req, url) {
  const h = hostOf(req);
  for (const c of Object.values(CITIES)) if (c.hosts().includes(h)) return { city: c };
  const asked = url.searchParams.get('city');
  if (CITIES[asked]) return { city: CITIES[asked], cookie: `dc_city=${asked}; Path=/; Max-Age=86400; SameSite=Lax` };
  return { city: CITIES[cookieOf(req, 'dc_city')] || CITIES.phx };
}
// Text for {{tokens}}: phone and tel for links; the address line reads "Opening soon" until OKC has one
function tokens(c) {
  return { city: c.name, state: c.state, brand: c.brand, phone: c.phone, tel: c.tel, email: c.email, status: c.status, where: c.where, area: c.area,
    street: c.street, locality: c.locality, address: c.open ? `${c.street}, ${c.locality}` : `${c.name}, ${c.state} · shop opening soon`,
    map_q: encodeURIComponent(c.open ? `${c.street}, ${c.locality}` : `${c.name}, ${c.state}`), year: String(new Date().getFullYear()) };
}
// Fill a page (HTML or Markdown) for a city: <!--if okc-->, <!--if !open--> blocks, then {{tokens}}
function cityText(text, c) {
  const t = tokens(c);
  return text.replace(/<!--if (!?)([a-z]+)-->([\s\S]*?)<!--endif-->/g, (m, not, k, body) => ((k === c.key || (k in c && c[k] === true)) !== !!not ? body : ''))
    .replace(/\{\{([a-z_]+)\}\}/g, (m, k) => k in t ? escHtml(t[k]) : m);
}

const hostOf = req => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
const siteHosts = () => Object.values(CITIES).flatMap(c => c.hosts());

// Where staff log in: the console's own address (never the website's, which would loop back here)
function consoleUrl() {
  // Every candidate is checked: on Railway, RAILWAY_PUBLIC_DOMAIN can be the website's custom domain too
  const rpd = process.env.RAILWAY_PUBLIC_DOMAIN;
  for (const c of [process.env.CONSOLE_URL, process.env.APP_URL, rpd && (/^https?:\/\//i.test(rpd) ? rpd : 'https://' + rpd)]) {
    if (!c) continue;
    try { const u = new URL(c); if (!siteHosts().includes(u.hostname.toLowerCase())) return u.origin; } catch {}
  }
  return 'https://dentcenter-production.up.railway.app';
}

// ---------- Shared header and footer (every page has <!--@header PAGE--> and <!--@footer PAGE-->) ----------
const NAV = [['./#how', 'home', 'How it works'], ['insurance', 'insurance', 'Insurance'], ['fleet-sales', 'fleet', 'Fleet Sales'], ['blog', 'blog', 'Blog'], ['./#faq', 'faq', 'FAQ']];
function header(c, page) {
  return `<a class="skip" href="#main">Skip to content</a>
<div class="util"><div class="wrap">
  <span class="util-status"><span class="dot${c.open ? '' : ' soon'}"></span>${escHtml(c.status)}${c.open ? ` <span class="util-addr">${escHtml(c.street)}</span>` : ''}</span>
  <a class="util-phone" href="tel:${c.tel}">Call or text ${escHtml(c.phone)}</a>
</div></div>
<header class="top"><div class="wrap">
  <a class="brand" href="./" aria-label="${escHtml(c.brand)}, home"><img class="logo" src="logo.png" alt="The Roof Center" width="168" height="48"><span class="loc">${escHtml(c.name)}</span></a>
  <nav class="nav" aria-label="Main">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}"${key === page && !href.includes('#') ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
  <div class="top-cta"><a class="btn btn-call btn-sm" href="tel:${c.tel}" aria-label="Call ${escHtml(c.phone)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg><span>${escHtml(c.phone)}</span></a><a class="btn btn-primary btn-sm" href="./#estimate">Free estimate</a></div>
</div></header>`;
}
function footer(c, page) {
  const others = Object.values(CITIES).filter(x => x !== c);
  const services = c.key === 'phx'
    ? [['hail-damage-repair-phoenix', 'Hail damage repair'], ['paintless-dent-repair-phoenix', 'Paintless dent repair'], ['door-ding-repair-phoenix', 'Door dings'], ['areas-we-serve', 'Areas we serve']]
    : [];
  const hiring = !['careers', 'apply'].includes(page) ? `<section class="hiring" aria-labelledby="hiring-h"><div class="wrap">
  <img src="img/handshake.jpg" alt="" width="120" height="164" loading="lazy">
  <div class="hiring-copy"><h2 id="hiring-h">Now hiring door-to-door sales reps in Oklahoma City</h2>
  <p>Find hail-damaged cars in the OKC metro and set up repairs for our technicians. We train the right person. Apply in a minute from your phone.</p></div>
  <a class="btn btn-primary" href="careers">See the job and apply</a>
</div></section>` : '';
  return `${hiring}<footer class="foot"><div class="wrap">
  <div class="foot-main"><img src="logo-light.png" alt="The Roof Center" width="140" height="40" class="foot-logo">
    <p>${c.open ? `${escHtml(c.street)}<br>${escHtml(c.locality)}` : `${escHtml(c.name)}, ${escHtml(c.state)}<br>Shop opening soon`}<br><a href="tel:${c.tel}">${escHtml(c.phone)}</a></p></div>
  <nav class="foot-col" aria-label="Services and pages"><h2>Pages</h2>${[...services, ['insurance', 'Insurance claims'], ['fleet-sales', 'Fleet Sales'], ['blog', 'Blog'], ['careers', 'Careers']].map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}</nav>
  <nav class="foot-col" aria-label="Locations"><h2>Locations</h2>${others.map(o => `<a href="${o.url()}">${escHtml(o.name)}${o.open ? '' : ' (opening soon)'}</a>`).join('')}<a href="https://thedentcenter.com">Dallas</a></nav>
  <p class="foot-legal">© ${new Date().getFullYear()} The Roof Center. Hail repair since 1994. <a href="staff">Staff login</a></p>
</div></footer>`;
}

// ---------- Blog: one Markdown file per post in public/site/blog/<slug>.md ----------
// Front matter at the top:  ---\ntitle: …\ndescription: …\ndate: 2026-11-23\ntag: …\npinned: yes (optional: shown first)\n---
// Body: ## and ### headings, paragraphs, "- " and "1. " lists, > quotes, **bold**, *italic*, [links](url).
const BLOG_DIR = path.join(SITE_DIR, 'blog');
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inline(t) {
  return escHtml(t)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => /^(https?:\/\/|\/|#|[a-z0-9-]+(\?|#|$)|tel:|sms:|mailto:)/i.test(href) ? `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener"' : ''}>${label}</a>` : label)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
function markdown(md) {
  const out = [], lines = md.replace(/\r/g, '').split('\n');
  let para = [], list = null;
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
    if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; }
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{2,3})\s+(.*)$/))) { flush(); const lv = m[1].length; out.push(`<h${lv}>${inline(m[2])}</h${lv}>`); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`); continue; }
    if ((m = line.match(/^(-|\d+\.)\s+(.*)$/))) {
      const tag = m[1] === '-' ? 'ul' : 'ol';
      if (para.length || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] }; list.items.push(m[2]); continue;
    }
    if (list && /^\s{2,}\S/.test(raw)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
    if (list) flush();
    para.push(line.trim());
  }
  flush();
  return out.join('\n');
}
function readPosts(city) {
  let files = [];
  try { files = fs.readdirSync(BLOG_DIR).filter(f => /^[a-z0-9-]+\.md$/.test(f)); } catch {}
  return files.map(f => {
    const text = fs.readFileSync(path.join(BLOG_DIR, f), 'utf8').replace(/\r/g, '');
    const fm = text.match(/^---\n([\s\S]*?)\n---\n?/), meta = {};
    if (fm) for (const l of fm[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    const body = fm ? text.slice(fm[0].length) : text;
    const words = body.split(/\s+/).filter(Boolean).length;
    return { slug: f.slice(0, -3), title: meta.title || f, description: meta.description || '', date: meta.date || '', tag: meta.tag || 'PDR', body, city: meta.city || '', pinned: /^(yes|true|1)$/i.test(meta.pinned || ''), minutes: Math.max(1, Math.round(words / 220)) };
  }).filter(p => p.date && p.date <= new Date().toISOString().slice(0, 10)) // a future date = scheduled, not shown yet
    .filter(p => !city || !p.city || p.city === city.key)                     // "city: phx" = a Phoenix-only post
    .sort((a, b) => (b.pinned - a.pinned) || b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}
const fmtDate = d => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
function blogPage(rel, c) {
  const posts = readPosts(c);
  if (rel === 'blog') {
    const [first, ...rest] = posts;
    const card = (p, big) => `<a class="post-card${big ? ' big' : ''}" href="blog/${p.slug}"><span class="post-tag">${escHtml(p.tag)}</span><h2>${escHtml(p.title)}</h2><p>${escHtml(p.description)}</p><span class="post-meta">${fmtDate(p.date)} · ${p.minutes} min read</span></a>`;
    return {
      title: `Blog: Paintless Dent Repair & Hail Damage | ${c.brand}`,
      description: `Straight answers about paintless dent repair, hail damage and insurance claims from the technicians at ${c.brand}.`,
      content: `<section class="dark"><div class="wrap" style="padding-top:72px;padding-bottom:64px;display:flex;flex-direction:column;gap:20px">
  <h1 class="h1" style="font-size:clamp(44px,6vw,76px);max-width:14em">Straight answers about dents, hail and claims.</h1>
  <p class="lead">Written by the people who fix hail damage every day — what PDR can and can't do, how claims really work, and how to protect yourself after a storm.</p>
</div></section>
<section class="sec" style="padding-top:56px"><div class="wrap">${posts.length ? `<div class="posts">${first ? card(first, true) : ''}${rest.map(p => card(p)).join('')}</div>` : '<p class="muted">New posts are on the way.</p>'}</div></section>`,
    };
  }
  const slug = rel.slice(5), post = posts.find(p => p.slug === slug);
  if (!post) return null;
  const more = posts.filter(p => p !== post).slice(0, 3);
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, description: post.description, datePublished: post.date,
    author: { '@type': 'Organization', name: 'The Roof Center' }, publisher: { '@type': 'Organization', name: 'The Roof Center' } }).replace(/</g, '\\u003c');
  return {
    title: `${post.title} | ${c.brand}`, description: post.description,
    content: `<script type="application/ld+json">${ld}</script>
<article class="sec" style="padding-top:56px"><div class="wrap article">
  <a class="back" href="blog">← All posts</a>
  <header class="article-head"><span class="post-tag">${escHtml(post.tag)}</span><h1 class="h2">${escHtml(post.title)}</h1><p class="lead">${escHtml(post.description)}</p><span class="post-meta">${fmtDate(post.date)} · ${post.minutes} min read · The Roof Center</span></header>
  <div class="prose">${markdown(cityText(post.body, c))}</div>
  <aside class="article-cta dark"><h2 class="h3">Hail damage? Get a free estimate.</h2><p class="muted">We work with every insurance company and repair your car ${escHtml(c.where)}.</p><div class="row-btns"><a class="btn btn-primary" href="tel:${c.tel}">Call ${escHtml(c.phone)}</a><a class="btn btn-ghost-dark" href="sms:${c.tel}">Text us photos</a></div></aside>
</div></article>
${more.length ? `<section class="sec tint"><div class="wrap"><h2 class="h2" style="font-size:clamp(26px,3vw,34px);margin-bottom:28px">Keep reading</h2><div class="posts">${more.map(p => `<a class="post-card" href="blog/${p.slug}"><span class="post-tag">${escHtml(p.tag)}</span><h2>${escHtml(p.title)}</h2><p>${escHtml(p.description)}</p><span class="post-meta">${fmtDate(p.date)} · ${p.minutes} min read</span></a>`).join('')}</div></div></section>` : ''}`,
  };
}

// ---------- Search pages: one Markdown file per page in public/site/pages/<address>.md ----------
// Front matter: title (the page heading), seo_title (the browser/Google title), description, eyebrow, lead, nav (short link label).
const PAGES_DIR = path.join(SITE_DIR, 'pages');
function business(c) {
  const url = c.url();
  return {
    '@context': 'https://schema.org', '@type': 'AutoBodyShop', '@id': url + '/#business',
    name: c.brand, url: url + '/', telephone: c.tel.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1-$1-$2-$3'), image: url + '/img/hero-f150.jpg', logo: url + '/logo.png',
    description: `Paintless dent repair and hail damage repair in ${c.name}, ${c.state}. We work with every insurance company. Lifetime warranty.`,
    ...(c.open ? { address: { '@type': 'PostalAddress', streetAddress: c.street, addressLocality: c.name, addressRegion: c.state, postalCode: c.postal, addressCountry: 'US' } } : {}),
    areaServed: c.areas.map(n => ({ '@type': 'City', name: `${n}, ${c.state}` })),
    knowsAbout: ['Paintless dent repair', 'Hail damage repair', 'Door ding repair', 'Auto hail insurance claims'],
    sameAs: ['https://thedentcenter.com', ...Object.values(CITIES).filter(x => x !== c).map(x => x.url())],
  };
}
const ldScript = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
function readFront(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?/), meta = {};
  if (fm) for (const l of fm[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  return { meta, body: fm ? text.slice(fm[0].length) : text };
}
function landingList() {
  let files = [];
  try { files = fs.readdirSync(PAGES_DIR).filter(f => /^[a-z0-9-]+\.md$/.test(f)).sort(); } catch {}
  return files.map(f => { const { meta } = readFront(path.join(PAGES_DIR, f)); return { slug: f.slice(0, -3), nav: meta.nav || meta.title, order: Number(meta.order) || 99 }; }).sort((a, b) => a.order - b.order);
}
function landingPage(rel, c) {
  if (c.key !== 'phx' || !/^[a-z0-9-]+$/.test(rel)) return null;   // the search pages are written for Phoenix
  const file = path.join(PAGES_DIR, rel + '.md');
  if (!fs.existsSync(file)) return null;
  const { meta, body } = readFront(file);
  const others = landingList().filter(p => p.slug !== rel);
  const posts = readPosts(c).slice(0, 3), biz = business(c);
  return {
    title: meta.seo_title || meta.title, description: meta.description || '', jsonld: [biz, { '@context': 'https://schema.org', '@type': 'Service', name: meta.nav || meta.title, serviceType: meta.nav || meta.title, provider: { '@id': biz['@id'] }, areaServed: { '@type': 'City', name: 'Phoenix, AZ' }, url: `${c.url()}/${rel}` }],
    content: `<section class="dark"><div class="wrap" style="padding-top:72px;padding-bottom:64px;display:flex;flex-direction:column;gap:20px">
  <h1 class="h1" style="font-size:clamp(38px,5.2vw,64px);max-width:15em">${escHtml(meta.title)}</h1>
  ${meta.lead ? `<p class="lead">${inline(meta.lead)}</p>` : ''}
  <div class="row-btns"><a class="btn btn-primary" href="tel:+16029051566">Call (602) 905-1566</a><a class="btn btn-ghost-dark" href="sms:+16029051566">Text us photos</a></div>
</div></section>
<section class="sec" style="padding-top:56px"><div class="wrap landing">
  <div class="prose">${markdown(body)}</div>
  <aside class="landing-side">
    <div class="card"><h2 class="h3" style="font-size:22px">Free estimate</h2><p>2510 W Dunlap Ave, Suite 100<br>Phoenix, AZ 85021</p><div class="row-btns" style="flex-direction:column"><a class="btn btn-primary" href="tel:+16029051566">Call (602) 905-1566</a><a class="btn btn-line" href="sms:+16029051566">Text us photos</a></div></div>
    <nav class="card" aria-label="Services"><h2 class="h3" style="font-size:20px">Our services</h2><ul class="side-links">${others.map(o => `<li><a href="${o.slug}">${escHtml(o.nav)}</a></li>`).join('')}<li><a href="insurance">Insurance claims</a></li><li><a href="fleet-sales">Used cars for sale</a></li></ul></nav>
  </aside>
</div></section>
${posts.length ? `<section class="sec tint"><div class="wrap"><h2 class="h2" style="font-size:clamp(26px,3vw,34px);margin-bottom:28px">From the blog</h2><div class="posts">${posts.map(p => `<a class="post-card" href="blog/${p.slug}"><span class="post-tag">${escHtml(p.tag)}</span><h2>${escHtml(p.title)}</h2><p>${escHtml(p.description)}</p><span class="post-meta">${p.minutes} min read</span></a>`).join('')}</div></div></section>` : ''}`,
  };
}
function sitemapXml(db, c) {
  const today = new Date().toISOString().slice(0, 10), SITE_URL = c.url();
  const urls = [['/', today, '1.0'], ['/insurance', null, '0.8'], ['/fleet-sales', today, '0.7'], ['/blog', readPosts(c)[0]?.date || today, '0.7'], ['/careers', null, c.key === 'okc' ? '0.8' : '0.5']];
  if (c.key === 'phx') for (const p of landingList()) urls.push(['/' + p.slug, null, '0.9']);
  for (const p of readPosts(c)) urls.push(['/blog/' + p.slug, p.date, '0.6']);
  try { for (const v of db.prepare("SELECT id, listed_at FROM vehicles WHERE listed = 1 AND sale_status IN ('for_sale', 'pending')").all()) urls.push(['/fleet-sales?car=' + v.id, (v.listed_at || '').slice(0, 10) || null, '0.5']); } catch {}
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(([u, mod, pri]) => `  <url><loc>${escHtml(SITE_URL + u)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}<priority>${pri}</priority></url>`).join('\n') + '\n</urlset>\n';
}
// Canonical address, share previews (Open Graph) and structured data, added to every page's <head>
function headTags(html, canonPath, preview, jsonld, c) {
  const SITE_URL = c.url();
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || c.brand;
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const url = SITE_URL + canonPath;
  const tags = [
    `<link rel="canonical" href="${escHtml(url)}">`,
    `<meta property="og:type" content="${canonPath.startsWith('/blog/') ? 'article' : 'website'}">`, `<meta property="og:site_name" content="${escHtml(c.brand)}">`,
    `<meta property="og:title" content="${title}">`, `<meta property="og:description" content="${desc}">`, `<meta property="og:url" content="${escHtml(url)}">`,
    `<meta property="og:image" content="${SITE_URL}/img/hero-f150.jpg">`, `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="geo.region" content="${c.region}"><meta name="geo.placename" content="${escHtml(c.name)}">`,
    ...(preview ? ['<meta name="robots" content="noindex">'] : []),
    ...(jsonld || []).map(ldScript),
  ];
  return html.replace('</head>', tags.join('\n') + '\n</head>');
}

module.exports = function website({ db, route, send, readBody, HttpError, storage, STAFF, salesVehicle, saleOut, getVehicle }) {
  // ---------- one click: put a sales-fleet car on the website (or take it off) ----------
  route('POST', '/api/sales/:id/website', STAFF, async (req, res, p, me) => {
    const v = salesVehicle(Number(p.id)), b = await readBody(req);
    const on = b.listed !== false;
    if (on) {
      const missing = [];
      if (v.sale_status === 'sold') throw new HttpError(400, 'This car is sold, so it can\'t go on the website.');
      if (!v.asking_price) missing.push('an asking price');
      if (!db.prepare('SELECT 1 FROM vehicle_photos WHERE vehicle_id = ? LIMIT 1').get(v.id)) missing.push('at least one photo');
      if (!v.year || !v.make || !v.model) missing.push('the year, make and model');
      if (missing.length) throw new HttpError(400, `Add ${missing.join(' and ')} before listing it on the website.`);
    }
    db.prepare('UPDATE vehicles SET listed = ?, listed_at = ? WHERE id = ?').run(on ? 1 : 0, on ? new Date().toISOString() : null, v.id);
    send(res, 200, saleOut(getVehicle(v.id)));
  });

  // ---------- public (no login): what the Fleet Sales page shows ----------
  const LISTED = "listed = 1 AND sale_status IN ('for_sale', 'pending')";
  const photosOf = id => db.prepare('SELECT id FROM vehicle_photos WHERE vehicle_id = ? ORDER BY sort, id').all(id).map(r => `/api/public/fleet-sales/photos/${r.id}`);
  const publicCar = v => {
    const photos = photosOf(v.id);
    return {
      id: v.id, year: v.year, make: v.make, model: v.model, color: v.color, mileage: v.current_mileage || null,
      price: v.asking_price, status: v.sale_status === 'pending' ? 'Sale pending' : 'For sale',
      title: v.title_status, condition: v.sale_condition, description: v.sale_description,
      features: String(v.sale_features || '').split(/\s*[,;\n]\s*/).filter(Boolean),
      vin: v.vin, location: LOCATIONS[v.location] || null, listed_at: v.listed_at, photos, cover: photos[0] || null,
    };
  };
  const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' };
  route('GET', '/api/public/fleet-sales', null, (req, res) => {
    const rows = db.prepare(`SELECT * FROM vehicles WHERE ${LISTED} ORDER BY sale_status = 'pending', listed_at DESC`).all();
    send(res, 200, rows.map(publicCar), PUBLIC_CACHE);
  });
  route('GET', '/api/public/fleet-sales/:id', null, (req, res, p) => {
    const v = db.prepare(`SELECT * FROM vehicles WHERE id = ? AND ${LISTED}`).get(Number(p.id));
    if (!v) throw new HttpError(404, 'That car is no longer listed');
    send(res, 200, publicCar(v), PUBLIC_CACHE);
  });
  // Photos stay in the private bucket: only photos of cars that are listed right now are served here
  route('GET', '/api/public/fleet-sales/photos/:id', null, async (req, res, p) => {
    const ph = db.prepare(`SELECT ph.storage_key FROM vehicle_photos ph JOIN vehicles v ON v.id = ph.vehicle_id WHERE ph.id = ? AND v.listed = 1 AND v.sale_status IN ('for_sale', 'pending')`).get(Number(p.id));
    if (!ph) throw new HttpError(404, 'Photo not found');
    send(res, 200, await storage.get(ph.storage_key), { 'Content-Type': ph.storage_key.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
  });

  // ---------- serving the pages ----------
  // Returns true when it handled the request
  function serve(req, res, url) {
    const onSiteHost = siteHosts().includes(hostOf(req));
    const { city: c, cookie } = cityFor(req, url);
    // Search engines: crawl the website's domain, never the console's address
    if (url.pathname === '/robots.txt') {
      send(res, 200, onSiteHost ? `User-agent: *\nAllow: /\nDisallow: /api/\nAllow: /api/public/\nDisallow: /staff\nDisallow: /driver\nDisallow: /canvass\n\nSitemap: ${c.url()}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      return true;
    }
    let rel;
    if (url.pathname === '/site') { res.writeHead(301, { Location: '/site/' }); res.end(); return true; }
    if (url.pathname.startsWith('/site/')) rel = url.pathname.slice(6);
    else if (onSiteHost && !url.pathname.startsWith('/api/') && !/^\/(driver|canvass)(\/|\.|$)/.test(url.pathname) && !url.pathname.startsWith('/vendor/')) rel = url.pathname.slice(1);
    else return false;
    // /fleet-sales/ → /fleet-sales, so the pages' relative links (site.css, insurance …) resolve the same way
    if (rel.endsWith('/')) { res.writeHead(301, { Location: url.pathname.replace(/\/+$/, '') + url.search }); res.end(); return true; }
    try { rel = decodeURIComponent(rel); } catch { rel = '\u0000'; }
    const base = url.pathname.startsWith('/site/') ? '/site/' : '/';
    const notFound = () => fs.readFile(path.join(SITE_DIR, '404.html'), (e2, html) => send(res, 404, e2 ? 'Not found' : fill(html.toString()), { 'Content-Type': TYPES['.html'], ...robotsHdr }));
    const preview = base === '/site/' || !onSiteHost;
    const canon = '/' + rel.replace(/^index\.html$/, '').replace(/\.html$/, '') + (rel === 'fleet-sales' && url.searchParams.get('car') ? '?car=' + encodeURIComponent(url.searchParams.get('car')) : '');
    const parts = html => html.replace(/<!--@header ?([a-z0-9-]*)-->/, (m, pg) => header(c, pg)).replace(/<!--@footer ?([a-z0-9-]*)-->/, (m, pg) => footer(c, pg))
      .replace('<body', `<body data-city="${c.key}" data-phone="${escHtml(c.phone)}" data-tel="${c.tel}"`);
    const fill = (html, jsonld) => headTags(cityText(parts(html), c).replaceAll('__CONSOLE_URL__', consoleUrl()).replaceAll('__BASE__', base), canon, preview, jsonld, c);
    const robotsHdr = { ...(preview ? { 'X-Robots-Tag': 'noindex' } : {}), ...(cookie ? { 'Set-Cookie': cookie } : {}) };
    if (rel === 'sitemap.xml') { send(res, 200, sitemapXml(db, c), { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600', ...robotsHdr }); return true; }
    // Search pages: /<address> from public/site/pages/<address>.md
    if (!PAGES[rel] && /^[a-z0-9-]+$/.test(rel)) {
      let page = null;
      try { page = landingPage(rel, c); } catch (e) { console.error('[pages]', e.message); }
      if (page) {
        fs.readFile(path.join(SITE_DIR, '_blog.html'), 'utf8', (err, tpl) => {
          if (err) return notFound();
          tpl = tpl.replace('data-nav="blog" aria-current="page"', 'data-nav="blog"').replace('__TITLE__', escHtml(page.title)).replace('__DESC__', escHtml(page.description)).replace('__CONTENT__', () => page.content);
          send(res, 200, fill(tpl, page.jsonld), { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', ...robotsHdr });
        });
        return true;
      }
    }
    // Blog: /blog and /blog/<slug>, built from the Markdown posts into the _blog.html page
    if (rel === 'blog' || /^blog\/[a-z0-9-]+$/.test(rel)) {
      let page;
      try { page = blogPage(rel, c); } catch (e) { console.error('[blog]', e.message); }
      if (!page) { notFound(); return true; }
      fs.readFile(path.join(SITE_DIR, '_blog.html'), 'utf8', (err, tpl) => {
        if (err) return notFound();
        send(res, 200, fill(tpl.replace('__TITLE__', escHtml(page.title)).replace('__DESC__', escHtml(page.description)).replace('__CONTENT__', () => page.content)), { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', ...robotsHdr });
      });
      return true;
    }
    if (/(^|\/)_/.test(rel) || rel.endsWith('.md')) { notFound(); return true; } // templates and post sources aren't pages
    const name = PAGES[rel] ?? rel;
    const file = path.normalize(path.join(SITE_DIR, name));
    if (!file.startsWith(SITE_DIR + path.sep)) { send(res, 403, 'Forbidden'); return true; }
    fs.readFile(file, (err, data) => {
      if (err) return notFound();
      const ext = path.extname(file);
      if (ext === '.html') data = fill(data.toString(), name === 'index.html' ? [business(c)] : null);
      send(res, 200, data, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', ...(ext === '.html' ? robotsHdr : {}) });
    });
    return true;
  }
  return { serve, consoleUrl };
};
module.exports.CITIES = CITIES;
module.exports.cityText = cityText;
module.exports.cityFor = cityFor;
