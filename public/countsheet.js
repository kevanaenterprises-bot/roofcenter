// Dent count sheet — the shop's paper hail count sheet, on screen. Shared by the office console (/), the tech desktop
// pages and the phone app (/driver): it only uses api, esc, toast and fail, which both apps define.
// Laid out like the paper form on a computer (left side · middle · right side) and stacked on a phone.
// Saves by itself a moment after each change.
const DCCount = (() => {
  let LAYOUT = null;
  const layout = async () => LAYOUT || (LAYOUT = await api('GET', '/api/count-sheet/layout'));
  const HEAD_LABELS = { date: 'Date', claim: 'Claim #', customer: 'Customer', carrier: 'Carrier', estimator: 'Estimator', email: 'Email', phone: 'Phone', year: 'Year', make: 'Make', model: 'Model', trim: 'Trim', color: 'Color', vin: 'VIN', prod_date: 'Prod. date', mileage: 'Mileage', plate: 'Plate' };
  const HEAD_ROWS = [['date', 'claim'], ['customer', 'carrier', 'estimator'], ['email', 'phone'], ['year', 'make', 'model', 'trim', 'color'], ['vin', 'prod_date', 'mileage', 'plate']];
  const NEXT_ITEM = { '': 'R&I', 'R&I': 'R&R', 'R&R': '' };
  const NEXT_FUEL = { '': 'PDR', PDR: 'R&I', 'R&I': 'R&R', 'R&R': '' };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Photos are shrunk on the phone/computer first (a 12 MP phone photo → about 2400 px), so they upload fast and can be read
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5e6) return file;
    try {
      const img = await createImageBitmap(file), k = Math.min(1, 2400 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }
  async function upload(path, file) {
    const f = await shrink(file);
    const res = await fetch(`${path}${path.includes('?') ? '&' : '?'}filename=${encodeURIComponent(f.name || 'paper-count-sheet.jpg')}`, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: f });
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw new Error(data.error || data || 'Upload failed');
    return data;
  }
  const pickFile = () => new Promise(resolve => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*,application/pdf';
    i.onchange = () => resolve(i.files[0] || null); i.click();
  });
  // the job number and VIN digits written on the paper, against this job (catches a sheet uploaded to the wrong job)
  const norm = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  function paperChecks(s) {
    const r = s.read || {}, out = [];
    if (r.job_no) out.push(norm(r.job_no) === norm(s.job_no) ? `<span class="cs-st cs-st-ok">Job # on the paper: ${esc(r.job_no)} ✓</span>` : `<div class="cs-scan-note cs-scan-bad">⚠ The paper says job <b>${esc(r.job_no)}</b>, but this is job <b>${esc(s.job_no)}</b>. Make sure it's on the right job.</div>`);
    if (r.vin_written && s.job_vin) out.push(norm(s.job_vin).endsWith(norm(r.vin_written).slice(-4)) || norm(r.vin_written).endsWith(norm(s.job_vin)) ? `<span class="cs-st cs-st-ok">VIN on the paper: …${esc(r.vin_written)} ✓</span>` : `<div class="cs-scan-note cs-scan-bad">⚠ The paper has VIN …<b>${esc(r.vin_written)}</b>, but this job's VIN ends in <b>${esc(s.job_vin)}</b>.</div>`);
    return out.length ? `<div class="cs-scan-checks">${out.join(' ')}</div>` : '';
  }
  const scanHtml = (sheet) => {
    const s = sheet.scan; if (!s) return '';
    const img = /^image\/(jpeg|png|webp|gif)$/.test(s.mime);
    return `<details class="cs-scan noprint" open><summary>${t('📄 Paper sheet')} <span class="cs-muted">${esc(s.name || '')}</span></summary>
      ${s.read ? `<div class="cs-scan-note">${t('The counts below were read from this photo by AI. Check each panel against the paper before you finish the sheet.')}</div>` : `<div class="cs-scan-note cs-muted">${t('Type the counts in below from the paper sheet.')}</div>`}
      ${paperChecks(s)}
      ${img ? `<a href="${s.url}" target="_blank" rel="noopener" title="Open full size"><img src="${s.url}" alt="Paper count sheet"></a>` : `<a class="btn" href="${s.url}" target="_blank" rel="noopener">${t('Open the paper sheet ({kind})', { kind: /pdf/.test(s.mime) ? 'PDF' : 'file' })}</a>`}
      <div><button type="button" class="link" id="cs-scan-replace">${t('Replace the paper sheet')}</button></div></details>`;
  };
  const priceText = r => {
    if (!r) return '';
    if (r.mce || r.needs_size) return `<span class="cs-mce">${esc(r.why || 'MCE — price by hand')}</span>${r.extra ? ` · OS ${money(r.extra)}` : ''}`;
    return `<b>${money(r.total)}</b> <span>${r.bracket ? esc(r.bracket.toLowerCase()) + ' · ' : ''}${r.size_default ? `priced as ${esc(r.size_default.toLowerCase())} · ` : ''}${r.base ? money(r.base) : ''}${r.pct ? ` + ${r.pct}%` : ''}${r.extra ? ` + OS ${money(r.extra)}` : ''}</span>`;
  };
  const SIZE_HELP_EN = `<ul>
    <li>The coin must cover the whole dent, including its halo (use the reflection of a straight edge). If the quarter doesn't cover it, it's a half dollar.</li>
    <li>Pick the size most of the panel's dents fall into, leaning toward the larger size (larger dents are harder to fix).</li>
    <li>No size written? The panel is priced as <b>quarter</b> size (nickel, dime, quarter and half are charged the same).</li>
    <li><b>OS</b> = oversized dents (bigger than a half dollar, smaller than two half dollars). <b>DOS</b> = bigger than two half dollars. Count them in Qty too.</li>
    <li><b>ALU</b> (aluminum / high-strength steel), <b>DBL</b> (double panel; not roof rails) and <b>OSR</b> (extended roof) each add 25%; two or more add 35% at most. Tick <b>25%</b> on its own for any other 25% add-on (e.g. glue pull, extended panel).</li>
    <li>Proper conditions: clean, dry car, indoors, with PDR lighting.</li></ul>`;
  const sizeHelp = () => `<details class="cs-help noprint"><summary>${t('How to size dents')}</summary>${DCLang.es() ? `<ul>${t('SIZE_HELP')}</ul>` : SIZE_HELP_EN}</details>`;

  function panelBox(p, x, sizes, staff) {
    x = x || {};
    const flags = new Set(x.flags || []);
    const has = (x.qty || 0) > 0 || Object.keys(x.items || {}).length || x.upd;
    return `<div class="cs-panel cs-${p.key} ${has ? 'has' : ''}" data-panel="${p.key}">
      <div class="cs-ph"><b>${esc(tv(p.label))}</b>${p.flags.length ? `<span class="cs-flags">${p.flags.map(f => `<button type="button" class="cs-flag ${flags.has(f) ? 'on' : ''}" data-flag="${esc(f)}">${esc(f)}</button>`).join('')}</span>` : ''}</div>
      ${p.noCount ? '' : `<div class="cs-count">
        <label>${t('Qty')}<input type="number" min="0" inputmode="numeric" data-f="qty" value="${x.qty ?? ''}" placeholder="0"></label>
        <label>${t('Size')}<select data-f="size"><option value=""></option>${sizes.map(s => `<option value="${esc(s)}" ${x.size === s ? 'selected' : ''}>${esc(tv(s))}</option>`).join('')}${x.size && !sizes.includes(x.size) ? `<option selected>${esc(x.size)}</option>` : ''}</select></label>
        <label title="${t('Oversized dents: bigger than a half dollar')}">OS<input type="number" min="0" inputmode="numeric" data-f="os" value="${x.os ?? ''}" placeholder="0"></label>
        <label title="${t('Double oversized dents: bigger than two half dollars')}">DOS<input type="number" min="0" inputmode="numeric" data-f="dos" value="${x.dos ?? ''}" placeholder="0"></label></div>
        <div class="cs-price" data-price="${p.key}"></div>`}
      ${p.suggest && p.suggest.length ? `<button type="button" class="cs-suggest" data-suggest="${p.key}" hidden>${esc(t('＋ Chart R&I: {items}', { items: p.suggest.map(tv).join(', ') }))}</button>` : ''}
      ${p.sunroof ? `<div class="cs-yn">${t('Sunroof')} ${['Y', 'N'].map(v => `<button type="button" class="cs-flag ${x.sunroof === v ? 'on' : ''}" data-yn="sunroof" data-v="${v}">${v}</button>`).join('')}</div>` : ''}
      ${p.rockChip ? `<div class="cs-yn">${t('Rock chip?')} ${['Y', 'N'].map(v => `<button type="button" class="cs-flag ${x.rock_chip === v ? 'on' : ''}" data-yn="rock_chip" data-v="${v}">${v}</button>`).join('')}</div>` : ''}
      ${p.items.length ? `<div class="cs-items">${p.items.map(it => { const v = (x.items || {})[it] || ''; return `<button type="button" class="cs-item ${v ? 'v-' + v.replace('&', '') : ''}" data-item="${esc(it)}"><span>${esc(tv(it))}</span><b>${esc(v || '—')}</b></button>`; }).join('')}</div>` : ''}
      ${x.note ? `<div class="cs-note noprint">📝 ${esc(x.note)}</div>` : ''}
      ${p.noCount || !staff ? '' : `<div class="cs-repl noprint"><label title="What a new panel would cost: part + labor + paint">Replace $<input data-f="replace" inputmode="decimal" value="${x.replace ?? ''}" placeholder="new panel cost"></label><span class="cs-repl-st" data-repl="${p.key}"></span></div><div class="cs-repl-hints noprint" data-hints="${p.key}"></div>`}
      ${p.noCount ? '' : `<label class="cs-upd">U.P.D.<input data-f="upd" value="${esc(x.upd || '')}" placeholder="${t('Unrelated prior damage')}"></label>`}
    </div>`;
  }

  // Renders the sheet into el. opts.back: where "Done" goes back to.
  async function mount(el, sheetId, opts = {}) {
    const [L, sheet] = await Promise.all([layout(), api('GET', '/api/count-sheets/' + sheetId)]);
    const S = { header: { ...sheet.header }, panels: sheet.panels || {}, label: sheet.label };
    const staff = !!sheet.prices; // office and admins: dollars and replace costs
    const cols = { left: L.panels.filter(p => p.col === 'left'), center: L.panels.filter(p => p.col === 'center'), right: L.panels.filter(p => p.col === 'right') };
    const centerHtml = () => {
      const c = k => panelBox(L.panels.find(p => p.key === k), S.panels[k], L.sizes, staff);
      return `${c('hood')}${c('windshield')}<div class="cs-roofrow">${c('l_rail')}${c('roof')}${c('r_rail')}</div><div class="cs-cabrow">${c('lt_cab')}${c('rt_cab')}</div>${c('deck')}`;
    };
    el.innerHTML = `<div class="cs">
      <div class="cs-top"><input class="cs-label" value="${esc(S.label || '')}" title="${t('Name of this sheet')}">
        <span class="cs-tot" id="cs-tot"></span><span class="cs-money" id="cs-money"></span><span class="cs-saved" id="cs-saved">${sheet.updated_at ? t('Saved') : ''}</span>
        <span class="cs-actions noprint">${staff ? '<button type="button" id="cs-move">↪ Move to another job</button>' : ''}<button type="button" class="danger-outline" id="cs-del-top">${t('🗑 Delete')}</button>${sheet.scan ? '' : `<button type="button" id="cs-scan-add">${t('📄 Attach paper sheet')}</button>`}${opts.print ? `<button type="button" id="cs-print">${t('🖨 Print')}</button>` : ''}${staff ? `<button type="button" id="cs-ccc">${t('📤 Estimate for CCC')}</button>` : ''}<button type="button" class="${sheet.finished_at ? '' : 'primary'}" id="cs-finish">${t(sheet.finished_at ? '✓ Finished — reopen' : '✓ Finished counting')}</button></span></div>
      ${staff ? `<form class="cs-move noprint" id="cs-move-form" hidden><label>Move this sheet to job #<input name="job_no" placeholder="e.g. F311" autocomplete="off" required></label><button type="submit" class="primary">Move</button><button type="button" id="cs-move-cancel">Cancel</button><span class="cs-muted">The counts and the paper sheet go with it. The heading fills in from the new job.</span></form>` : ''}
      ${sheet.finished_at ? `<div class="cs-done">${t('Finished by {name} · {when}', { name: esc(sheet.finished_by || ''), when: new Date(sheet.finished_at).toLocaleString(DCLang.locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</div>` : ''}
      ${scanHtml(sheet)}
      <div class="cs-head">${HEAD_ROWS.map(r => `<div class="cs-hrow">${r.filter(k => k in S.header).map(k => `<label class="cs-h cs-h-${k}">${t(k === 'trim' ? 'head|Trim' : HEAD_LABELS[k])}<input data-h="${k}" value="${esc(S.header[k] || '')}"${k === 'vin' ? ' maxlength="17" style="text-transform:uppercase"' : ''}${k === 'date' ? ' type="date"' : ''}></label>`).join('')}</div>`).join('')}
        ${sizeHelp()}<div class="cs-hint noprint">${t('Filled in from the job. Change anything that\'s wrong — a VIN, plate, color, year, make or model the job is missing is saved to the job too.')}</div></div>
      <div class="cs-grid"><div class="cs-col">${cols.left.map(p => panelBox(p, S.panels[p.key], L.sizes, staff)).join('')}</div>
        <div class="cs-col cs-center">${centerHtml()}</div>
        <div class="cs-col">${cols.right.map(p => panelBox(p, S.panels[p.key], L.sizes, staff)).join('')}</div></div>
      <div class="cs-foot noprint">${opts.back ? `<a class="btn" href="${opts.back}">${t('Done')}</a>` : ''}<button type="button" class="link danger" id="cs-del">${t('Delete this sheet')}</button></div>
    </div>`;
    const tot = () => {
      let d = 0, os = 0, n = 0; for (const k in S.panels) { const q = S.panels[k]?.qty || 0; d += q; os += S.panels[k]?.os || 0; if (q) n++; }
      el.querySelector('#cs-tot').textContent = t(n === 1 ? '{d} dents · {n} panel' : '{d} dents · {n} panels', { d, n }) + (os ? t(' · {n} oversize', { n: os }) : '');
    };
    tot();
    // chart prices (office and admins only — techs don't see dollars)
    const showPrices = data => {
      if (!data.prices) return;
      el.querySelectorAll('[data-price]').forEach(d => { d.innerHTML = priceText(data.prices[d.dataset.price]); });
      el.querySelectorAll('[data-repl]').forEach(d => {
        const r = data.prices[d.dataset.repl]?.replace, box = d.closest('[data-panel]');
        box.classList.toggle('cs-over', r?.status === 'over'); box.classList.toggle('cs-close', r?.status === 'close');
        d.className = 'cs-repl-st' + (r ? ' cs-repl-' + r.status : '');
        d.innerHTML = !r ? '' : r.status === 'over' ? `⚠ PDR ${money(r.pdr)} is <b>${money(r.diff)} over</b> replacing` : r.status === 'close' ? `⚠ PDR is ${r.pct}% of replacing — ${money(-r.diff)} under` : r.pdr ? `PDR is ${r.pct}% of replacing` : '';
        if (r && r.auto && r.pdr) d.innerHTML += ` <span class="cs-muted">vs ${r.estimate ? 'est. ' : ''}${money(r.amount)} (${esc(r.src || '')})</span>`;
        if (r && r.partial) d.innerHTML += ' <span class="cs-muted">(dents still to price by hand)</span>';
        const inp = box.querySelector('[data-f="replace"]'); if (inp) inp.placeholder = r && r.auto ? `${r.estimate ? 'est. ' : 'auto '}${money(r.amount)}` : 'new panel cost';
      });
      const m = el.querySelector('#cs-money');
      m.innerHTML = (data.summary.pdr || data.summary.unpriced ? `${money(data.summary.pdr)} by the ${data.matrix && data.matrix.key !== "shop" ? `<b title="Dent matrix for this insurer">${esc(data.matrix.name)}</b>` : "shop chart"}${data.summary.unpriced ? ` · <span class="cs-mce">${data.summary.unpriced} panel${data.summary.unpriced === 1 ? '' : 's'} to price by hand</span>` : ''}` : '')
        + (data.summary.over_replace ? ` · <span class="cs-st cs-st-bad">${data.summary.over_replace} panel${data.summary.over_replace === 1 ? '' : 's'} over the replace cost</span>` : '')
        + (data.summary.close_replace ? ` · <span class="cs-st cs-st-warn">${data.summary.close_replace} close to it</span>` : '');
    };
    const suggestions = () => el.querySelectorAll('[data-suggest]').forEach(b => {
      const p = L.panels.find(pp => pp.key === b.dataset.suggest), x = S.panels[p.key] || {};
      b.hidden = !(x.qty > 0) || p.suggest.every(it => (x.items || {})[it]);
    });
    // suggested replace costs: this job's estimate, past jobs on the same car, the price list
    let HINTS = {};
    const hrsText = x => x ? ` (${[x.labor ? `${x.labor} h body` : '', x.ri ? `${x.ri} h R&I` : '', x.paint ? `${x.paint} h paint` : ''].filter(Boolean).join(' + ')} at $${x.body_rate}/$${x.paint_rate} an hour${x.materials_rate ? `, materials $${x.materials_rate}/paint h` : ''}${x.includes ? ` · R&I: ${esc(x.includes)}` : ''})` : '';
    const hintText = h => `${money(h.amount)} <span>${esc(h.label)}${h.part_price ? ` · part ${money(h.part_price)}${h.labor ? ` + labor ${money(h.labor)}` : ''}${h.paint ? ` + paint ${money(h.paint)}` : ''}${h.materials ? ` + materials ${money(h.materials)}` : ''}` : ''}${hrsText(h.hours)}${h.est ? ` (est. ${h.est.labor_hours} h body + ${h.est.paint_hours} h paint at $${h.est.body_rate}/$${h.est.paint_rate} an hour — usual hours from ${h.est.estimates} of your estimates)` : ''}${h.part_only ? ' · <b>part only — add labor and paint</b>' : ''}</span>`;
    const renderHints = () => el.querySelectorAll('[data-hints]').forEach(d => {
      const k = d.dataset.hints, x = S.panels[k] || {}, list = (HINTS[k] || []).filter(h => Number(h.amount) !== Number(x.replace));
      d.innerHTML = (x.qty || x.os || x.dos) && list.length ? list.slice(0, 2).map((h, i) => `<button type="button" class="cs-hint-btn" data-hint="${k}" data-i="${HINTS[k].indexOf(h)}" title="${esc(h.detail || '')}">Use ${hintText(h)}</button>`).join('') : '';
    });
    if (staff) api('GET', `/api/count-sheets/${sheetId}/replace-hints`).then(h => { HINTS = h || {}; renderHints(); }).catch(() => {});
    showPrices(sheet); suggestions();
    let timer = null, saving = false, again = false;
    const status = t => { const s = el.querySelector('#cs-saved'); if (s) s.textContent = t; };
    async function save(extra = {}) {
      if (saving) { again = true; return; }
      saving = true; status(t('Saving…'));
      try { const r = await api('PUT', '/api/count-sheets/' + sheetId, { header: S.header, panels: S.panels, label: S.label, ...extra }); status(t('Saved')); showPrices(r); if (opts.onSaved) opts.onSaved(r); }
      catch (e) { status(t('Not saved')); fail(e); }
      saving = false;
      if (again) { again = false; save(); }
    }
    const later = () => { status('…'); clearTimeout(timer); timer = setTimeout(save, 700); };
    const panelOf = t => { const box = t.closest('[data-panel]'); const k = box.dataset.panel; S.panels[k] ||= { flags: [], items: {} }; return { box, k, x: S.panels[k] }; };
    const mark = (box, x) => box.classList.toggle('has', (x.qty || 0) > 0 || Object.keys(x.items || {}).length > 0 || !!x.upd);
    el.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.h) { S.header[t.dataset.h] = t.dataset.h === 'vin' ? t.value.toUpperCase() : t.value; return later(); }
      if (t.classList.contains('cs-label')) { S.label = t.value; return later(); }
      if (!t.dataset.f) return;
      const { box, x } = panelOf(t);
      if (t.dataset.f === 'replace') { x.replace = t.value.replace(/[$,\s]/g, ''); x.replace_src = x.replace ? 'Typed in' : null; renderHints(); return later(); }
      x[t.dataset.f] = ['qty', 'os', 'dos'].includes(t.dataset.f) ? (t.value === '' ? null : Math.max(0, parseInt(t.value, 10) || 0)) : t.value;
      mark(box, x); tot(); suggestions(); renderHints(); later();
    });
    el.addEventListener('change', e => { if (e.target.dataset.f === 'size') { const { x } = panelOf(e.target); x.size = e.target.value || null; later(); } });
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !el.contains(b)) return;
      if (b.dataset.hint) {
        const { box, x } = panelOf(b), h = HINTS[b.dataset.hint][b.dataset.i];
        x.replace = h.amount; x.replace_src = h.label;
        box.querySelector('[data-f="replace"]').value = h.amount; renderHints(); return later();
      }
      if (b.dataset.suggest) {
        const { box, x } = panelOf(b); x.items ||= {};
        const p = L.panels.find(pp => pp.key === b.dataset.suggest);
        for (const it of p.suggest) if (!x.items[it]) { x.items[it] = 'R&I'; const ib = box.querySelector(`[data-item="${CSS.escape(it)}"]`); if (ib) { ib.className = 'cs-item v-RI'; ib.querySelector('b').textContent = 'R&I'; } }
        mark(box, x); suggestions(); return later();
      }
      if (b.dataset.flag) { const { x } = panelOf(b); const f = new Set(x.flags || []); f.has(b.dataset.flag) ? f.delete(b.dataset.flag) : f.add(b.dataset.flag); x.flags = [...f]; b.classList.toggle('on'); return later(); }
      if (b.dataset.yn) { const { box, x } = panelOf(b); x[b.dataset.yn] = x[b.dataset.yn] === b.dataset.v ? null : b.dataset.v; box.querySelectorAll(`[data-yn="${b.dataset.yn}"]`).forEach(o => o.classList.toggle('on', x[b.dataset.yn] === o.dataset.v)); return later(); }
      if (b.dataset.item) {
        const { box, x } = panelOf(b); x.items ||= {};
        const cur = x.items[b.dataset.item] || '', nxt = (b.dataset.item === 'Fuel door' ? NEXT_FUEL : NEXT_ITEM)[cur] ?? '';
        if (nxt) x.items[b.dataset.item] = nxt; else delete x.items[b.dataset.item];
        b.className = `cs-item ${nxt ? 'v-' + nxt.replace('&', '') : ''}`; b.querySelector('b').textContent = nxt || '—';
        mark(box, x); return later();
      }
    });
    el.querySelector('#cs-finish').onclick = async () => {
      clearTimeout(timer);
      await save({ finished: !sheet.finished_at });
      toast(t(sheet.finished_at ? 'Sheet reopened' : 'Count finished — the office can see it on the job'));
      if (opts.onChange) opts.onChange(); else mount(el, sheetId, opts);
    };
    // write an estimate from this sheet and download it as an EMS file for CCC ONE's import folder
    const ccc = el.querySelector('#cs-ccc');
    if (ccc) ccc.onclick = async () => {
      let box = el.querySelector('#cs-ccc-box');
      if (box) { box.remove(); return; }
      clearTimeout(timer); await save();
      try {
        const e = await api('GET', `/api/count-sheets/${sheetId}/estimate`);
        const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const rows = e.lines.map(l => l.kind === 'section' ? `<tr class="cs-ccc-sec"><td colspan="4"><b>${h(l.description)}</b></td></tr>`
          : `<tr><td>${h(l.operation || (l.kind === 'misc' ? '#' : ''))}</td><td>${h(l.description)}${l.note ? `<br><small>NOTE: ${h(l.note)}</small>` : ''}${l.needs ? `<br><small class="cs-st cs-st-warn">${h(l.needs)}</small>` : ''}</td><td>${l.qty && l.kind === 'misc' ? l.qty : ''}</td><td style="text-align:right">${l.amount ? money(l.amount) : ''}</td></tr>`).join('');
        box = document.createElement('div'); box.id = 'cs-ccc-box'; box.className = 'cs-ccc noprint';
        box.innerHTML = `<h3>Estimate for CCC ONE</h3>
          ${e.ems.provisional ? '<p class="cs-st cs-st-warn">Test export: written with the standard EMS layout. Once a CCC sample export is loaded (scripts/ems-inspect.js) it will match CCC exactly. Check every line after importing.</p>' : ''}
          ${e.warnings.length ? `<ul>${e.warnings.map(w => `<li>${h(w)}</li>`).join('')}</ul>` : ''}
          <table class="cs-ccc-lines"><tr><th>Oper</th><th>Description</th><th>Qty</th><th>Price</th></tr>${rows}
          <tr><td></td><td>PDR ${money(e.totals.pdr)} · Oversize (Miscellaneous) ${money(e.totals.misc)}</td><td></td><td style="text-align:right"><b>${money(e.totals.grand)}</b></td></tr></table>
          <p><button type="button" class="primary" id="cs-ccc-print">🖨 Print estimate</button> <a class="button" href="/api/count-sheets/${sheetId}/ems.zip">⬇ Download EMS file for CCC ONE</a></p>
          <p><small>Unzip into CCC ONE's EMS import folder (Configure → Machine Settings → File Import → CIECA/EMS Files), then in the workfile choose Estimate → Find EMS Estimate and Update. On cccone.com the CCC ONE Data Transfer app must be running on a Windows PC.</small></p>`;
        ccc.closest('div').after(box);
        box.querySelector('#cs-ccc-print').onclick = () => printEstimate(e);
      } catch (err) { fail(err); }
    };
    const pr = el.querySelector('#cs-print'); if (pr) pr.onclick = async () => { clearTimeout(timer); await save(); document.body.classList.add('printing-sheet'); window.print(); setTimeout(() => document.body.classList.remove('printing-sheet'), 500); };
    el.querySelectorAll('#cs-scan-add, #cs-scan-replace').forEach(b => b.onclick = async () => {
      const f = await pickFile(); if (!f) return;
      b.disabled = true; const was = b.textContent; b.textContent = t('Uploading…');
      try { clearTimeout(timer); await save(); await upload(`/api/count-sheets/${sheetId}/scan`, f); toast(t('Paper sheet attached')); if (opts.onChange) opts.onChange(); else mount(el, sheetId, opts); }
      catch (e) { b.disabled = false; b.textContent = was; fail(e); }
    });
    const del = async () => {
      if (!confirm(t('Delete "{name}"? This can\'t be undone.', { name: S.label }))) return;
      try { clearTimeout(timer); timer = null; await api('DELETE', '/api/count-sheets/' + sheetId); toast(t('Sheet deleted')); if (opts.back) location.hash = opts.back; } catch (e) { fail(e); }
    };
    el.querySelector('#cs-del').onclick = del; el.querySelector('#cs-del-top').onclick = del;
    const mf = el.querySelector('#cs-move-form');
    if (mf) {
      el.querySelector('#cs-move').onclick = () => { mf.hidden = !mf.hidden; if (!mf.hidden) mf.job_no.focus(); };
      el.querySelector('#cs-move-cancel').onclick = () => { mf.hidden = true; };
      mf.onsubmit = async e => {
        e.preventDefault();
        const btn = mf.querySelector('[type=submit]'); btn.disabled = true;
        try {
          clearTimeout(timer); timer = null; await save();
          const r = await api('POST', `/api/count-sheets/${sheetId}/move`, { job_no: mf.job_no.value });
          toast(`Moved to job ${r.job_no}${r.customer ? ' · ' + r.customer : ''}`);
          if (opts.back) opts.back = opts.back.replace(/\d+$/, r.job_id);
          if (opts.onChange) opts.onChange(); else mount(el, sheetId, opts);
        } catch (err) { btn.disabled = false; fail(err); }
      };
    }
    // save before leaving the page
    const flush = () => { if (timer) { clearTimeout(timer); timer = null; save(); } };
    window.addEventListener('hashchange', flush, { once: true });
  }

  // The sheet against the CCC estimate, panel by panel
  const STATUS = { match: ['Matches', 'ok'], more: ['Counted more', 'warn'], fewer: ['Counted fewer', 'warn'], not_on_estimate: ['Not on the estimate', 'bad'], not_counted: ['On the estimate, not counted', 'bad'], no_count_on_estimate: ['No count on the estimate', 'gray'] };
  async function compareHtml(sheetId) {
    const c = await api('GET', `/api/count-sheets/${sheetId}/compare`);
    if (!c.estimate) return `<p class="cs-muted">${t('No CCC estimate imported for this job yet. Once it is, each panel is checked against it here.')}</p>`;
    if (!c.rows.length) return `<p class="cs-muted">${t('Nothing counted yet.')}</p>`;
    const priced = 'sheet_total' in c, cnt = (n, a, b, size) => n ? `${a === b ? a : `${a}–${b}`}${size ? ' ' + esc(tv(size).toLowerCase()) : ''}` : t('no count');
    return `<p class="cs-muted">${t('Against the CCC {doc}', { doc: esc(c.estimate.toLowerCase()) })}${c.differences ? ` — <b>${t(c.differences === 1 ? '{n} panel counted differently' : '{n} panels counted differently', { n: c.differences })}</b>` : ` — ${t('every counted panel matches')}`}.</p>
      ${priced ? `<div class="cs-money-sum">This sheet by the chart: <b>${money(c.sheet_total)}</b> · CCC estimate PDR: <b>${money(c.ccc_total)}</b>${c.below_chart ? ` · <span class="cs-st cs-st-bad">${c.below_chart} panel${c.below_chart === 1 ? '' : 's'} priced ${money(c.below_chart_total)} under the chart</span>` : ''}</div>` : ''}
      <table class="cs-cmp"><tr><th>${t('Panel')}</th><th>${t('Counted')}</th>${priced ? '<th>Chart for this count</th>' : ''}<th>${t('CCC estimate')}</th>${priced ? '<th>Chart for CCC\'s count</th>' : ''}<th></th></tr>
      ${c.rows.map(r => `<tr><td>${esc(tv(r.label))}</td><td>${r.counted ? `${r.counted}${r.size ? ' ' + esc(tv(r.size).toLowerCase()) : ''}${r.os ? ` · ${r.os} OS` : ''}` : '—'}</td>
        ${priced ? `<td>${r.sheet_price !== null && r.sheet_price !== undefined ? money(r.sheet_price) : r.sheet_price_note ? `<span class="cs-mce">${esc(r.sheet_price_note)}</span>` : '—'}</td>` : ''}
        <td>${r.ccc ? `${cnt(r.ccc.max, r.ccc.min, r.ccc.max, r.ccc.size)}${r.ccc.dollars ? ` · ${money(r.ccc.dollars + (r.ccc.oversize_dollars || 0))}${r.ccc.oversize_dollars ? ` <span class="cs-muted">(incl. ${money(r.ccc.oversize_dollars)} OS)</span>` : ''}` : ''}` : '—'}</td>
        ${priced ? `<td>${r.ccc?.chart ? `${money(r.ccc.chart)}${r.ccc.below_chart ? ` <span class="cs-st cs-st-bad">${money(r.ccc.below_chart)} under</span>` : ''}` : '—'}</td>` : ''}
        <td><span class="cs-st cs-st-${STATUS[r.status][1]}">${t(STATUS[r.status][0])}</span></td></tr>`).join('')}</table>
      ${priced ? '<p class="cs-muted">"Chart for CCC\'s count" prices the estimate\'s own dent count and size (and its +25%) from the price chart, not counting oversize — so a panel priced under the chart stands out even if the count matches.</p>' : ''}`;
  }

  // A job's sheets: list + new
  async function listHtml(jobId, link) {
    const list = await api('GET', `/api/jobs/${jobId}/count-sheets`);
    return { list, html: list.length ? `<table class="cs-list">${list.map(s => `<tr><td><a href="${link(s.id)}"><b>${esc(s.label || t('Count sheet'))}</b></a>${s.paper ? ` <span class="cs-st cs-st-gray" title="${t('Has a photo or PDF of the paper sheet')}">${t('📄 paper')}</span>` : ''}<div class="cs-muted">${esc(s.created_by || '')} · ${new Date(s.created_at).toLocaleDateString(DCLang.locale, { month: 'short', day: 'numeric' })}${s.updated_by && s.updated_at ? ` · ${t('last change {name}', { name: esc(s.updated_by) })}` : ''}</div></td>
      <td>${t('{d} dents · {n} panels', { d: s.summary.dents, n: s.summary.panels })}${s.summary.os ? ` · ${s.summary.os} OS` : ''}${s.summary.pdr ? ` · <b>${money(s.summary.pdr)}</b>` : ''}${s.summary.over_replace ? ` <span class="cs-st cs-st-bad">⚠ ${s.summary.over_replace} over replace cost</span>` : ''}</td><td>${s.finished_at ? `<span class="cs-st cs-st-ok">${t('Finished')}</span>` : `<span class="cs-st cs-st-warn">${t('Counting')}</span>`}</td></tr>`).join('')}</table>` : '' };
  }
  async function create(jobId, copyLast) { return (await api('POST', `/api/jobs/${jobId}/count-sheets`, { copy_last: !!copyLast })).id; }
  // The imported estimate against the price chart (office and admins; techs get nothing)
  async function chartCheckHtml(jobId) {
    let c; try { c = await api('GET', `/api/jobs/${jobId}/chart-check`); } catch { return ''; }
    // CCC Self-Audit: estimate labor rates below the shop's profile; and a PDF read whose numbers didn't add up
    const rate = n => '$' + Number(n).toFixed(2);
    const notes = [
      c.audit && c.audit.low.length ? `<div class="cs-flag cs-flag-bad"><b>⚠ CCC Self-Audit: labor rate below ${c.audit.low.some(r => r.from_chart) ? 'your accepted rate' : 'your profile'}.</b> ${c.audit.low.map(r => `${esc(r.category)} is ${rate(r.estimate)}/hr on the estimate, ${rate(r.expected)}/hr ${r.from_chart ? 'on your price chart' : 'in your CCC profile'}${r.dollars ? ` — ${r.hours} hrs × ${rate(r.diff)} = <b>${money(r.dollars)}</b>` : ''}`).join('; ')}.${c.audit.low_total ? ` About <b>${money(c.audit.low_total)}</b> short on labor.` : ''}</div>` : '',
      c.reading && c.reading.bad.length ? `<div class="cs-flag cs-flag-warn"><b>⚠ Some printed totals didn't add up</b> when the ${esc((c.reading.doc_label || 'estimate').toLowerCase())} PDF was read: ${c.reading.bad.map(b => `${esc(b.label)} (printed ${money(b.printed)}, lines add to ${money(b.computed)})`).join('; ')}. Check those lines against the PDF.</div>` : '',
      c.reading && c.reading.pdr_markup ? `<div class="cs-flag cs-flag-warn">This ${esc((c.reading.doc_label || 'estimate').toLowerCase())} prints PDR lines <b>before</b> the add-ons (the +25% / +35% show only as one ${money(c.reading.pdr_markup)} markup), so panels with add-ons look under the chart. Import the <b>Preliminary Estimate</b> PDF for an exact panel-by-panel check.</div>` : '',
    ].join('');
    if (!c.estimate || !c.rows.length) return notes ? `<h3 class="cs-sub">CCC estimate check</h3>${notes}` : '';
    const cnt = r => r.max ? `${r.min === r.max ? r.min : `${r.min}–${r.max}`}${r.size ? ' ' + esc(r.size.toLowerCase()) : ''}` : 'no count';
    return `<h3 class="cs-sub">CCC estimate vs. the price chart</h3>${notes}
      <div class="cs-money-sum">Estimate PDR: <b>${money(c.pdr_total)}</b>${c.under ? ` · <span class="cs-st cs-st-bad">${c.under} panel${c.under === 1 ? '' : 's'} priced ${money(c.under_total)} under the chart</span>` : ' · <span class="cs-st cs-st-ok">nothing priced under the chart</span>'}</div>
      <table class="cs-cmp"><tr><th>Panel</th><th>On the estimate</th><th>Estimate $</th><th>Chart says</th><th></th></tr>
      ${c.rows.map(r => `<tr><td>${esc(r.label)}<div class="cs-muted">${esc(r.lines.join(' · '))}</div></td><td>${cnt(r)}</td>
        <td>${money(r.dollars)}${r.oversize_dollars ? ` <span class="cs-muted">+ ${money(r.oversize_dollars)} OS</span>` : ''}</td>
        <td>${r.chart !== null ? `${money(r.chart)}<div class="cs-muted">${money(r.base)}${r.pct ? ` + ${r.pct}% (${esc(r.adds.join(' + '))})` : ''}</div>` : r.mce ? '<span class="cs-mce">MCE — no chart price</span>' : r.no_count ? '<span class="cs-muted">no dent count on the line</span>' : '—'}</td>
        <td>${r.under ? `<span class="cs-st cs-st-bad">${money(r.under)} under</span>` : r.chart !== null ? '<span class="cs-st cs-st-ok">OK</span>' : ''}</td></tr>`).join('')}</table>
      <p class="cs-muted">Priced from each line's own dent count and size with the chart's add-ons: aluminum / HSS, double panel (not roof rails) and extended panels such as pick-up bedsides each add one — 25% for one, 35% for two or more. Oversize dents are shown separately.</p>`;
  }
  // "Dent count sheets" card for a job page. link(id) gives the address of a sheet.
  async function card(jobId, link) {
    const { list, html } = await listHtml(jobId, link);
    const cmp = list.length ? await compareHtml(list[0].id) : '';
    const check = await chartCheckHtml(jobId);
    return `<div class="card cs-card" data-cs-job="${jobId}"><div class="cs-cardhead"><h2>${t('Dent count sheets')}</h2>
        <span class="cs-actions"><button type="button" class="primary small" data-cs-new="0">${t('＋ New count sheet')}</button><button type="button" class="small" data-cs-upload>${t('⬆ Upload paper sheet')}</button>${list.length ? `<button type="button" class="small" data-cs-new="1">${t('＋ Recount (copy the last one)')}</button>` : ''}</span></div>
      ${html || `<p class="cs-muted">${t('No count sheet yet. Start one to count the dents panel by panel — the heading fills in from this job. Counted on paper? Use <b>Upload paper sheet</b> to add a photo or PDF of it.')}</p>`}
      ${list.length ? `<h3 class="cs-sub">${t('{name} vs. the estimate', { name: esc(list[0].label || t('Latest sheet')) })}</h3>${cmp}` : ''}${check}</div>`;
  }
  function bindCard(root, link) {
    root.querySelectorAll('[data-cs-upload]').forEach(b => b.onclick = async () => {
      const f = await pickFile(); if (!f) return;
      const was = b.textContent; b.disabled = true; b.textContent = t('Uploading and reading…');
      try {
        const jobId = b.closest('[data-cs-job]').dataset.csJob;
        const r = await upload(`/api/jobs/${jobId}/count-sheets/upload`, f);
        toast(r.read ? t(r.read === 1 ? 'Read {n} panel from the paper — check it against the photo' : 'Read {n} panels from the paper — check them against the photo', { n: r.read }) : t('Paper sheet uploaded — type the counts in from it'));
        location.hash = link(r.id);
      } catch (e) { b.disabled = false; b.textContent = was; fail(e); }
    });
    root.querySelectorAll('[data-cs-new]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const jobId = b.closest('[data-cs-job]').dataset.csJob; const id = await create(jobId, b.dataset.csNew === '1'); location.hash = link(id); }
      catch (e) { b.disabled = false; fail(e); }
    });
  }
  return { mount, compareHtml, listHtml, create, card, bindCard, chartCheckHtml };
})();

