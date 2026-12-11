#!/usr/bin/env node
// Dent Center click-through test.
//
// Logs in as admin, loads the sample data, then opens every page of the office console, the valet app
// (/driver) and the canvassing app (/canvass) and clicks every button it finds. A page fails when:
//   - the page throws a JavaScript error,
//   - the server answers any request with a 5xx error, or
//   - a visible, enabled button can't be clicked (something covers it, or it never becomes clickable).
// Error toasts caused by integrations that aren't configured (QuickBooks, cameras, email…) are reported
// as warnings, not failures.
//
// It is meant to run against a THROWAWAY copy of the app (the GitHub workflow starts one with an empty
// database). It refuses to run against anything but localhost unless E2E_ALLOW_REMOTE=1.
//
//   E2E_BASE_URL   default http://localhost:3000
//   E2E_USER       default admin
//   E2E_PASSWORD   default $APP_PASSWORD
//   E2E_OUT        where report.json, summary.md and screenshots go (default e2e-results)
//   E2E_CHROME     optional path to a Chrome binary (otherwise Playwright's own Chromium)
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const BASE = (process.env.E2E_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const USER = process.env.E2E_USER || 'admin';
const PASS = process.env.E2E_PASSWORD || process.env.APP_PASSWORD || '';
const OUT = path.resolve(process.env.E2E_OUT || 'e2e-results');
const MAX_PAGES = Number(process.env.E2E_MAX_PAGES) || 150;
const ORIGIN = new URL(BASE).origin;

if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(BASE).hostname) && process.env.E2E_ALLOW_REMOTE !== '1') {
  console.error(`Refusing to click every button on ${BASE}: this test changes data. Point it at a throwaway copy, or set E2E_ALLOW_REMOTE=1.`);
  process.exit(2);
}
if (!PASS) { console.error('Set E2E_PASSWORD (or APP_PASSWORD).'); process.exit(2); }

// Buttons that are never clicked: they end the session, destroy data the rest of the run relies on,
// or start this test again. Add data-e2e-skip to any element to skip it too.
const SKIP = /\b(log ?out|sign ?out|delete|remove|disconnect|deactivate|void|purge|wipe|erase|run (the )?(e2e|tests?))\b/i;

// Every page to open. Pages with an id (a job, a car, an inspection…) are found by following links.
const SEEDS = [
  ...['/', '/new', '/jobs', '/jobs/new', '/calendar', '/parts', '/receipts', '/file', '/file/fleet', '/messages', '/sales', '/canvass',
    '/sales-stats', '/cameras', '/monitor', '/timeclock', '/labor', '/accounting', '/users', '/settings', '/price-chart', '/lists',
    '/vendors', '/activity', '/visitors', '/account'].map(h => `/#${h}`),
  ...['/', '/inbox', '/walkin', '/walkin/car', '/walkin/rental', '/intake', '/receipt', '/cars'].map(h => `/driver#${h}`),
  ...['/', '/follow', '/board', '/me'].map(h => `/canvass#${h}`),
];
// One page per shape: /#/jobs/12 and /#/jobs/40 are the same screen.
const shape = u => { const x = new URL(u, BASE); return (x.pathname.replace(/\/$/, '') || '/') + x.hash.split('?')[0].replace(/\d+/g, ':id'); };

const results = { base: BASE, started: new Date().toISOString(), pages: [], failures: [], warnings: [], skipped: [], clicks: 0 };
const fail = (page, what, detail) => { results.failures.push({ page, what, detail: String(detail).slice(0, 800) }); console.log(`  ✗ ${what}: ${String(detail).split('\n')[0].slice(0, 200)}`); };
// Known, harmless messages from the test browser itself (headless Chrome can't sign up for phone notifications)
const IGNORE = /Push API in incognito|couldn't sign up for notifications/i;
const warn = (page, what, detail) => IGNORE.test(String(detail)) || results.warnings.push({ page, what, detail: String(detail).slice(0, 400) });

// "Done loading" = no requests in flight for 300 ms. (Playwright's networkidle never fires here: the live-update
// stream at /api/events stays open the whole time.)
let inFlight = 0;
const settle = async page => {
  const until = Date.now() + 6000;
  let quietSince = 0;
  while (Date.now() < until) {
    if (inFlight > 0) quietSince = 0; else if (!quietSince) quietSince = Date.now(); else if (Date.now() - quietSince >= 300) break;
    await page.waitForTimeout(50);
  }
};
// Something drawn on top of the page (a dialog, the VIN scanner, a photo viewer) that Escape didn't close
const overlayOpen = page => page.evaluate(() => [...document.body.querySelectorAll(':scope > *, :scope > * > *, dialog[open]')].some(e => {
  if (e.id === 'toast' || e.closest('#toast')) return false;
  const s = getComputedStyle(e), r = e.getBoundingClientRect();
  return (s.position === 'fixed' || e.tagName === 'DIALOG') && s.display !== 'none' && s.visibility !== 'hidden' && r.width * r.height > innerWidth * innerHeight * 0.25;
})).catch(() => false);

