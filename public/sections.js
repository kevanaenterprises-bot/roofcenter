// The office console's menu, split into sections: Jobs, Sales, Crews, Accounting, Admin.
// Each section is one team's toolbox, so a page can be in several sections (Customers is in Jobs, Sales and
// Accounting). The top bar shows Home + the sections; clicking a section opens its pages. Home (#/home) shows the
// same sections as big tiles. Pages marked admin only show for admins, and a section with nothing left is hidden.
(function () {
  const PAGES = {
    jobs:        { href: '#/jobs',        label: 'Customers',         hint: 'Every job, like the spreadsheet' },
    paperopen:   { href: '#/jobs',        label: 'Paperwork open',    hint: 'Delivered cars whose paperwork isn\'t complete', show: 'paperwork', split: true },
    money:       { href: '#/jobs',        label: 'Money to collect',  hint: 'Jobs with something under Accounting', show: 'money', split: true },
    rtw:         { href: '#/rtw',         label: 'Ready to build',    hint: 'Jobs with an amount approved' },
    calendar:    { href: '#/calendar',    label: 'Calendar',          hint: 'Inspections, adjuster meetings and builds' },
    fleet:       { href: '#/',            label: 'Rental fleet',      hint: 'Rental cars and who has them' },
    parts:       { href: '#/parts',       label: 'Materials',         hint: 'Material orders' },
    returns:     { href: '#/returns',     label: 'Returns',           hint: 'Materials going back and the credits coming back' },
    vendors:     { href: '#/vendors',     label: 'Vendors',           hint: 'Suppliers, insurers and subcontractors' },
    paperwork:   { href: '#/paperwork',   label: 'Paperwork',         hint: 'What paperwork each job is missing' },
    upload:      { href: '#/file',        label: 'Upload',            hint: 'Upload paperwork to a job' },
    canvass:     { href: '#/canvass',     label: 'Canvassing',        hint: 'Reps, territories and sign-ups' },
    storms:      { href: '#/storms',      label: 'Storm finder',      hint: 'Where hail hit' },
    salesstats:  { href: '#/sales-stats', label: 'Sales stats',       hint: 'Numbers by rep' },
    labor:       { href: '#/labor',       label: 'Labor',             hint: 'Crew hours by job', admin: true },
    timeclock:   { href: '#/timeclock',   label: 'Time clock',        hint: 'Clock-ins and hours', admin: true },
    accounting:  { href: '#/accounting',  label: 'Accounting',        hint: 'Books, invoices and reports', admin: true },
    receipts:    { href: '#/receipts',    label: 'Receipts',          hint: 'Receipts to file' },
    carsforsale: { href: '#/sales',       label: 'Cars for sale',     hint: 'Rental cars being sold' },
    supplements: { href: '#/r/supplements', label: 'Supplements',     hint: 'Supplements sent to the insurance company and what came back' },
    mortgage:    { href: '#/r/mortgage_checks', label: 'Mortgage checks', hint: 'Checks that need the mortgage company to endorse or release them' },
    measurements:{ href: '#/r/measurements', label: 'Measurements',   hint: 'EagleView, Hover and other roof reports' },
    proposals:   { href: '#/r/proposals',   label: 'Proposals',       hint: 'Good / better / best options for retail jobs' },
    permits:     { href: '#/r/permits',     label: 'Permits',         hint: 'Applied, issued, inspections' },
    logistics:   { href: '#/r/logistics',   label: 'Dumpsters & deliveries', hint: 'Drop-offs, deliveries and pickups by date' },
    waivers:     { href: '#/r/lien_waivers', label: 'Lien waivers',   hint: 'From subs and suppliers, and ours to homeowners' },
    subins:      { href: '#/r/sub_insurance', label: 'Sub insurance', hint: "Subcontractors' insurance certificates and when they run out" },
    warranties:  { href: '#/r/warranties',  label: 'Warranties',      hint: 'Manufacturer and workmanship warranties' },
    service:     { href: '#/r/service_tickets', label: 'Service tickets', hint: 'Leak calls, warranty work and repairs' },
    calcsetup:   { href: '#/materials-setup', label: 'Material prices', hint: 'Your supplier prices, labor rates and margin for the material calculator', admin: true },
    commissions: { href: '#/commissions',   label: 'Commissions',     hint: 'What each rep has earned and is owed', admin: true },
    users:       { href: '#/users',       label: 'Users',             hint: 'Logins and roles', admin: true },
    settings:    { href: '#/settings',    label: 'Settings',          hint: 'Emails, switches and connections', admin: true },
    cameras:     { href: '#/cameras',     label: 'Cameras',           hint: 'Your security cameras', admin: true },
    monitor:     { href: '#/monitor',     label: 'Monitoring',        hint: 'Your office computers', admin: true },
    billing:     { href: '#/billing',     label: 'Billing',           hint: 'Your Roof Center subscription', admin: true },
    companies:   { href: '#/companies',   label: 'Companies',         hint: 'Roofing companies using the app', owner: true },
  };
  const SECTIONS = [
    { key: 'jobs',       icon: '🏠', label: 'Jobs',       blurb: 'Customers, inspections and paperwork',
      pages: ['jobs', 'rtw', 'calendar', 'supplements', 'measurements', 'permits', 'warranties', 'subins', 'parts', 'returns', 'vendors', 'paperwork', 'upload', 'paperopen'] },
    { key: 'sales',      icon: '📣', label: 'Sales',      blurb: 'Canvassing, storms and sign-ups',
      pages: ['canvass', 'storms', 'salesstats', 'proposals', 'calcsetup', 'commissions', 'jobs', 'calendar'] },
    { key: 'techs',      icon: '🔨', label: 'Crews',      blurb: 'Jobs ready to build, materials and hours',
      pages: ['rtw', 'logistics', 'parts', 'returns', 'service', 'permits', 'labor', 'timeclock'] },
    { key: 'accounting', icon: '💵', label: 'Accounting', blurb: 'Books, receipts and billing',
      pages: ['accounting', 'receipts', 'money', 'mortgage', 'waivers', 'commissions', 'supplements', 'paperopen', 'jobs', 'returns', 'paperwork', 'upload', 'labor', 'timeclock'] },
    { key: 'admin',      icon: '⚙️', label: 'Admin',      blurb: 'Users, settings and cameras',
      pages: ['users', 'settings', 'calcsetup', 'cameras', 'monitor', 'billing', 'companies'] },
  ];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let role = null, split = false, owner = false;
  const pagesOf = s => s.pages.map(k => ({ key: k, ...PAGES[k] })).filter(p => (!p.admin || role === 'admin') && (!p.split || split) && (!p.owner || owner));
  const visible = () => SECTIONS.map(s => ({ ...s, list: pagesOf(s) })).filter(s => s.list.length);

  // Which page the address is on (the longest matching href wins; Rental fleet's "#/" only matches itself and car pages)
  function pageFor(hash) {
    const h = (hash || '#/').split('?')[0];
    if (h === '#/' || h.startsWith('#/v/') || h === '#/new') return 'fleet';
    if (h.startsWith('#/jobs') || h.startsWith('#/inspection') || h === '#/lists') return 'jobs';
    if (h.startsWith('#/sales/')) return 'carsforsale';
    let best = null;
    for (const [k, p] of Object.entries(PAGES)) if (p.href !== '#/' && (h === p.href || h.startsWith(p.href + '/')) && (!best || p.href.length > PAGES[best].href.length)) best = k;
    return best;
  }
  // The section to light up: the one last opened, if this page is in it; otherwise the first section that has it
  const LAST = 'dc_section';
  function sectionFor(hash) {
    if ((hash || '').startsWith('#/home')) return 'home';
    const page = pageFor(hash);
    if (!page) return null;
    const secs = visible().filter(s => s.list.some(p => p.key === page));
    let last = null; try { last = sessionStorage.getItem(LAST); } catch {}
    return (secs.find(s => s.key === last) || secs[0] || {}).key || null;
  }
  const remember = key => { try { sessionStorage.setItem(LAST, key); } catch {} };
  // A page that's a tab of the Customers sheet (Paperwork open, Money to collect): open the sheet on that tab
  function openShow(show) {
    if (typeof GV === 'undefined') return;
    GV.show = show || (GV.show === 'paperwork' || GV.show === 'money' ? 'active' : GV.show);
    if (location.hash === '#/jobs') window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  // ---- top bar ----
  let bar = null;
  function closeMenus() { bar?.querySelectorAll('.sec.open').forEach(s => s.classList.remove('open')); }
  function mount(navEl, meRole, statusSplit, platformOwner) {
    role = meRole; split = !!statusSplit; owner = !!platformOwner;
    bar = document.createElement('div');
    bar.id = 'secnav';
    bar.innerHTML = `<a href="#/home" class="sec-home" data-sec="home">🏠 Home</a>` + visible().map(s => `
      <div class="sec" data-sec="${s.key}">
        <button type="button" class="sec-btn" aria-haspopup="true">${s.icon} ${esc(s.label)} <span class="caret">▾</span></button>
        <div class="sec-menu" role="menu">${s.list.map(p => `<a href="${p.href}" role="menuitem" data-page="${p.key}"${p.show ? ` data-show="${p.show}"` : ''}><b>${esc(p.label)}</b><span>${esc(p.hint)}</span></a>`).join('')}</div>
      </div>`).join('');
    navEl.insertBefore(bar, navEl.firstChild);
    bar.querySelectorAll('.sec').forEach(sec => {
      sec.querySelector('.sec-btn').onclick = e => {
        e.stopPropagation();
        const open = sec.classList.contains('open');
        closeMenus();
        if (!open) sec.classList.add('open');
      };
      sec.querySelectorAll('.sec-menu a').forEach(a => a.addEventListener('click', () => { remember(sec.dataset.sec); closeMenus(); openShow(a.dataset.show); }));
    });
    document.addEventListener('click', e => { if (!bar.contains(e.target)) closeMenus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
    mark();
  }
  function mark() {
    if (!bar) return;
    const cur = sectionFor(location.hash), page = pageFor(location.hash);
    bar.querySelectorAll('[data-sec]').forEach(el => el.classList.toggle('active', el.dataset.sec === cur));
    bar.querySelectorAll('.sec-menu a').forEach(a => a.classList.toggle('current', a.dataset.page === page));
    closeMenus();
  }

  // ---- Home: the sections as tiles ----
  async function renderHome(app, me) {
    const secs = visible();
    app.innerHTML = `
      <div class="page-head"><div><h1>Hi ${esc((me.name || '').split(' ')[0])}</h1><div class="sub">Pick what you're working on. Each section only shows its own pages.</div></div></div>
      <div class="home-tiles">${secs.map(s => `
        <div class="home-tile" data-sec="${s.key}">
          <div class="home-tile-head"><span class="home-icon">${s.icon}</span><div><h2>${esc(s.label)}</h2><div class="muted">${esc(s.blurb)}</div></div></div>
          <div class="home-stats" data-stats="${s.key}"></div>
          <div class="home-links">${s.list.map(p => `<a href="${p.href}" data-from="${s.key}"${p.show ? ` data-show="${p.show}"` : ''}>${esc(p.label)}</a>`).join('')}</div>
        </div>`).join('')}</div>`;
    app.querySelectorAll('.home-links a').forEach(a => a.addEventListener('click', () => { remember(a.dataset.from); openShow(a.dataset.show); }));
    // A few live numbers on the Jobs tile, from the same data as the Customers sheet
    try {
      const r = await fetch('/api/grid'); if (!r.ok) return;
      const g = await r.json();
      // same rules as the Customers sheet's Active / Not started / In progress tabs (public/grid.js)
      const n = show => g.rows.filter(r => showMatch(r, show)).length;
      const ready = g.rows.filter(r => showMatch(r, 'active') && splitStatuses(r.task_status).includes('FINAL INSPECTION')).length;
      const box = app.querySelector('[data-stats="jobs"]');
      // Accounting tile: what's open under PAPERWORK STATUS (once the statuses are split)
      const acct = app.querySelector('[data-stats="accounting"]');
      if (acct && split) {
        const grpOf = v => ((g.lists.paperwork_status || []).find(x => x.value === v) || {}).grp || '';
        const paper = r => splitStatuses(r.paperwork_status);
        const live = g.rows.filter(r => r.status !== 'canceled');
        const money = live.filter(r => paper(r).some(v => grpOf(v) === 'accounting')).length;
        const collect = live.filter(r => paper(r).includes('NEED TO COLLECT FROM CUSTOMER')).length;
        const rental = live.filter(r => paper(r).includes('WAITING ON DEPRECIATION CHECK')).length;
        const open = live.filter(r => isDelivered(r) && paper(r).some(v => v !== 'PAPERWORK COMPLETE')).length;
        acct.innerHTML = `<a href="#/jobs" data-show="money"><b>${money}</b> money to collect</a><a href="#/jobs" data-show="money"><b>${collect}</b> collect from customer</a><a href="#/jobs" data-show="money"><b>${rental}</b> depreciation due</a><a href="#/jobs" data-show="paperwork"><b>${open}</b> paperwork open</a>`;
        acct.querySelectorAll('[data-show]').forEach(a => a.addEventListener('click', () => { remember('accounting'); openShow(a.dataset.show); }));
      }
      if (!box) return;
      box.innerHTML = `<a href="#/jobs" data-show="active"><b>${n('active')}</b> active</a><a href="#/jobs" data-show="notstarted"><b>${n('notstarted')}</b> not started</a><a href="#/jobs" data-show="progress"><b>${n('progress')}</b> in progress</a><span><b>${ready}</b> at final inspection</span>`;
      box.querySelectorAll('[data-show]').forEach(a => a.addEventListener('click', () => { GV.show = a.dataset.show; remember('jobs'); }));
    } catch {}
  }

  window.Sections = { mount, mark, renderHome, pageFor, PAGES, SECTIONS };
})();