// A printable estimate worksheet, laid out like the shop's CCC estimates (Line · Oper · Description · Qty · Price ·
// Labor · Paint), to key in from. Blank Labor boxes are for writing in R&I / blend hours from CCC's database.
function printEstimate(e) {
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = n => (n || n === 0) && Number(n) ? Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  const a = e.admin || {}, o = a.owner || {}, v = e.vehicle || {}, t = e.totals || {}, shop = e.shop || {};
  const oper = l => l.kind === 'misc' ? '#' : l.operation === 'Replace' ? 'Repl' : l.operation === 'Blend' ? 'Blnd' : l.operation || '';
  let n = 0;
  const rows = e.lines.map(l => {
    n++;
    if (l.kind === 'section') return `<tr class="sec"><td>${n}</td><td colspan="6">${h(l.description)}</td></tr>`;
    const hrsBox = (l.operation === 'R&I' || l.operation === 'Replace' || l.operation === 'Blend') ? '<span class="box"></span>' : '';
    return `<tr><td>${n}</td><td>${h(oper(l))}</td><td>${h(l.description)}${l.note ? `<div class="note">Note: ${h(l.note)}</div>` : ''}${l.needs ? `<div class="need">⚠ ${h(l.needs)}</div>` : ''}</td>
      <td class="r">${l.kind === 'pdr' || l.kind === 'misc' ? (l.kind === 'misc' ? l.qty || 1 : 1) : ''}</td><td class="r">${$(l.amount)}${l.amount && (l.kind === 'pdr' || l.kind === 'misc') ? ' X' : ''}</td>
      <td class="r">${l.operation === 'Blend' ? '' : hrsBox}</td><td class="r">${l.operation === 'Blend' ? hrsBox : ''}</td></tr>`;
  }).join('');
  const ln = (k, val) => val ? `<div><b>${k}</b> ${h(val)}</div>` : '';
  const w = window.open('', '_blank');
  if (!w) { alert('Allow pop-ups for this site to print the estimate.'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Estimate ${h(a.ro_number || '')} – ${h(o.last || '')}</title><style>
    body { font: 12px/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 24px; }
    h1 { font-size: 18px; margin: 0; } .sub { color: #555; margin-bottom: 10px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 2px 18px; border-top: 2px solid #111; border-bottom: 1px solid #999; padding: 8px 0; margin-bottom: 10px; }
    .veh { font-weight: bold; margin: 4px 0 10px; }
    table { width: 100%; border-collapse: collapse; } th { text-align: left; border-bottom: 2px solid #111; padding: 4px; font-size: 11px; }
    td { padding: 3px 4px; border-bottom: 1px solid #ddd; vertical-align: top; } td.r, th.r { text-align: right; white-space: nowrap; }
    tr.sec td { font-weight: bold; padding-top: 8px; border-bottom: 1px solid #999; } .note { color: #333; font-size: 11px; } .need { color: #a15c00; font-size: 11px; }
    .box { display: inline-block; width: 34px; height: 14px; border: 1px solid #555; }
    .tot { width: 300px; margin: 12px 0 0 auto; } .tot td { border: 0; padding: 2px 4px; } .tot tr.g td { border-top: 2px solid #111; font-weight: bold; }
    .warn { margin-top: 14px; border: 1px solid #e0b35c; background: #fff8e6; padding: 6px 10px; } .warn ul { margin: 4px 0 0 18px; padding: 0; }
    @media print { body { margin: 0.4in; } .noprint { display: none; } tr { page-break-inside: avoid; } }
  </style></head><body>
    <div class="noprint" style="margin-bottom:12px"><button onclick="window.print()">🖨 Print</button></div>
    <h1>${h(shop.name || 'The Dent Center')}</h1><div class="sub">Estimate worksheet for CCC ONE${a.ro_number ? ' · RO ' + h(a.ro_number) : ''} · ${new Date().toLocaleDateString()}</div>
    <div class="grid">
      <div>${ln('Owner:', [o.last, o.first].filter(Boolean).join(', '))}${ln('Phone:', o.phone)}${ln('Address:', [o.address, o.city, o.st, o.zip].filter(Boolean).join(' '))}</div>
      <div>${ln('Insurance:', a.insurer)}${ln('Claim #:', a.claim_number)}${ln('Policy #:', a.policy_no)}${ln('Date of loss:', a.dol)}</div>
      <div>${ln('Written by:', [a.estimator?.first, a.estimator?.last].filter(Boolean).join(' '))}${ln('Deductible:', a.deductible != null ? '$' + $(a.deductible) : '')}</div>
    </div>
    <div class="veh">${h([v.year, v.make, v.model, v.trim].filter(Boolean).join(' '))}${v.vin ? ' · VIN ' + h(v.vin) : ''}${v.mileage ? ' · ' + h(v.mileage) + ' mi' : ''}${v.color ? ' · ' + h(v.color) : ''}</div>
    <table><thead><tr><th>Line</th><th>Oper</th><th>Description</th><th class="r">Qty</th><th class="r">Extended Price $</th><th class="r">Labor</th><th class="r">Paint</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="tot">
      <tr><td>PDR</td><td class="r">${$(t.pdr) || '0.00'}</td></tr>${t.misc ? `<tr><td>Miscellaneous</td><td class="r">${$(t.misc)}</td></tr>` : ''}
      <tr class="g"><td>Total (before CCC labor, parts and tax)</td><td class="r">$${$(t.grand) || '0.00'}</td></tr>
      ${t.deductible != null ? `<tr><td>Deductible</td><td class="r">${$(t.deductible) || '0.00'}</td></tr><tr><td>Insurance pay</td><td class="r">${$(t.insurance_pay)}</td></tr>` : ''}
    </table>
    ${e.warnings?.length ? `<div class="warn"><b>To finish in CCC</b><ul>${e.warnings.map(x => `<li>${h(x)}</li>`).join('')}</ul></div>` : ''}
  </body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
