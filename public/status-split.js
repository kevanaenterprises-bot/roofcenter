// Settings → Split task status (#/status-split, admins): CURRENT TASK STATUS becomes CAR STATUS + PAPERWORK STATUS.
// Shows every job's old status next to what it becomes, then Apply (once) or Undo. Server: /api/status-split.
async function renderStatusSplit() {
  const d = await api('GET', '/api/status-split');
  const chips = (v, list) => String(v || '').split(/\s*;\s*/).filter(Boolean).map(s => {
    const c = (list.find(x => x.value === s) || {}).color || '#eef1f4';
    return `<span class="st-chip" style="background:${esc(c)}">${esc(s)}</span>`;
  }).join('') || '<span class="muted">—</span>';
  const oldList = d.done ? [] : (await api('GET', '/api/lists')).lists.task_status;
  const groups = { paperwork: [], accounting: [], complete: [], '': [] };
  d.paperworkList.forEach(p => (groups[p.grp || ''] || groups['']).push(p));
  const changed = d.rows.filter(r => r.changed);
  const sheetOld = d.sheet.connected && d.sheet.version < d.sheet.needs;
  let onlyChanged = true;
  const table = () => {
    const rows = onlyChanged ? changed : d.rows;
    return `<table class="split-table"><tr><th>Job</th><th>Customer · vehicle</th><th>Old CURRENT TASK STATUS</th><th>→ CAR STATUS</th><th>→ PAPERWORK STATUS</th></tr>
      ${rows.map(r => `<tr class="${r.changed ? '' : 'same'}"><td><a href="#/jobs/${r.id}">${esc(r.number)}</a>${r.gone ? '<div class="muted" style="font-size:11px">gone</div>' : ''}</td>
        <td>${esc(r.name || '')}<div class="muted" style="font-size:12px">${esc(r.vehicle || '')}</div></td>
        <td>${chips(r.old, oldList)}</td><td>${chips(r.car, d.carList)}</td>
        <td>${chips(r.paperwork, d.paperworkList)}${r.notes.length ? `<div class="note">${r.notes.map(esc).join('<br>')}</div>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">No jobs change.</td></tr>'}</table>`;
  };
  $app.innerHTML = `
    <div class="page-head"><div><div class="muted"><a href="#/settings">← Settings</a></div><h1>Split task status</h1>
      <div class="sub">CURRENT TASK STATUS becomes two columns: <b>CAR STATUS</b> (where the car is in the shop) and <b>PAPERWORK STATUS</b> (insurance paperwork and accounting, in one dropdown). Both let you tick more than one.</div></div></div>
    ${d.done ? `<div class="card" style="border-left:4px solid #2e9e5b"><h2 style="margin-top:0">✓ The statuses are split</h2>
        <p>Everyone now sees CAR STATUS and PAPERWORK STATUS, with the 📄 Paperwork open and 💵 Money to collect tabs on the Customers sheet.</p>
        ${d.canUndo ? `<p class="help">Something wrong? <b>Undo</b> puts back every job's old CURRENT TASK STATUS and the old list. Status changes made since the split are lost.</p><button class="danger" id="ssundo">Undo the split</button>` : ''}</div>`
    : `${d.sheet.connected ? `<div class="card" style="border-left:4px solid ${sheetOld ? '#e0a800' : '#2e9e5b'}"><h2 style="margin-top:0">Step 1 · The Google Sheet</h2>
        ${sheetOld ? `<p>⚠ <b>Update the sheet's script first</b> (it's on version ${d.sheet.version || '?'}, this needs ${d.sheet.needs}):</p>` : `<p>✓ The sheet's script is up to date (version ${d.sheet.version}). If you haven't yet:</p>`}
        <ol><li>${sheetOld ? `Open the Google Sheet → <b>Extensions → Apps Script</b>, replace everything in <code>Code.gs</code> with <a href="/api/integrations/gsheet/script" target="_blank">the new script</a>, and click 💾 Save. Reload the sheet.` : 'Open the Google Sheet.'}</li>
        <li>In the sheet: <b>Dent Center → Set up CAR STATUS + PAPERWORK STATUS columns</b>. It renames CURRENT TASK STATUS to CAR STATUS on every month tab, adds PAPERWORK STATUS next to it, and sets both dropdowns and colors.</li>
        <li>Come back here and click <b>Apply</b> right away, so nobody types the old statuses in between.</li></ol></div>` : ''}
      <div class="card"><h2 style="margin-top:0">${d.sheet.connected ? 'Step 2 · ' : ''}Check the new statuses</h2>
        <div class="grid two">
          <div><div class="cf-title">🚗 Car status</div><div class="split-legend">${d.carList.map(c => chips(c.value, d.carList)).join('')}</div>
            <p class="help">Gray = not here yet · light blue = intake · yellow = ready to work · blue = being worked on · orange = stuck waiting · purple = body shop · teal = finishing · green = ready to deliver / delivered · red = stop · pink = warranty.</p></div>
          <div><div class="cf-title">📄 Paperwork status</div>
            <div class="ms-group" style="padding-left:0">Paperwork (insurance)</div><div class="split-legend">${groups.paperwork.map(c => chips(c.value, d.paperworkList)).join('')}</div>
            <div class="ms-group" style="padding-left:0">Accounting</div><div class="split-legend">${groups.accounting.map(c => chips(c.value, d.paperworkList)).join('')}</div>
            <div class="split-legend" style="margin-top:8px">${[...groups.complete, ...groups['']].map(c => chips(c.value, d.paperworkList)).join('')}</div>
            <p class="help">Darker = something we need to do · lighter = sent, waiting on someone else · green = complete.</p></div>
        </div>
        <p class="help">You can rename, recolor or add choices afterwards on <a href="#/lists">Edit dropdown lists</a>.</p></div>
      <div class="card"><div class="toolbar"><h2 style="margin:0;flex:1">${d.sheet.connected ? 'Step 3 · ' : ''}What each job becomes</h2>
          <label style="font-weight:600;font-size:13px"><input type="checkbox" id="ssall"> Show jobs that don't change too</label></div>
        <p class="help">${changed.length} of ${d.rows.length} jobs change. Orange notes explain anything that isn't a straight swap.</p>
        <div id="sstable" style="max-height:60vh;overflow:auto">${table()}</div>
        <div class="toolbar" style="margin-top:12px"><span class="help" style="flex:1">Apply changes the jobs and the list for everyone, and sends the new statuses to the Google Sheet. You can undo it here afterwards.</span>
          <button class="primary" id="ssapply">Apply: split the statuses</button></div></div>`}`;
  document.getElementById('ssall')?.addEventListener('change', e => { onlyChanged = !e.target.checked; document.getElementById('sstable').innerHTML = table(); });
  document.getElementById('ssapply')?.addEventListener('click', async e => {
    if (sheetOld && !confirm("The Google Sheet's script hasn't been updated yet, so the sheet won't get a PAPERWORK STATUS column. Apply anyway?")) return;
    if (!confirm(`Split the statuses now? ${changed.length} jobs change, and everyone gets CAR STATUS + PAPERWORK STATUS.`)) return;
    e.target.disabled = true;
    try { const r = await api('POST', '/api/status-split/apply', {}); toast(`Done: ${r.changed} jobs updated`); G = null; renderStatusSplit(); } catch (err) { fail(err); e.target.disabled = false; }
  });
  document.getElementById('ssundo')?.addEventListener('click', async e => {
    if (!confirm('Undo the split? Every job goes back to its old CURRENT TASK STATUS, and status changes made since the split are lost.')) return;
    e.target.disabled = true;
    try { const r = await api('POST', '/api/status-split/undo', {}); toast(`Undone: ${r.changed} jobs put back`); G = null; renderStatusSplit(); } catch (err) { fail(err); e.target.disabled = false; }
  });
}
