// PDR price chart page (office console): the chart the count sheets are priced from. Admins can change any price;
// office staff can look. A blank cell (or "MCE") means most cost effective: no set price, priced by hand.
// Uses helpers from app.js (api, esc, toast, fail, $app, ME).
// The tabs on top of the chart pages: insurers → matrix, the shop chart, then each insurer's dent matrix
let DM_LIST = null;
async function pcTabs(on) {
  if (!DM_LIST) DM_LIST = (await api('GET', '/api/dent-matrix')).matrices;
  const short = n => n.replace(/ PDR matrix| matrix/i, '');
  return `<div class="pc-tabs"><a href="#/dent-matrix" class="${on === 'map' ? 'on' : ''}">Insurers → matrix</a><a href="#/price-chart" class="${on === 'shop' ? 'on' : ''}">Shop chart</a>${DM_LIST.map(m => `<a href="#/price-chart/m/${m.key}" class="${on === m.key ? 'on' : ''}">${esc(short(m.name))}</a>`).join('')}</div>`;
}
const PANEL_NAMES = { lt_fender: 'LT fender', rt_fender: 'RT fender', lf_door: 'LF door', rf_door: 'RF door', lr_door: 'LR door', rr_door: 'RR door', lt_quarter: 'LT quarter', rt_quarter: 'RT quarter',
  hood: 'Hood', roof: 'Roof', l_rail: 'L rail', r_rail: 'R rail', lt_cab: 'LT cab corner', rt_cab: 'RT cab corner', deck: 'Deck lid / gate' };

