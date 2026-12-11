// Email inbox in the office console (src/mail-inbox.js): the ✉️ Inbox count in the header, the Inbox page (#/mail, #/mail/ID)
// with the list and the reader, replies, linking an email to a job, the pop-up when new email arrives, and the Emails card
// on a job page. Admin and office only.
window.DCMail = (() => {
  const staff = () => typeof ME !== 'undefined' && ME && ['admin', 'office'].includes(ME.role);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  const when = iso => {
    if (!iso) return '';
    const d = new Date(iso), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  };
  const full = iso => iso ? new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const size = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
  const who = m => m.from_name || m.from_addr || 'Unknown sender';
  const jobTag = j => j ? `<a class="mail-job" href="#/jobs/${j.id}">🔗 ${esc(j.number)} · ${esc(j.customer_name || '')}</a>` : '';

  // ---------- header count ----------
  let status = null;
  async function refresh() {
    if (!staff()) return;
    try { status = await api('GET', '/api/mail/status'); setCount(status.unread); } catch {}
  }
  function setCount(unread) {
    const n = unread?.total || 0, b = document.getElementById('mailcount');
    if (b) { b.textContent = n; b.classList.toggle('hidden', !n); }
    const link = document.getElementById('mailnav');
    if (link) link.title = n ? `${n} unread email${n === 1 ? '' : 's'}` : 'Email inbox';
  }
  // Live: a new email (pop-up + count), or someone read one (count)
  function onLive(d) {
    if (d.unread) setCount(d.unread);
    if (!d.messages?.length) return;
    const m = d.messages[0], more = d.messages.length > 1 ? ` (+${d.messages.length - 1} more)` : '';
    popup(`📧 New email · ${d.label}`, `${who(m)}: ${m.subject}${more}`, d.messages.length === 1 ? `#/mail/${m.id}` : '#/mail');
    if (/^#\/mail/.test(location.hash) && view) loadList(true);
  }
  function popup(title, body, href) {
    let box = document.getElementById('mailpop');
    if (!box) { box = document.createElement('a'); box.id = 'mailpop'; box.className = 'mailpop'; document.body.appendChild(box); }
    box.href = href; box.innerHTML = `<b>${esc(title)}</b><span>${esc(body)}</span><i aria-hidden="true">✕</i>`;
    box.classList.add('show');
    box.querySelector('i').onclick = e => { e.preventDefault(); box.classList.remove('show'); };
    box.onclick = () => box.classList.remove('show');
    clearTimeout(popup.t); popup.t = setTimeout(() => box.classList.remove('show'), 9000);
  }

  // ---------- Inbox page ----------
  let view = null;   // { box, show, q, messages, more, openId }
  async function page(openId) {
    if (!view) view = { box: '', show: 'all', q: '', messages: [], more: false };
    view.openId = openId || null;
    status = await api('GET', '/api/mail/status').catch(() => status);
    const boxes = status?.boxes || [], connected = boxes.filter(b => b.connected);
    $app.innerHTML = `
    <div class="page-head"><div><h1>✉️ Inbox</h1><div class="sub">${connected.length ? connected.map(b => `${esc(b.address)}${b.last_error ? ' <span class="badge b-overdue" title="' + esc(b.last_error) + '">can\'t connect</span>' : ''}`).join(' · ') : 'No mailbox is connected yet'}</div></div>
      <div class="actions"><button id="mail-check">Check for new email</button><button id="mail-readall">Mark all read</button></div></div>
    ${boxes.filter(b => !b.connected).map(b => `<div class="alert">${b.key === 'okc'
      ? `<b>${esc(b.label)}:</b> once <b>${esc(b.address)}</b> exists at Hostinger, add its password in Railway as <code>MAILBOX_OKC_PASS</code> and its email here will show up too.`
      : `<b>${esc(b.label)}:</b> add <code>MAILBOX_USER</code> (${esc(b.address || 'service@dentcenterphoenix.com')}) and <code>MAILBOX_PASS</code> in Railway to bring this mailbox in.`}</div>`).join('')}
    <div class="mail ${view.openId ? 'reading' : ''}">
      <div class="mail-list-col">
        <div class="mail-filters">
          <div class="seg" role="group" aria-label="Mailbox">${[['', 'All'], ...boxes.map(b => [b.key, b.label])].map(([k, l]) => `<button type="button" data-box="${k}" aria-pressed="${view.box === k}">${esc(l)}${k && status?.unread?.[k] ? ` <span class="count">${status.unread[k]}</span>` : ''}</button>`).join('')}</div>
          <div class="seg" role="group" aria-label="Show">${[['all', 'Inbox'], ['unread', 'Unread'], ['linked', 'Linked to a job'], ['sent', 'Sent replies']].map(([k, l]) => `<button type="button" data-show="${k}" aria-pressed="${view.show === k}">${l}</button>`).join('')}</div>
          <input type="search" id="mail-q" placeholder="Search sender, subject or text" value="${esc(view.q)}" aria-label="Search email">
        </div>
        <div id="mail-list" class="mail-list" aria-live="polite"><p class="muted" style="padding:12px">Loading…</p></div>
      </div>
      <div class="mail-read-col" id="mail-read">${view.openId ? '<p class="muted">Loading…</p>' : '<div class="mail-empty muted">Pick an email to read it.</div>'}</div>
    </div>`;
    $app.querySelectorAll('[data-box]').forEach(b => b.onclick = () => { view.box = b.dataset.box; page(view.openId); });
    $app.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { view.show = b.dataset.show; page(); location.hash = '#/mail'; });
    let qt; document.getElementById('mail-q').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { view.q = e.target.value.trim(); loadList(true); }, 300); };
    document.getElementById('mail-check').onclick = async e => {
      e.target.disabled = true; e.target.textContent = 'Checking…';
      try { const r = await api('POST', '/api/mail/check'); setCount(r.unread); const n = r.results.reduce((a, x) => a + (x.added || 0), 0); const err = r.results.find(x => x.error);
        toast(err ? `Couldn't reach a mailbox: ${err.error}` : n ? `${n} new email${n === 1 ? '' : 's'}` : 'No new email', !!err); await loadList(true); }
      catch (err) { fail(err); } finally { e.target.disabled = false; e.target.textContent = 'Check for new email'; }
    };
    document.getElementById('mail-readall').onclick = async () => {
      if (!confirm(`Mark every unread email${view.box ? ' in ' + boxes.find(b => b.key === view.box)?.label : ''} as read?`)) return;
      try { const r = await api('POST', '/api/mail/read-all', { box: view.box || null }); setCount(r.unread); loadList(true); } catch (err) { fail(err); }
    };
    await loadList(true);
    if (view.openId) await openMail(view.openId);
  }
  async function loadList(reset) {
    const el = document.getElementById('mail-list'); if (!el) return;
    const qs = new URLSearchParams({ show: view.show }); if (view.box) qs.set('box', view.box); if (view.q) qs.set('q', view.q);
    if (!reset && view.messages.length) qs.set('before', view.messages[view.messages.length - 1].id);
    let r; try { r = await api('GET', '/api/mail?' + qs); } catch (e) { el.innerHTML = `<p class="muted" style="padding:12px">${esc(e.message)}</p>`; return; }
    view.messages = reset ? r.messages : [...view.messages, ...r.messages]; view.more = r.more; setCount(r.unread);
    el.innerHTML = view.messages.length ? view.messages.map(m => `
      <a class="mail-row ${m.read ? '' : 'unread'} ${m.id === view.openId ? 'open' : ''}" href="#/mail/${m.id}" data-id="${m.id}">
        <span class="mail-from">${esc(m.direction === 'out' ? 'To ' + (m.to_addr || '') : who(m))}</span><span class="mail-when">${when(m.date)}</span>
        <span class="mail-subj">${m.attachments ? '📎 ' : ''}${esc(m.subject || '(no subject)')}</span>
        <span class="mail-snip">${esc(m.snippet || '')}</span>
        <span class="mail-tags">${!view.box && (status?.boxes || []).filter(b => b.connected).length > 1 ? `<span class="badge b-missing">${esc(m.box_label)}</span>` : ''}${m.job ? `<span class="badge b-ok">${esc(m.job.number)}</span>` : ''}</span>
      </a>`).join('') + (view.more ? '<button type="button" id="mail-more" class="mail-more">Show older email</button>' : '')
      : `<p class="muted" style="padding:16px">${view.q ? 'No email matches that search.' : view.show === 'unread' ? 'Nothing unread. 🎉' : view.show === 'sent' ? 'No replies sent from the console yet.' : view.show === 'linked' ? 'No email is linked to a job yet.' : 'No email yet.'}</p>`;
    document.getElementById('mail-more')?.addEventListener('click', () => loadList(false));
  }

  async function openMail(id) {
    const el = document.getElementById('mail-read'); if (!el) return;
    let m; try { m = await api('GET', '/api/mail/' + id); } catch (e) { el.innerHTML = `<div class="mail-empty muted">${esc(e.message)}</div>`; return; }
    view.openId = m.id;
    document.querySelectorAll('.mail-row').forEach(r => { const on = Number(r.dataset.id) === m.id; r.classList.toggle('open', on); if (on) r.classList.remove('unread'); });
    refresh();
    const saveable = m.attachments.filter(a => !a.document_id).length;
    el.innerHTML = `
      <div class="mail-back"><a href="#/mail">← Inbox</a></div>
      <h2 class="mail-h">${esc(m.subject || '(no subject)')}</h2>
      <div class="mail-meta">
        <div><b>${esc(m.direction === 'out' ? (m.from_name || m.from_addr) : who(m))}</b> ${m.from_addr && m.from_name ? `<span class="muted">&lt;${esc(m.from_addr)}&gt;</span>` : ''}</div>
        <div class="muted">To ${esc(m.to_addr || '')}${m.cc ? ` · Cc ${esc(m.cc)}` : ''}</div>
        <div class="muted">${full(m.date)} · <span class="badge b-missing">${esc(m.box_label)}</span>${m.read_by && m.direction === 'in' ? ` · read by ${esc(m.read_by)}` : ''}</div>
      </div>
      <div class="mail-actions">
        ${m.direction === 'in' ? '<button type="button" id="mail-unread" class="small">Mark unread</button>' : ''}
        ${m.has_html ? '<button type="button" id="mail-fmt" class="small" aria-pressed="false">Show original formatting</button>' : ''}
      </div>
      <div class="mail-link" id="mail-link">${linkBox(m, saveable)}</div>
      <div id="mail-body"><div class="mail-text">${linkify(m.text || '(This email has no text.)')}</div></div>
      ${m.attachments.length ? `<div class="mail-att"><b>📎 Attachments</b>${m.attachments.map(a => `<a href="${a.url}" target="_blank" rel="noopener">${esc(a.filename)} <span class="muted">${size(a.size)}${a.document_id ? ' · saved to the job' : ''}</span></a>`).join('')}</div>` : ''}
      ${m.replies.length ? `<div class="mail-replies"><b>Replies sent from the console</b>${m.replies.map(r => `<div class="mail-reply-sent"><div class="muted">${full(r.date)} · ${esc(r.sent_by || '')} → ${esc(r.to_addr)}</div><div class="mail-text">${linkify(String(r.text || '').split(/\n\nOn .+ wrote:\n/)[0])}</div></div>`).join('')}</div>` : ''}
      ${m.direction === 'in' ? `<form class="mail-compose" id="mail-reply">
        <label for="mail-reply-text"><b>Reply</b> <span class="muted">from ${esc(m.box_address || '')} to ${esc(m.from_addr || '')}</span></label>
        ${m.can_reply ? `<textarea id="mail-reply-text" rows="6" placeholder="Write your reply. The original email is added below it."></textarea>
        <div class="mail-compose-row">${m.cc ? '<label class="chk"><input type="checkbox" id="mail-replyall"> Reply to everyone (Cc)</label>' : '<span></span>'}<button class="primary" id="mail-send">Send reply</button></div>`
        : `<p class="muted">Replies can be sent once this mailbox's password is set in Railway.</p>`}
      </form>` : ''}`;
    document.getElementById('mail-unread')?.addEventListener('click', async () => {
      try { const r = await api('POST', `/api/mail/${m.id}/read`, { read: false }); setCount(r.unread); location.hash = '#/mail'; } catch (e) { fail(e); }
    });
    document.getElementById('mail-fmt')?.addEventListener('click', e => {
      const on = e.target.getAttribute('aria-pressed') !== 'true';
      e.target.setAttribute('aria-pressed', String(on)); e.target.textContent = on ? 'Show plain text' : 'Show original formatting';
      document.getElementById('mail-body').innerHTML = on
        ? `<iframe class="mail-frame" src="/api/mail/${m.id}/html" sandbox="allow-popups allow-popups-to-escape-sandbox" title="The email as it was formatted"></iframe><p class="muted" style="font-size:12.5px">Pictures from the web are hidden, so the sender can't tell the email was opened.</p>`
        : `<div class="mail-text">${linkify(m.text || '')}</div>`;
    });
    bindLink(m, saveable);
    const form = document.getElementById('mail-reply');
    if (form && m.can_reply) form.onsubmit = async e => {
      e.preventDefault();
      const text = document.getElementById('mail-reply-text').value.trim(), btn = document.getElementById('mail-send');
      if (!text) return toast('Write a reply first', true);
      if (!confirm(`Send this reply to ${m.from_addr} from ${m.box_address}?`)) return;
      btn.disabled = true; btn.textContent = 'Sending…';
      try { await api('POST', `/api/mail/${m.id}/reply`, { text, reply_all: !!document.getElementById('mail-replyall')?.checked }); toast(`Reply sent to ${m.from_addr}`); openMail(m.id); }
      catch (err) { fail(err); btn.disabled = false; btn.textContent = 'Send reply'; }
    };
  }
  function linkBox(m, saveable) {
    if (m.job) return `<div class="mail-link-row">Linked to ${jobTag(m.job)} <button type="button" class="small" id="mail-unlink">Unlink</button></div>`;
    return `<div class="mail-link-row"><b>Link to a job:</b>
      ${m.suggest.map(j => `<button type="button" class="small" data-link="${j.id}">${esc(j.number)} · ${esc(j.customer_name || '')}</button>`).join('')}
      <span class="mail-jobsearch"><input type="search" id="mail-jobq" placeholder="Job #, name, phone or claim #" aria-label="Find a job to link"><span id="mail-jobres" class="mail-jobres"></span></span></div>
      ${saveable ? `<label class="chk"><input type="checkbox" id="mail-saveatt" checked> Also save the ${saveable} attachment${saveable === 1 ? '' : 's'} to the job's documents</label>` : ''}`;
  }
  function bindLink(m, saveable) {
    const box = document.getElementById('mail-link');
    const link = async jobId => {
      try {
        const r = await api('POST', `/api/mail/${m.id}/link`, { job_id: jobId, save_attachments: !!document.getElementById('mail-saveatt')?.checked });
        toast(jobId ? `Linked to ${r.job.number}${r.saved ? ` · ${r.saved} attachment${r.saved === 1 ? '' : 's'} saved to the job` : ''}` : 'Unlinked');
        openMail(m.id); loadList(true);
      } catch (e) { fail(e); }
    };
    box.querySelectorAll('[data-link]').forEach(b => b.onclick = () => link(Number(b.dataset.link)));
    document.getElementById('mail-unlink')?.addEventListener('click', () => link(null));
    const q = document.getElementById('mail-jobq'), res = document.getElementById('mail-jobres');
    let t; if (q) q.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      if (q.value.trim().length < 2) { res.innerHTML = ''; return; }
      const r = await api('GET', '/api/mail/jobs?q=' + encodeURIComponent(q.value.trim())).catch(() => ({ jobs: [] }));
      res.innerHTML = r.jobs.length ? r.jobs.map(j => `<button type="button" class="small" data-link="${j.id}">${esc(j.number)} · ${esc(j.customer_name || '')}</button>`).join('') : '<span class="muted">No job found</span>';
      res.querySelectorAll('[data-link]').forEach(b => b.onclick = () => link(Number(b.dataset.link)));
    }, 250); };
  }

  // ---------- job page: emails linked to this job ----------
  async function jobCard(j) {
    if (!staff()) return '';
    const r = await api('GET', `/api/jobs/${j.id}/mail`).catch(() => null);
    if (!r || !r.messages.length) return '';
    return `<div class="card"><h2>📧 Emails <span class="muted" style="font-size:14px;font-weight:600">${r.messages.length}</span></h2>
      <div class="mail-jobcard">${r.messages.map(m => `<a class="mail-row ${m.read ? '' : 'unread'}" href="#/mail/${m.id}"><span class="mail-from">${esc(m.direction === 'out' ? 'You → ' + (m.to_addr || '') : who(m))}</span><span class="mail-when">${when(m.date)}</span><span class="mail-subj">${m.attachments ? '📎 ' : ''}${esc(m.subject)}</span><span class="mail-snip">${esc(m.snippet || '')}</span></a>`).join('')}</div>
      <p class="muted" style="font-size:13px;margin:10px 0 0">Link more from the ✉️ Inbox.</p></div>`;
  }

  return { refresh, setCount, onLive, page, jobCard };
})();