(async () => {
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.E2E_CHROME || undefined,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const context = await browser.newContext({
    baseURL: BASE, viewport: { width: 1400, height: 900 },
    permissions: ['geolocation', 'camera', 'notifications'], geolocation: { latitude: 33.3528, longitude: -111.789 }, // Gilbert, AZ
    timezoneId: 'America/Phoenix', acceptDownloads: true,
  });
  // Keep the run self-contained: nothing leaves the test server (map tiles, fonts, QuickBooks, Google…).
  await context.route(u => new URL(u).origin !== ORIGIN, r => r.abort());

  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('dialog', d => d.dismiss().catch(() => {})); // confirm() → Cancel, prompt() → null, alert() → OK
  page.on('filechooser', () => {});                    // file pickers just close
  page.on('popup', p => p.close().catch(() => {}));    // "open in new tab" links
  const counts = r => r.url().startsWith(ORIGIN) && r.resourceType() !== 'eventsource' && !r.url().includes('/api/events');
  page.on('request', r => { if (counts(r)) inFlight++; });
  const done = r => { if (counts(r)) inFlight = Math.max(0, inFlight - 1); };
  page.on('requestfinished', done); page.on('requestfailed', done);
  page.on('framenavigated', f => { if (f === page.mainFrame()) inFlight = 0; });

  let where = 'login', action = 'open';
  page.on('pageerror', e => fail(where, `JavaScript error (${action})`, e.stack || e.message));
  page.on('response', r => {
    if (r.status() >= 500 && r.url().startsWith(ORIGIN)) fail(where, `Server error ${r.status()} (${action})`, `${r.request().method()} ${r.url().slice(ORIGIN.length)}`);
  });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|net::ERR_(FAILED|ABORTED|BLOCKED|NAME)|ERR_INTERNET_DISCONNECTED/.test(t)) return; // blocked outside requests, 4xx we already see
    warn(where, `Console error (${action})`, t);
  });

  // ---- log in through the real login form ----
  console.log(`Logging in to ${BASE} as ${USER}`);
  await page.goto('/');
  await page.fill('#lf input[name=username]', USER);
  await page.fill('#lf input[name=password]', PASS);
  await page.click('#lf button');
  try { await page.waitForSelector('#nav:not(.hidden)', { timeout: 10000 }); }
  catch { fail('login', 'Login failed', 'The console nav never appeared after logging in'); return finish(browser, 1); }

  // ---- fill the console with sample customers, cars, valets, messages ----
  const s = await page.request.get('/api/sample').then(r => r.json()).catch(() => ({}));
  if (!s.loaded) {
    const r = await page.request.post('/api/sample');
    console.log(r.ok() ? 'Loaded sample data' : `Could not load sample data (${r.status()}) — testing with an empty console`);
  }

  // ---- crawl ----
  const queue = [...SEEDS], seen = new Set();
  while (queue.length && results.pages.length < MAX_PAGES) {
    const url = queue.shift(), key = shape(url);
    if (seen.has(key)) continue;
    seen.add(key);
    where = key; action = 'open';
    console.log(`▶ ${key}`);
    const p = { page: key, url, buttons: 0, clicked: 0, skipped: 0 };
    results.pages.push(p);
    const failsBefore = results.failures.length;

    const open = async () => { await page.goto('about:blank'); await page.goto(url, { waitUntil: 'domcontentloaded' }); await settle(page); };
    try { await open(); } catch (e) { fail(key, 'Page did not load', e.message); continue; }
    const landed = shape(page.url());
    if (landed !== key) { p.redirectedTo = landed; console.log(`  ↪ redirected to ${landed}`); if (seen.has(landed)) continue; seen.add(landed); }

    // links to more pages
    const links = await page.$$eval('a[href]', as => as.map(a => a.href)).catch(() => []);
    for (const l of links) {
      try { const x = new URL(l); if (x.origin === ORIGIN && ['/', '/driver', '/canvass'].includes(x.pathname.replace(/\/$/, '') || '/') && x.hash.startsWith('#/') && !seen.has(shape(l))) queue.push(l); } catch {}
    }
    // rows that open a job / car when clicked
    const rowLinks = await page.$$eval('tr.click[data-id], tr[data-job]', trs => trs.slice(0, 1).map(t => ({ id: t.dataset.id || t.dataset.job, job: !!t.dataset.job }))).catch(() => []);
    for (const r of rowLinks) queue.push(`/#/${(r.job || landed.includes('jobs')) ? 'jobs' : 'v'}/${r.id}`);

    // every distinct button on the page (one of each label: 50 "Open" buttons are tested once)
    const BTN = 'button, [role=button], input[type=button], input[type=submit]';
    const list = await page.$$eval(BTN, (els) => els.map((el, i) => {
      const r = el.getBoundingClientRect(), st = getComputedStyle(el);
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || el.title || el.id || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      return { i, label, id: el.id, visible: r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none', disabled: el.disabled, skip: el.closest('[data-e2e-skip]') !== null, inNav: !!el.closest('#nav') };
    })).catch(() => []);
    const seenLabels = new Set();
    const todo = list.filter(b => b.visible && !b.disabled && !b.inNav && (b.label || b.id)).filter(b => {
      const k = b.label || '#' + b.id; if (seenLabels.has(k)) return false; seenLabels.add(k); return true;
    });
    p.buttons = todo.length;

    for (const b of todo) {
      const name = b.label || '#' + b.id;
      if (b.skip || SKIP.test(name)) { p.skipped++; results.skipped.push({ page: key, button: name }); continue; }
      action = `click "${name}"`;
      const find = async () => {
        if (b.id) { const l = page.locator(`[id="${b.id.replace(/"/g, '\\"')}"]`).first(); if (await l.count()) return l; }
        return page.locator(BTN).filter({ hasText: b.label }).first();
      };
      const toastBefore = await page.$eval('#toast', t => t.className.includes('err') && !t.className.includes('hidden') ? t.textContent : '').catch(() => '');
      let ok = false, lastErr;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          if (attempt) await open(); // second try from a fresh page, in case an earlier click left a dialog open
          const loc = await find();
          if (!(await loc.count())) { ok = 'gone'; break; }
          if (!(await loc.isVisible()) || !(await loc.isEnabled())) { ok = 'gone'; break; }
          await loc.click({ timeout: 2500 });
          ok = true;
        } catch (e) { lastErr = e; }
      }
      if (!ok) {
        const shot = path.join('screenshots', `${results.failures.length + 1}-${key.replace(/[^a-z0-9]+/gi, '_')}.png`);
        await page.screenshot({ path: path.join(OUT, shot), fullPage: true }).catch(() => {});
        fail(key, `Button "${name}" is not clickable`, (lastErr?.message || '').split('\n').slice(0, 3).join(' ') + `  [${shot}]`);
        continue;
      }
      if (ok === true) { p.clicked++; results.clicks++; }
      await settle(page);
      const t = await page.$eval('#toast', t => t.className.includes('err') && !t.className.includes('hidden') ? t.textContent : '').catch(() => '');
      if (t && t !== toastBefore) warn(key, `Error message after clicking "${name}"`, t);
      // back to a clean copy of the page if the click went somewhere else or opened something on top
      if (shape(page.url()) !== landed) await open().catch(() => {});
      else {
        await page.keyboard.press('Escape').catch(() => {});
        if (await overlayOpen(page)) await open().catch(() => {});
      }
    }
    if (results.failures.length > failsBefore) {
      await page.screenshot({ path: path.join(OUT, 'screenshots', `page-${key.replace(/[^a-z0-9]+/gi, '_')}.png`), fullPage: true }).catch(() => {});
    }
    console.log(`  ${p.clicked}/${p.buttons} buttons clicked${p.skipped ? `, ${p.skipped} skipped` : ''}`);
  }
  finish(browser, results.failures.length ? 1 : 0);
})().catch(e => { console.error(e); results.failures.push({ page: 'runner', what: 'Test runner crashed', detail: e.stack }); finish(null, 1); });