// Dent matrix: which insurer is priced from which matrix (an admin can point any insurer at any matrix, or the shop chart)
async function renderDentMatrix() {
  const d = await api('GET', '/api/dent-matrix'); DM_LIST = d.matrices;
  const admin = ME.role === 'admin';
  const name = k => k === 'shop' ? 'Shop chart' : (d.matrices.find(m => m.key === k)?.name || k);
  const opts = (sel) => `<option value="auto">Automatic</option><option value="shop" ${sel === 'shop' ? 'selected' : ''}>Shop chart</option>${d.matrices.map(m => `<option value="${m.key}" ${sel === m.key ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}`;
  $app.classList.add('wide');
  $app.innerHTML = `<div class="page-head"><div><div class="muted"><a href="#/settings">← Settings</a></div><h1>Dent matrix</h1>
      <div class="sub">Each insurer's own PDR matrix (newest version). When a count sheet is started, the job's <b>INSURANCE</b> picks the matrix its dents are priced from — count sheets, written estimates and the estimate check. Insurers with no matrix use the shop chart.</div>
      ${await pcTabs('map')}</div></div>
    <div class="card"><h2>Matrices</h2><div class="table-wrap"><table><tr><th>Matrix</th><th>Source</th><th></th></tr>
      ${d.matrices.map(m => `<tr><td><a href="#/price-chart/m/${m.key}"><b>${esc(m.name)}</b></a>${m.custom ? ' <span class="badge b-soon">changed</span>' : ''}</td><td class="muted">${esc(m.source)}</td><td><a class="btn small" href="#/price-chart/m/${m.key}">Open</a></td></tr>`).join('')}</table></div></div>
    <div class="card"><h2>Which insurer uses which matrix</h2>
      <p class="help">Automatic matches the insurer's name (State Farm, GEICO, Progressive, Allstate, Farmers, Dent Wizard, DentShark, DentSmart). Pick a matrix to point any other insurer at one — e.g. an insurer whose hail claims go through Dent Wizard.</p>
      <div class="table-wrap"><table><tr><th>Insurer</th><th>Priced from</th>${admin ? '<th>Change</th>' : ''}</tr>
      ${d.insurers.map(i => `<tr><td>${esc(i.name)}</td><td>${i.matrix === 'shop' ? '<span class="muted">Shop chart</span>' : `<b>${esc(name(i.matrix))}</b>`}${i.set ? '' : ' <span class="muted">(automatic)</span>'}</td>
        ${admin ? `<td><select data-ins="${esc(i.name)}">${opts(i.set || 'auto')}</select></td>` : ''}</tr>`).join('') || '<tr><td colspan="3" class="muted">No insurance companies on the vendor list yet.</td></tr>'}</table></div>
      ${admin ? `<div class="actions" style="margin-top:10px"><input id="dm-new" placeholder="Another insurer's name" style="max-width:260px"><select id="dm-new-m">${opts('auto')}</select><button id="dm-add">Add</button></div>` : ''}</div>`;
  if (!admin) return;
  const save = async body => { try { await api('PUT', '/api/dent-matrix/map', body); toast('Saved — new count sheets use it right away'); renderDentMatrix().catch(fail); } catch (e) { fail(e); } };
  $app.querySelectorAll('[data-ins]').forEach(s => s.onchange = () => save({ [s.dataset.ins]: s.value }));
  document.getElementById('dm-add').onclick = () => { const n = document.getElementById('dm-new').value.trim(); if (n) save({ [n]: document.getElementById('dm-new-m').value }); };
}

async function renderPriceChart(which) {
  if (which === 'state-farm') which = 'state_farm';
  const sf = !!which, base = sf ? '/api/price-chart/m/' + which : '/api/price-chart';
  const { chart: c, custom, panel_rows: pr } = await api('GET', base);
  const admin = ME.role === 'admin';
  $app.classList.add('wide');
  const sizeShort = { Dime: 'Dime', Nickel: 'Nkl', Quarter: 'Qtr', Half: 'Half' };
  const table = (from, to) => `<div class="table-wrap"><table class="pc-table">
    <tr><th rowspan="2">Panel</th>${c.brackets.slice(from, to).map(b => `<th colspan="${c.sizes.length}" class="pc-b">${esc(b.label)}<div>${b.min}–${b.max} dents</div></th>`).join('')}<th rowspan="2">Add for R&amp;I</th></tr>
    <tr>${c.brackets.slice(from, to).map(() => c.sizes.map(s => `<th class="pc-s">${esc(sizeShort[s] || s)}</th>`).join('')).join('')}</tr>
    ${c.rows.map(r => `<tr data-row="${r.key}"><td class="pc-row">${esc(r.label)}</td>
      ${c.brackets.slice(from, to).map((_, i) => c.sizes.map((_, si) => { const v = r.prices[from + i][si]; return `<td class="pc-c ${v === null ? 'mce' : ''}">${admin ? `<input data-b="${from + i}" data-s="${si}" value="${v === null ? '' : v}" placeholder="MCE">` : (v === null ? 'MCE' : v)}</td>`; }).join('')).join('')}
      <td class="pc-ri">${admin ? `<input data-ri value="${esc(r.ri || '')}">` : esc(r.ri || '')}</td></tr>`).join('')}</table></div>`;
  const rule = (k, label, unit, help) => `<label class="pc-rule">${label}<span>${unit === '$' ? '$' : ''}<input name="${k}" value="${c[k]}" ${admin ? '' : 'disabled'} inputmode="decimal">${unit === '%' ? '%' : ''}</span><small>${help}</small></label>`;
  const rowLabel = k => c.rows.find(r => r.key === k)?.label || k;
  const usedBy = Object.entries(PANEL_NAMES).map(([p, n]) => `${n} → ${esc(rowLabel((pr || {})[p]))}`).join(' · ');
  $app.innerHTML = `<div class="page-head"><div><div class="muted"><a href="#/settings">← Settings</a></div><h1>${sf ? 'Dent matrix' : 'PDR price chart'}</h1>
      <div class="sub">${esc(c.name || '')}${c.source ? ` · <span class="muted">${esc(c.source)}</span>` : ''}${custom ? ' · <b>changed from the original</b>' : ''}. ${sf ? 'Used for every job whose INSURANCE uses this matrix (see <a href="#/dent-matrix">Insurers → matrix</a>) — count sheets, written estimates and the estimate check.' : 'Used for every insurer with no dent matrix of its own.'} Price = the panel's dent count and size, plus add-ons, plus oversize dents. Blank = MCE (price by hand).</div>
      ${await pcTabs(sf ? which : 'shop')}</div>
      ${admin ? '<div class="actions"><button class="primary" id="pc-save">Save chart</button>' + (custom ? '<button id="pc-reset">Put back the original chart</button>' : '') + '</div>' : ''}</div>
    <div class="card"><h2>Rules</h2>${sf && c.notes ? `<p class="help" style="margin-top:0">${esc(c.notes)}</p>` : ''}<div class="pc-rules">
      ${rule('addon_pct', sf ? 'Upcharge' : 'First add-on', '%', sf ? 'One upcharge on a panel (aluminum / HSS, double panel, big-vehicle roof…)' : 'ALU / HSS, double panel (not roof rails or upper door frames), extended panel')}
      ${rule('second_addon_pct', 'Second add-on', '%', sf ? 'Added when two or more upcharges apply (0 = one upcharge per panel at most)' : 'Two or more add-ons: first + second = 35% at most')}
      ${rule('os_each', 'Oversized dent (OS)', '$', 'Per dent: bigger than a half dollar')}
      ${rule('dos_each', 'Double oversized (DOS)', '$', 'Per dent: bigger than two half dollars')}
      ${rule('corrosion', 'Corrosion protection', '$', sf ? 'Per the matrix (see the rules above)' : 'Per vehicle, when applicable')}
      ${sf ? '</div><p class="help" style="margin:8px 0 0">Labor and paint rates, materials and the close-to-replace warning come from the shop chart.</p>' : `${rule('body_rate', 'Body labor rate', '$', 'Per hour you accept from insurers. A CCC estimate below it is flagged (Self-Audit). Also used to estimate replacing a panel')}
      ${rule('paint_rate', 'Paint labor rate', '$', 'Per hour you accept from insurers for refinish. A CCC estimate below it is flagged. Also used to estimate replacing a panel')}
      ${rule('materials_rate', 'Paint materials rate', '$', 'Per refinish hour (CCC paint supplies). Added to replace prices that have paint hours')}
      ${rule('replace_warn_pct', 'Close-to-replace warning', '%', 'A count sheet flags a panel when its PDR price reaches this % of what replacing it would cost')}</div>`}</div>
    <div class="card">${table(0, 5)}</div>
    <div class="card">${table(5, c.brackets.length)}<p class="help">Blank cells past Medium are MCE — price those panels by hand.</p></div>
    <div class="card"><h2>Which chart row each count-sheet panel uses</h2><p class="help" style="margin:0">${usedBy}.</p></div>`;
  if (!sf) replacePricesCard(admin).catch(fail);
  if (!admin) return;
  document.getElementById('pc-save').onclick = async () => {
    const rows = c.rows.map(r => {
      const tr = $app.querySelectorAll(`tr[data-row="${r.key}"]`);
      const prices = r.prices.map(b => [...b]);
      tr.forEach(t => t.querySelectorAll('input[data-b]').forEach(i => { prices[i.dataset.b][i.dataset.s] = i.value.trim() === '' ? null : i.value.trim(); }));
      const ri = tr[0]?.querySelector('[data-ri]')?.value ?? r.ri;
      return { key: r.key, ri, prices };
    });
    const body = { rows }; for (const k of ['addon_pct', 'second_addon_pct', 'os_each', 'dos_each', 'corrosion', 'body_rate', 'paint_rate', 'materials_rate', 'replace_warn_pct']) { const el = $app.querySelector(`[name="${k}"]`); if (el) body[k] = el.value; }
    try { await api('PUT', base, body); toast(`${sf ? c.name : 'Price chart'} saved — count sheets use it right away`); renderPriceChart(which).catch(fail); } catch (e) { fail(e); }
  };
  const reset = document.getElementById('pc-reset');
  if (reset) reset.onclick = async () => { if (!confirm('Put back the original chart? Your changes to prices and rules are removed.')) return; try { await api('DELETE', base); toast('Original chart restored'); renderPriceChart(which).catch(fail); } catch (e) { fail(e); } };
}

// Replace prices: what a new panel costs (part + labor + paint), so a count sheet can warn when PDR gets close to replacing.
// Imported from a CSV: a parts catalog, or the shop's own parts history. Past jobs' CCC estimates are used on their own.
const RP_TEMPLATE = 'Make,Model,Year from,Year to,Part,Description,Part #,Part price,Labor,Paint,Total,Labor hours,R&I hours,Paint hours,Includes\nHonda,HR-V,2016,2022,Hood,Hood panel,60100-T7A-A90ZZ,850,180,320,,,,,\nToyota,Tacoma,2018,2018,Roof,Roof panel,,1042.91,,,,19.5,6.6,3.9,Headliner 3.4 · Back glass 3.0 · High mount lamp 0.2\n,,,,Roof,Any car (fallback),,,,,2500,,,,\n';
async function replacePricesCard(admin) {
  const card = document.createElement('div'); card.className = 'card'; card.id = 'rp-card';
  $app.appendChild(card);
  // the fallback when a car isn't on the list: the middle all-in replace price per vehicle type, from the list itself
  const avgTable = d => {
    const A = d.averages || {}, T = ['car', 'small_suv', 'big_suv', 'truck', 'all'].filter(t => Object.keys(A).some(k => k.startsWith(t + '|')));
    if (!T.length) return '';
    const P = ['hood', 'roof', 'deck', 'fender', 'front_door', 'rear_door', 'quarter'].filter(p => T.some(t => A[`${t}|${p}`]));
    const cell = a => a ? `<b>$${a.amount.toLocaleString()}</b><br><small class="muted">$${a.low.toLocaleString()}–$${a.high.toLocaleString()} · ${a.n}</small>` : '<span class="muted">—</span>';
    return `<p class="help"><b>Estimated replace cost by vehicle type</b> — used on a count sheet when the car has no price of its own (marked "Est."). It's the middle of the all-in prices on this list (part + labor + paint + materials at the rates above), so it updates as prices are added.</p>
      <div class="table-wrap"><table><tr><th>Vehicle type</th>${P.map(p => `<th>${esc(d.parts[p] || p)}</th>`).join('')}</tr>
      ${T.map(t => `<tr><td>${esc((d.types || {})[t] || t)}</td>${P.map(p => `<td>${cell(A[`${t}|${p}`])}</td>`).join('')}</tr>`).join('')}</table></div>`;
  };
  const load = async () => {
    const d = await api('GET', '/api/replace-prices');
    const yr = r => r.year_from && r.year_to && r.year_from !== r.year_to ? `${r.year_from}–${r.year_to}` : r.year_from || r.year_to || '';
    const m = n => n === null || n === undefined ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    card.innerHTML = `<h2>Replace prices</h2>
      <p class="help">What a new panel would cost — part + labor + paint. On a count sheet, each panel shows a <b>Replace $</b> box, and turns red when the PDR price is at or over it, so the count can be brought down or priced by hand. Suggestions come from the job's own CCC estimate, past jobs on the same make and model, this list, then the vehicle-type average below. A panel with no Replace $ typed in is compared to the best of those automatically.</p>
      <p class="help">Import a CSV from a parts catalog or your own parts history. Columns (any order): <b>Make, Model, Year</b> (or Year from / Year to), <b>Part</b> or <b>Description</b> (hood, roof, fender, front door, rear door, quarter, deck lid…), Part #, <b>Part price</b>, Labor, Paint, <b>Total</b> — or hours from CCC instead of dollars: <b>Labor hours</b> (body, to replace the panel), <b>R&I hours</b> (what comes off with it), <b>Paint hours</b> (refinish incl. clear coat), Includes. Hours are priced at the labor and materials rates above, so changing a rate reprices the list. Leave Make and Model blank for a price that fits any car. With no Total, it's part + labor + paint.</p>
      ${admin ? `<div class="actions" style="margin:8px 0"><button class="primary" id="rp-import">⬆ Import a CSV</button><label style="display:inline-flex;gap:6px;align-items:center;margin:0 8px"><input type="checkbox" id="rp-replace" style="width:auto;margin:0"> Replace the whole list</label><button id="rp-template">Download a template</button>${d.count ? '<button class="link danger" id="rp-clear">Delete the whole list</button>' : ''}</div>` : ''}
      ${Object.keys(d.hours || {}).length ? `<p class="help"><b>Usual hours to replace a panel</b>, from the Replace lines on your CCC estimates — added to part-only prices at the labor rates above: ${Object.entries(d.hours).map(([p, h]) => `${esc(d.parts[p] || p)} ${h.labor} h body + ${h.paint} h paint <span class="muted">(${h.estimates})</span>`).join(' · ')}</p>` : '<p class="help">Part-only prices get the usual body and paint hours added once at least two imported CCC estimates have a Replace line for that part.</p>'}
      ${avgTable(d)}
      ${d.count ? `<p class="help"><b>${d.count}</b> price${d.count === 1 ? '' : 's'} on the list${d.count > d.rows.length ? ` (showing ${d.rows.length})` : ''}.</p>
      <div class="table-wrap"><table><tr><th>Car</th><th>Part</th><th>Description</th><th>Part #</th><th>Part</th><th>Hours</th><th>Labor</th><th>Paint</th><th>Materials</th><th>Total</th><th>From</th>${admin ? '<th></th>' : ''}</tr>
      ${d.rows.map(r => `<tr><td>${esc([yr(r), r.make, r.model].filter(Boolean).join(' ') || 'Any car')}</td><td>${esc(d.parts[r.part] || r.part)}</td><td>${esc(r.description || '')}</td><td>${esc(r.part_no || '')}</td>
        <td>${m(r.part_price)}</td><td class="muted"${r.hours?.includes ? ` title="R&I: ${esc(r.hours.includes)}"` : ''}>${r.hours ? esc([r.hours.labor ? `${r.hours.labor} body` : '', r.hours.ri ? `${r.hours.ri} R&I` : '', r.hours.paint ? `${r.hours.paint} paint` : ''].filter(Boolean).join(' · ')) : ''}</td><td>${m(r.labor)}</td><td>${m(r.paint)}</td><td>${m(r.materials)}</td><td><b>${m(r.total)}</b>${r.part_only ? ' <span class="badge b-soon" title="No labor or paint in the file">part only</span>' : ''}</td><td class="muted">${esc(r.source || '')}</td>
        ${admin ? `<td><button class="link danger" data-rp-del="${r.id}">✕</button></td>` : ''}</tr>`).join('')}</table></div>` : '<p class="muted">No replace prices imported yet.</p>'}`;
    if (!admin) return;
    card.querySelector('#rp-template').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([RP_TEMPLATE], { type: 'text/csv' })); a.download = 'replace-prices-template.csv'; a.click(); };
    card.querySelector('#rp-import').onclick = () => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = '.csv,text/csv,.txt';
      i.onchange = async () => {
        const f = i.files[0]; if (!f) return;
        const replace = card.querySelector('#rp-replace').checked;
        if (replace && !confirm('Replace the whole list with this file?')) return;
        try {
          const res = await fetch(`/api/replace-prices/import?filename=${encodeURIComponent(f.name)}${replace ? '&replace=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: await f.text() });
          const r = await res.json(); if (!res.ok) throw new Error(r.error || 'Import failed');
          toast(`Added ${r.added} price${r.added === 1 ? '' : 's'}${r.skipped.length ? ` · skipped ${r.skipped.length} row${r.skipped.length === 1 ? '' : 's'} with no part or price` : ''}${r.part_only ? ` · ${r.part_only} are part price only` : ''}`);
          load().catch(fail);
        } catch (e) { fail(e); }
      };
      i.click();
    };
    const clr = card.querySelector('#rp-clear');
    if (clr) clr.onclick = async () => { if (!confirm('Delete every replace price on the list? This can\'t be undone.')) return; try { await api('DELETE', '/api/replace-prices'); toast('List deleted'); load().catch(fail); } catch (e) { fail(e); } };
    card.querySelectorAll('[data-rp-del]').forEach(b => b.onclick = async () => { try { await api('DELETE', '/api/replace-prices/' + b.dataset.rpDel); load().catch(fail); } catch (e) { fail(e); } });
  };
  await load();
}
