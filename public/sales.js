// Sales fleet — rental cars that have been moved over to be sold.
// Uses helpers from app.js (api, esc, toast, fail, money, miles, fmtDate, vname, formData) and integrations.js (modal).

const SALE_STATUS = { for_sale: ['For sale', 'b-ok'], pending: ['Sale pending', 'b-soon'], sold: ['Sold', 'b-retired'] };
const saleBadge = s => SALE_STATUS[s] ? `<span class="badge ${SALE_STATUS[s][1]}">${SALE_STATUS[s][0]}</span>` : '';
let salesFilter = 'active';

async function shrinkImage(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, 2000 / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
}

async function renderSales() {
  const list = await api('GET', '/api/sales');
  const yr = META.today.slice(0, 4);
  const forSale = list.filter(v => v.sale_status === 'for_sale'), pending = list.filter(v => v.sale_status === 'pending');
  const soldYr = list.filter(v => v.sale_status === 'sold' && (v.sold_date || '').startsWith(yr));
  const sum = (a, f) => a.reduce((t, v) => t + (f(v) || 0), 0);
  $app.innerHTML = `
  <div class="page-head"><div><h1>Sales fleet</h1><div class="sub">Rental cars being sold. To add one, open the car in the <a href="#/">Fleet</a> and click <b>Move to sales fleet</b>.</div></div></div>
  <div class="grid tiles">
    <div class="tile"><div class="label">For sale</div><div class="value">${forSale.length}</div><div class="hint">${money(sum(forSale, v => v.asking_price))} asking</div></div>
    <div class="tile"><div class="label">Sale pending</div><div class="value">${pending.length}</div><div class="hint">${money(sum(pending, v => v.asking_price))}</div></div>
    <div class="tile"><div class="label">Sold in ${yr}</div><div class="value">${soldYr.length}</div><div class="hint">${money(sum(soldYr, v => v.sold_price))} total</div></div>
    <div class="tile"><div class="label">Profit on ${yr} sales</div><div class="value" style="color:${sum(soldYr, v => v.profit) < 0 ? 'var(--red)' : 'var(--green)'}">${money(sum(soldYr, v => v.profit))}</div><div class="hint">sale price − purchase − maintenance + rental income</div></div>
  </div>
  <div class="card">
    <div class="toolbar"><div class="seg" id="sseg">${[['active', 'For sale & pending'], ['sold', 'Sold'], ['all', 'All']].map(([k, l]) => `<button data-f="${k}" class="${salesFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div id="sgrid" class="sale-grid"></div>
  </div>`;
  const draw = () => {
    const rows = list.filter(v => salesFilter === 'all' || (salesFilter === 'sold') === (v.sale_status === 'sold'));
    document.getElementById('sgrid').innerHTML = rows.length ? rows.map(v => `
      <a class="sale-card" href="#/sales/${v.id}">
        <div class="sale-img">${v.cover ? `<img src="${v.cover}" alt="" loading="lazy">` : '<span>No photos yet</span>'}${saleBadge(v.sale_status)}${v.listed ? '<span class="badge b-ok sale-web" title="On the website">🌐 Online</span>' : ''}</div>
        <div class="sale-body">
          <div class="sale-title">${esc(vname(v))}</div>
          <div class="muted" style="font-size:13px">${esc(v.unit)}${v.color ? ' · ' + esc(v.color) : ''} · ${miles(v.current_mileage)}</div>
          <div class="sale-price">${v.sale_status === 'sold' ? `Sold ${money(v.sold_price)}` : v.asking_price ? money(v.asking_price) : '<span class="muted" style="font-size:14px">No price yet</span>'}</div>
          <div class="help">${v.sale_status === 'sold' ? `${fmtDate(v.sold_date)}${v.buyer_name ? ' · ' + esc(v.buyer_name) : ''}` : `${v.days_listed ?? 0} day${v.days_listed === 1 ? '' : 's'} in sales · ${v.photos.length} photo${v.photos.length === 1 ? '' : 's'}`}
            ${v.profit != null ? ` · <span style="color:${v.profit < 0 ? 'var(--red)' : 'var(--green)'}">${v.profit < 0 ? '' : '+'}${money(v.profit)} profit</span>` : ''}</div>
        </div></a>`).join('') : `<p class="muted" style="padding:10px">${salesFilter === 'sold' ? 'No cars sold yet.' : 'No cars in the sales fleet. Open a car in the Fleet and click “Move to sales fleet”.'}</p>`;
  };
  draw();
  document.querySelectorAll('#sseg button').forEach(b => b.onclick = () => { salesFilter = b.dataset.f; document.querySelectorAll('#sseg button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
}

async function renderSaleCar(id) {
  const v = await api('GET', '/api/sales/' + id);
  const maint = v.cost_basis - (v.acquired_price || 0);
  const sel = (name, label, opts) => `<div><label>${label}<select name="${name}"><option value="">—</option>${opts.map(o => `<option ${v[name] === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>`;
  const f = (name, label, attrs = '') => `<div><label>${label}<input name="${name}" value="${esc(v[name] ?? '')}" ${attrs}></label></div>`;
  $app.innerHTML = `
  <div class="page-head">
    <div><div class="muted"><a href="#/sales">← Sales fleet</a></div><h1>${esc(vname(v))} ${saleBadge(v.sale_status)}</h1>
      <div class="sub">${esc(v.unit)}${v.plate ? ' · Plate ' + esc(v.plate) : ''}${v.vin ? ' · VIN ' + esc(v.vin) : ''} · in sales since ${fmtDate((v.moved_to_sales_at || '').slice(0, 10))}</div></div>
    <div class="actions">
      ${v.sale_status === 'for_sale' ? '<button id="st-pending">Mark sale pending</button>' : ''}
      ${v.sale_status !== 'sold' ? '<button class="primary" id="st-sold">Mark sold…</button>' : '<button id="st-unsold">Sale fell through</button>'}
      ${v.sale_status === 'pending' ? '<button id="st-forsale">Back to For sale</button>' : ''}
      <a class="btn" href="#/v/${v.id}">Maintenance history</a>
    </div>
  </div>
  ${v.sale_status === 'sold' ? `<div class="alert green" style="background:#e8f6ee;border-color:#9fd5b5">Sold ${fmtDate(v.sold_date)} for <b>${money(v.sold_price)}</b>${v.buyer_name ? ' to ' + esc(v.buyer_name) : ''}${v.buyer_phone ? ' (' + esc(v.buyer_phone) + ')' : ''}.</div>` : ''}

  <div class="card"><h2>Photos <span class="muted" style="font-size:13px;font-weight:400">· the first photo is the main one</span></h2>
    <div class="sale-photos" id="sph">${v.photos.map((ph, k) => `<div class="sp ${k === 0 ? 'cover' : ''}"><a href="${ph.url}" target="_blank"><img src="${ph.url}" alt=""></a>
      <div class="sp-tools">${k === 0 ? '<span>★ Main photo</span>' : `<button class="small" data-cover="${ph.id}">Make main</button>`}<button class="small danger" data-delp="${ph.id}" title="Delete photo">✕</button></div></div>`).join('')}
      <label class="sp sp-add"><input type="file" accept="image/*" multiple hidden id="spfile"><span>＋ Add photos</span><small>Select several at once</small></label></div>
    <div class="help" id="spmsg"></div>
  </div>

  <div class="grid two">
    <form class="card" id="slf" style="margin:0"><h2>Listing details</h2>
      <div class="row">${f('asking_price', 'Asking price ($)', 'inputmode="decimal"')}${f('current_mileage', 'Mileage', 'type="number" min="0"')}</div>
      <div class="row">${f('color', 'Color')}${f('vin', 'VIN', 'maxlength="17" style="text-transform:uppercase"')}</div>
      <div class="row">${sel('title_status', 'Title', ['Clean', 'Rebuilt', 'Salvage', 'Lien'])}${sel('sale_condition', 'Condition', ['Excellent', 'Good', 'Fair', 'Rough'])}</div>
      <label>Description for buyers<textarea name="sale_description" rows="5" placeholder="One owner fleet car, regular oil changes, new tires in March…">${esc(v.sale_description || '')}</textarea></label>
      <label>Features<input name="sale_features" value="${esc(v.sale_features || '')}" placeholder="Backup camera, Bluetooth, cruise control"></label>
      <label>Internal notes (not shown to buyers)<textarea name="sale_notes" rows="2">${esc(v.sale_notes || '')}</textarea></label>
      <div class="actions"><button class="primary">Save</button></div>
    </form>
    <div>
      <div class="card" style="margin-top:0"><h2>The numbers</h2>
        <table class="kv">
          <tr><th>Bought for</th><td>${money(v.acquired_price)}${v.acquired_date ? ` <span class="muted">(${fmtDate(v.acquired_date)})</span>` : ''}</td></tr>
          <tr><th>Maintenance &amp; repairs</th><td>${money(maint)} <span class="muted">(${v.records.length} records)</span></td></tr>
          <tr><th>Total in the car</th><td>${money(v.cost_basis)}</td></tr>
          <tr><th>Rental income</th><td style="color:var(--green)">− ${money(v.rental_income)} <span class="muted">(${v.rental_jobs} rental${v.rental_jobs === 1 ? '' : 's'}, paid by insurance)</span></td></tr>
          <tr><th>Net cost</th><td><b>${money(v.net_cost)}</b></td></tr>
          <tr><th>${v.sale_status === 'sold' ? 'Sold for' : 'Asking'}</th><td><b>${money(v.sale_status === 'sold' ? v.sold_price : v.asking_price)}</b></td></tr>
          <tr><th>${v.sale_status === 'sold' ? 'Profit' : 'Profit at asking'}</th><td><b style="color:${(v.profit || 0) < 0 ? 'var(--red)' : 'var(--green)'}">${v.profit == null ? '—' : money(v.profit)}</b></td></tr>
        </table>
        <div class="help" style="margin-top:6px">Profit = sale price − (purchase + maintenance − rental income).${v.rental_unknown ? ` ${v.rental_unknown} rental${v.rental_unknown === 1 ? ' has' : 's have'} no days or rate yet, so they aren't counted.` : ''} <a href="#/v/${v.id}">See each rental →</a></div>
      </div>
      <div class="card"><h2>Website listing ${v.listed ? '<span class="badge b-ok">On the website</span>' : ''}</h2>
        ${v.sale_status === 'sold' ? '<p class="muted" style="margin:0">Sold cars come off the website automatically.</p>'
          : v.listed ? `<p class="muted" style="margin:0 0 10px">Showing on <b>Fleet Sales</b> at dentcenterphoenix.com since ${fmtDate((v.listed_at || '').slice(0, 10))}, with ${v.photos.length} photo${v.photos.length === 1 ? '' : 's'}, the asking price and the description. Changes you save here show up right away.${v.sale_status === 'pending' ? ' Buyers see it marked <b>Sale pending</b>.' : ''}</p>
            <div class="actions"><a class="btn" href="/site/fleet-sales?car=${v.id}" target="_blank" rel="noopener">View on website ↗</a><button id="unlist">Take off website</button></div>`
          : `<p class="muted" style="margin:0 0 10px">One click posts this car — photos, asking price, mileage, description and features — on the <b>Fleet Sales</b> page of dentcenterphoenix.com. Costs, plate, unit number and internal notes are never shown.</p>
            <button class="primary" id="list">🌐 List on website</button>`}
      </div>
      ${v.sale_status !== 'sold' ? `<div class="card"><h2>Changed your mind?</h2><p class="muted" style="margin:0 0 10px">Put this car back in the rental fleet. It comes back as <b>Dirty</b> so it gets cleaned before it goes out.</p>
        <button id="back">Move back to rental fleet</button></div>` : ''}
    </div>
  </div>`;

  const web = async listed => { try { await api('POST', `/api/sales/${id}/website`, { listed }); toast(listed ? 'Listed on the website 🌐' : 'Taken off the website'); renderSaleCar(id); } catch (err) { fail(err); } };
  document.getElementById('list')?.addEventListener('click', () => web(true));
  document.getElementById('unlist')?.addEventListener('click', () => confirm('Take this car off the website?') && web(false));
  const setStatus = async body => { try { await api('PUT', '/api/sales/' + id, body); toast('Saved'); renderSaleCar(id); } catch (err) { fail(err); } };
  document.getElementById('slf').onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/sales/' + id, formData(e.target)); toast('Listing saved'); renderSaleCar(id); } catch (err) { fail(err); } };
  document.getElementById('st-pending')?.addEventListener('click', () => setStatus({ sale_status: 'pending' }));
  document.getElementById('st-forsale')?.addEventListener('click', () => setStatus({ sale_status: 'for_sale' }));
  document.getElementById('st-unsold')?.addEventListener('click', () => confirm('Put this car back up for sale?') && setStatus({ sale_status: 'for_sale' }));
  document.getElementById('st-sold')?.addEventListener('click', () => {
    const m = modal(`<h2>Mark ${esc(vname(v))} sold</h2><form id="sold">
      <div class="row"><div><label>Sold for ($) *<input name="sold_price" inputmode="decimal" required value="${esc(v.asking_price ?? '')}"></label></div>
        <div><label>Date sold<input type="date" name="sold_date" value="${META.today}"></label></div></div>
      <div class="row"><div><label>Buyer name<input name="buyer_name"></label></div><div><label>Buyer phone<input name="buyer_phone" type="tel"></label></div></div>
      <div class="actions"><button class="primary">Mark sold</button><button type="button" id="sx">Cancel</button></div></form>`);
    m.el.querySelector('#sx').onclick = m.close;
    m.el.querySelector('#sold').onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/sales/' + id, { ...formData(e.target), sale_status: 'sold' }); m.close(); toast('Marked sold 🎉'); renderSaleCar(id); } catch (err) { fail(err); } };
  });
  document.getElementById('back')?.addEventListener('click', async () => {
    if (!confirm(`Move ${v.unit} back to the rental fleet?`)) return;
    try { await api('POST', `/api/vehicles/${id}/back-to-fleet`); toast(`${v.unit} is back in the rental fleet`); location.hash = '#/v/' + id; } catch (err) { fail(err); }
  });
  // photos
  const msg = document.getElementById('spmsg');
  document.getElementById('spfile').onchange = async e => {
    const files = [...e.target.files]; let done = 0;
    for (const file of files) {
      msg.textContent = `Uploading ${done + 1} of ${files.length}…`;
      try {
        const blob = await shrinkImage(file);
        const r = await fetch(`/api/vehicles/${id}/sale-photos`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Upload failed');
        done++;
      } catch (err) { fail(err); }
    }
    toast(`${done} photo${done === 1 ? '' : 's'} added`); renderSaleCar(id);
  };
  document.querySelectorAll('[data-cover]').forEach(b => b.onclick = async () => { try { await api('POST', `/api/vehicle-photos/${b.dataset.cover}/cover`); renderSaleCar(id); } catch (err) { fail(err); } });
  document.querySelectorAll('[data-delp]').forEach(b => b.onclick = async () => { if (!confirm('Delete this photo?')) return; try { await api('DELETE', `/api/vehicle-photos/${b.dataset.delp}`); renderSaleCar(id); } catch (err) { fail(err); } });
}

// "Move to sales fleet" from a rental car's page
function moveToSales(v, currentJob) {
  if (currentJob) { toast(`${v.unit} is still the rental on job ${currentJob.number}. Take it off that job first.`, true); return; }
  const m = modal(`<h2>Move ${esc(v.unit)} to the sales fleet</h2>
    <p class="muted" style="margin-top:0">${esc(vname(v))} leaves the rental fleet: no more oil, registration or insurance reminders, and it won't show up when assigning rentals. Its maintenance history stays with it. You can move it back any time before it sells.</p>
    <form id="tsf"><div class="row"><div><label>Asking price ($)<input name="asking_price" inputmode="decimal" placeholder="Can be set later"></label></div>
      <div><label>Current mileage<input name="current_mileage" type="number" min="0" value="${v.current_mileage ?? ''}"></label></div></div>
      <label>Description for buyers (optional)<textarea name="sale_description" rows="3"></textarea></label>
      <div class="actions"><button class="primary">Move to sales fleet</button><button type="button" id="tsx">Cancel</button></div></form>`);
  m.el.querySelector('#tsx').onclick = m.close;
  m.el.querySelector('#tsf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', `/api/vehicles/${v.id}/to-sales`, formData(e.target)); m.close(); toast(`${v.unit} moved to the sales fleet — add photos next`); location.hash = '#/sales/' + v.id; } catch (err) { fail(err); }
  };
}