async function finish(browser, code) {
  results.finished = new Date().toISOString();
  results.ok = results.failures.length === 0;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  const md = [
    `## ${results.ok ? '✅ Dent Center click test passed' : `❌ Dent Center click test: ${results.failures.length} problem${results.failures.length === 1 ? '' : 's'}`}`,
    `${results.pages.length} pages opened · ${results.clicks} buttons clicked · ${results.skipped.length} skipped on purpose · ${results.warnings.length} warnings`,
    '',
    ...(results.failures.length ? ['### Problems', '| Page | What | Detail |', '|---|---|---|',
      ...results.failures.map(f => `| \`${f.page}\` | ${f.what.replace(/\|/g, '\\|')} | ${f.detail.split('\n')[0].replace(/\|/g, '\\|').slice(0, 300)} |`), ''] : []),
    ...(results.warnings.length ? ['<details><summary>Warnings (usually integrations that aren\'t set up in the test copy)</summary>', '',
      ...results.warnings.slice(0, 200).map(w => `- \`${w.page}\` ${w.what}: ${w.detail.split('\n')[0].slice(0, 200)}`), '', '</details>', ''] : []),
    '<details><summary>Pages</summary>', '', '| Page | Buttons | Clicked | Skipped |', '|---|---|---|---|',
    ...results.pages.map(p => `| \`${p.page}\`${p.redirectedTo ? ` → \`${p.redirectedTo}\`` : ''} | ${p.buttons} | ${p.clicked} | ${p.skipped} |`), '', '</details>',
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'summary.md'), md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  console.log(`\n${results.ok ? 'PASSED' : 'FAILED'}: ${results.pages.length} pages, ${results.clicks} clicks, ${results.failures.length} problems, ${results.warnings.length} warnings`);
  if (browser) await browser.close().catch(() => {});
  process.exit(code);
}
