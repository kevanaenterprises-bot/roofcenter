// Paperwork at a glance: the checklist on each job page, the Paperwork page (every open job and what it's missing,
// what the app read out of each PDF, and the list of what a job needs).
const DocsCheck = (() => {
  const S = (s, t) => `<span class="badge b-${s}" style="margin:0 6px 6px 0;display:inline-block">${t}</span>`;
  const usd = n => n === null || n === undefined ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const chip = i => {
    if (i.have) return S('ok', `✓ ${esc(i.label)}`);
    if (!i.needed) return S('missing', `${esc(i.label)} — needed to close`);
    return S(i.warn ? 'soon' : 'overdue', `✗ ${esc(i.label)}`);
  };
  // "Body $65 · Paint $65 — OK at your $65/hr", or the low ones in red
  const rateText = rates => {
    const low = rates.filter(x => x.low), exp = [...new Set(rates.map(x => x.expected).filter(x => x != null))];
    const list = rates.map(x => `<span style="${x.low ? 'color:var(--red);font-weight:700' : ''}">${esc(x.category)} $${x.estimate ?? '?'}</span>`).join(' · ');
    return low.length ? `${list}<div style="font-size:12px;color:var(--red)">below your $${low.map(x => x.expected).join(' / $')}/hr</div>`
      : `${list}<div class="muted" style="font-size:12px">OK at your ${exp.map(x => '$' + x).join(' / ')}/hr</div>`;
  };
  // Self-Audit reports are routine (one per job): hidden unless a rate is low or "Show Self-Audit reports" is ticked
  const visible = (reads, showAudits) => reads.filter(r => showAudits || r.doc_kind !== 'self_audit' || r.problems.length);
  const readLine = r => {
    const state = r.replaced ? 'missing' : r.problems.length ? 'overdue' : r.used ? 'ok' : 'missing';
    return `<tr${r.replaced ? ' style="opacity:.55"' : ''}>
      <td style="white-space:nowrap">${fmtStamp(r.at)}${r.by ? `<div class="muted" style="font-size:12px">${esc(r.by)}</div>` : ''}</td>
      ${r.job_no !== undefined && DocsCheck._showJob ? `<td><a href="#/jobs/${r.job_id}">${esc(r.job_no || '')}</a><div class="muted" style="font-size:12px">${esc(r.customer || '')}</div></td>` : ''}
      <td>${r.document_id ? `<a href="/api/documents/${r.document_id}/file" target="_blank">${esc(r.filename || 'file')}</a>` : esc(r.filename || '—')}</td>
      <td>${esc(r.kind || '')}</td>
      <td>${r.lines ? `${r.lines} lines${r.pdr_lines ? ` (${r.pdr_lines} PDR)` : ''}` : r.rates && r.rates.length ? rateText(r.rates) : r.dent_counts ? `${r.dent_counts} dent counts` : '—'}${r.total ? `<div>${usd(r.total)}</div>` : ''}${r.checks ? `<div class="muted" style="font-size:12px">totals ${r.bad ? `<b style="color:var(--red)">${r.bad} of ${r.checks} off</b>` : 'add up'}</div>` : ''}</td>
      <td>${badge(state, r.replaced ? 'Replaced' : r.problems.length ? 'Problem' : r.used ? 'Used' : 'Not used')}<div style="font-size:13px;margin-top:3px">${esc(r.how || '')}${r.changes ? ` · ${r.changes} job field${r.changes === 1 ? '' : 's'} filled in` : ''}</div>
        ${r.problems.map(p => `<div style="font-size:13px;color:var(--red)">⚠ ${esc(p)}</div>`).join('')}</td>
      <td class="r"><button class="small danger" data-delread="${r.id}" title="Delete this read from the log (the file and the job's estimate stay as they are)">Delete</button></td>
    </tr>`;
  };
  const readsTable = (reads, showJob) => {
    DocsCheck._showJob = showJob;
    return reads.length ? `<div class="table-wrap"><table class="docs"><tr><th>When</th>${showJob ? '<th>Job</th>' : ''}<th>File</th><th>What it is</th><th>What it found</th><th>What the app did</th><th></th></tr>${reads.map(readLine).join('')}</table></div>`
      : '<p class="muted">Nothing has been read yet.</p>';
  };

  // ---- the card on a job page (office and admins) ----
  async function card(job) {
    let d; try { d = await api('GET', `/api/jobs/${job.id}/paperwork`); } catch { return ''; }
    const missing = d.missing.length, problems = d.reads.filter(r => r.problems.length).length;
    return `<div class="card"><h2>📋 Paperwork ${missing ? badge('overdue', `${missing} missing`) : badge('ok', 'All here')}${problems ? ' ' + badge('soon', `${problems} read problem${problems === 1 ? '' : 's'}`) : ''}</h2>
      <div class="help" style="margin-bottom:8px">${d.stage === 'close' ? 'The car has gone back — everything needed to close the job is checked.' : 'Checked against what a job needs to start. Items needed to close show in gray until the car goes back.'} <a href="#/paperwork">Set what a job needs</a></div>
      <div>${d.items.map(chip).join('')}</div>
      ${d.items.filter(i => i.needed && !i.have && i.warn).map(i => `<div class="alert amber" style="margin:6px 0 0">${esc(i.label)}: ${esc(i.warn)}</div>`).join('')}
      <details style="margin-top:10px" ${problems ? 'open' : ''}><summary><b>What the app read</b> <span class="muted">(${visible(d.reads, false).length})</span></summary>
        ${d.reads.some(r => r.doc_kind === 'self_audit' && !r.problems.length) ? `<label style="display:inline-flex;gap:6px;align-items:center;margin:6px 0"><input type="checkbox" data-dc-audits="${job.id}" style="width:auto;margin:0"> Show Self-Audit reports</label>` : ''}
        <div data-dc-reads="${job.id}">${readsTable(visible(d.reads, false), false)}</div></details>
    </div>`;
  }
  // the job card's tick box (the card is plain HTML in the job page)
  document.addEventListener('change', async e => {
    const id = e.target?.dataset?.dcAudits; if (!id) return;
    try { const d = await api('GET', `/api/jobs/${id}/paperwork`); document.querySelector(`[data-dc-reads="${id}"]`).innerHTML = readsTable(visible(d.reads, e.target.checked), false); } catch (err) { fail(err); }
  });

  // Delete a read from the log
  document.addEventListener('click', async e => {
    const b = e.target.closest?.('[data-delread]'); if (!b) return;
    if (!confirm('Delete this read from the log?\n\nThe file and the estimate on the job stay as they are.')) return;
    try {
      await api('DELETE', '/api/pdf-reads/' + b.dataset.delread);
      toast('Read deleted');
      if (location.hash.startsWith('#/paperwork')) page().catch(fail); else if (typeof route === 'function') route(); else b.closest('tr').remove();
    } catch (err) { fail(err); }
  });

  // ---- the Paperwork page ----
  async function page() {
    const [d, reads, cfg] = await Promise.all([api('GET', '/api/paperwork'), api('GET', '/api/pdf-reads'), api('GET', '/api/paperwork/settings')]);
    const admin = ME && ME.role === 'admin';
    const state = { onlyMissing: true, onlyProblems: false, showAudits: false, item: '' };
    $app.innerHTML = `<div class="page-head"><div><h1>Paperwork</h1><div class="sub">What every open job has and what it's missing, and what the app read out of each PDF.</div></div></div>
      <div class="card"><h2>Missing on open jobs</h2><div id="dc-counts" class="chips-row" style="margin-bottom:10px"></div>
        <label style="display:inline-flex;gap:6px;align-items:center;margin:0 0 8px"><input type="checkbox" id="dc-only" checked style="width:auto;margin:0"> Only jobs missing something</label>
        <div id="dc-table"></div></div>
      <div class="card"><h2>What the app read</h2>
        <label style="display:inline-flex;gap:6px;align-items:center;margin:0 16px 8px 0"><input type="checkbox" id="dc-prob" style="width:auto;margin:0"> Only reads with a problem</label>
        <label style="display:inline-flex;gap:6px;align-items:center;margin:0 0 8px"><input type="checkbox" id="dc-aud" style="width:auto;margin:0"> Show Self-Audit reports</label>
        <div id="dc-reads"></div></div>
      <div class="card" id="dc-trash"></div>
      <div class="card"><h2>What a job needs</h2><div class="help">"To start" is checked on every open job. "To close" is checked once the car has gone back (a GONE date, or the job is returned or completed).</div>
        <div class="table-wrap"><table style="max-width:640px">${cfg.items.map(i => `<tr><td>${esc(i.label)}</td><td style="width:200px">${admin ? `<select data-req="${i.key}" style="margin:0">${[['start', 'Needed to start'], ['close', 'Needed to close'], ['off', 'Not needed']].map(([v, t]) => `<option value="${v}" ${i.when === v ? 'selected' : ''}>${t}</option>`).join('')}</select>` : esc({ start: 'Needed to start', close: 'Needed to close', off: 'Not needed' }[i.when])}</td></tr>`).join('')}</table></div>
        ${admin ? '<div class="actions" style="margin-top:8px"><button class="primary" id="dc-save">Save</button></div>' : ''}</div>`;
    const counts = () => {
      const by = {}; for (const r of d.rows) for (const k of r.missing) by[k] = (by[k] || 0) + 1;
      document.getElementById('dc-counts').innerHTML = d.items.filter(i => by[i.key]).map(i => `<button type="button" class="small ${state.item === i.key ? 'primary' : ''}" data-item="${i.key}" style="width:auto">${esc(i.label)}: <b>${by[i.key]}</b></button>`).join('') || '<span class="muted">Nothing missing on open jobs.</span>';
      document.querySelectorAll('[data-item]').forEach(b => b.onclick = () => { state.item = state.item === b.dataset.item ? '' : b.dataset.item; counts(); table(); });
    };
    const table = () => {
      let rows = d.rows;
      if (state.onlyMissing) rows = rows.filter(r => r.missing.length);
      if (state.item) rows = rows.filter(r => r.missing.includes(state.item));
      document.getElementById('dc-table').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Job</th><th>Insurance</th><th>Stage</th><th>Missing</th></tr>${rows.map(r => `<tr>
        <td><a href="#/jobs/${r.id}"><b>${esc(r.job_no || '')}</b></a><div class="muted" style="font-size:12px">${esc(r.customer || '')}</div></td>
        <td>${esc(r.insurance || '')}</td><td>${r.stage === 'close' ? 'Closing' : 'In progress'}</td>
        <td>${r.items.filter(i => i.needed && !i.have).map(i => S(i.warn ? 'soon' : 'overdue', '✗ ' + esc(i.label))).join('') || S('ok', '✓ All here')}</td></tr>`).join('')}</table></div>` : '<p class="muted">No jobs to show.</p>';
    };
    const readsView = () => { const v = visible(reads, state.showAudits); document.getElementById('dc-reads').innerHTML = readsTable(state.onlyProblems ? v.filter(r => r.problems.length) : v, true); };
    document.getElementById('dc-only').onchange = e => { state.onlyMissing = e.target.checked; table(); };
    document.getElementById('dc-prob').onchange = e => { state.onlyProblems = e.target.checked; readsView(); };
    document.getElementById('dc-aud').onchange = e => { state.showAudits = e.target.checked; readsView(); };
    const save = document.getElementById('dc-save');
    if (save) save.onclick = async () => {
      const items = {}; document.querySelectorAll('[data-req]').forEach(s => { items[s.dataset.req] = s.value; });
      try { await api('PUT', '/api/paperwork/settings', { items }); toast('Saved'); page().catch(fail); } catch (e) { fail(e); }
    };
    counts(); table(); readsView(); trashCard().catch(fail);
  }
  // ---- Trash: deleted documents and car paperwork, kept 30 days ----
  async function trashCard() {
    const box = document.getElementById('dc-trash'); if (!box) return;
    const t = await api('GET', '/api/trash');
    box.innerHTML = `<h2>Trash <span class="muted" style="font-weight:400">(${t.items.length})</span></h2>
      <div class="help" style="margin-bottom:8px">Deleted job documents and car paperwork stay here for ${t.days} days, then they're removed for good. Putting one back also puts it back in Google Drive.</div>
      ${t.items.length ? `<div class="table-wrap"><table><tr><th>Deleted</th><th>Job / car</th><th>File</th><th>Left</th><th></th></tr>${t.items.map(x => `<tr>
        <td style="white-space:nowrap">${fmtStamp(x.deleted_at)}<div class="help">${x.reason === 'drive' ? 'Deleted in Google Drive' : esc(x.deleted_by || '')}</div></td>
        <td>${x.kind === 'doc' ? (x.job_no ? `<a href="#/jobs/${x.parent_id}"><b>${esc(x.job_no)}</b></a><div class="muted" style="font-size:12px">${esc(x.customer_name || '')}</div>` : '<span class="muted">Job deleted</span>')
          : (x.unit ? `<a href="#/v/${x.parent_id}"><b>${esc(x.unit)}</b></a><div class="muted" style="font-size:12px">Car paperwork</div>` : '<span class="muted">Car deleted</span>')}</td>
        <td>${esc(x.filename || '')}<div class="help">${esc(((x.kind === 'doc' ? META.docKinds : META.vehicleDocKinds) || {})[x.doc_kind] || x.doc_kind || '')}</div></td>
        <td class="muted" style="white-space:nowrap">${x.days_left} day${x.days_left === 1 ? '' : 's'}</td>
        <td class="r">${(x.kind === 'doc' ? x.job_no : x.unit) ? `<button class="small" data-restore="${x.id}">Put back</button>` : ''}</td></tr>`).join('')}</table></div>`
        : '<p class="muted" style="margin:0">Nothing in the trash.</p>'}`;
    box.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => {
      try { await api('POST', `/api/trash/${b.dataset.restore}/restore`); toast('Put back'); trashCard().catch(fail); } catch (e) { fail(e); }
    });
  }
  return { card, page };
})();
