// Build and read email messages (MIME), with no extra packages.
//   build({ from, to, cc, replyTo, subject, text, html, attachments, messageId, inReplyTo, references, headers }) → Buffer
//   parse(Buffer) → { headers, subject, from, to, messageId, inReplyTo, references, date, text, html, attachments: [{ filename, type, content }] }
const crypto = require('node:crypto');

// ---------- building ----------
const isAscii = s => /^[\x20-\x7e]*$/.test(s);
const encodeWord = s => (isAscii(String(s)) ? String(s) : `=?UTF-8?B?${Buffer.from(String(s)).toString('base64')}?=`);
// "Name <a@b.c>" → keep the address, encode the name if needed
function encodeAddress(a) {
  const m = String(a).trim().match(/^(.*?)\s*<([^>]+)>$/);
  if (!m || !m[1]) return String(a).trim();
  const name = m[1].replace(/^"|"$/g, '');
  return `${isAscii(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : encodeWord(name)} <${m[2]}>`;
}
const b64lines = buf => buf.toString('base64').replace(/.{1,76}/g, '$&\r\n');
const boundary = () => '=_dc_' + crypto.randomBytes(12).toString('hex');
const list = x => (Array.isArray(x) ? x : String(x || '').split(',')).map(s => String(s).trim()).filter(Boolean);
const addrOnly = a => (String(a).match(/<([^>]+)>/) || [null, String(a).trim()])[1].trim();
const newMessageId = (domain, prefix = 'dc') => `<${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}@${domain || 'localhost'}>`;

function build({ from, to, cc, replyTo, subject, text = '', html, attachments = [], messageId, inReplyTo, references, headers = {}, date = new Date() }) {
  const domain = addrOnly(from).split('@')[1] || 'localhost';
  const id = messageId || newMessageId(domain);
  const head = [
    `From: ${encodeAddress(from)}`,
    `To: ${list(to).map(encodeAddress).join(', ')}`,
    ...(list(cc).length ? [`Cc: ${list(cc).map(encodeAddress).join(', ')}`] : []),
    ...(replyTo ? [`Reply-To: ${encodeAddress(replyTo)}`] : []),
    `Subject: ${encodeWord(subject || '')}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${id}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references ? [`References: ${references}`] : []),
    'MIME-Version: 1.0',
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
  ];
  const textPart = `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(Buffer.from(text))}`;
  let body = textPart;
  if (html) {
    const b = boundary();
    body = `Content-Type: multipart/alternative; boundary="${b}"\r\n\r\n--${b}\r\n${textPart}--${b}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(Buffer.from(html))}--${b}--\r\n`;
  }
  if (attachments.length) {
    const b = boundary();
    body = `Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\n${body}` + attachments.map(a => {
      const name = String(a.filename || 'file').replace(/["\r\n]/g, '');
      const enc = isAscii(name) ? `"${name}"` : `"${encodeWord(name)}"`;
      return `--${b}\r\nContent-Type: ${a.type || 'application/octet-stream'}; name=${enc}\r\nContent-Disposition: attachment; filename=${enc}\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(Buffer.from(a.content))}`;
    }).join('') + `--${b}--\r\n`;
  }
  return { raw: Buffer.from(head.join('\r\n') + '\r\n' + body), messageId: id };
}

// ---------- reading ----------
function decodeCharset(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs).decode(buf); } catch { return buf.toString('latin1'); }
}
function qpDecode(s) {
  const out = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(...Buffer.from(t[i], 'latin1'));
  }
  return Buffer.from(out);
}
// =?charset?B|Q?text?=
function decodeWords(s) {
  return String(s || '').replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (m, cs, enc, txt) => {
    try {
      const buf = enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64') : qpDecode(txt.replace(/_/g, ' '));
      return decodeCharset(buf, cs);
    } catch { return m; }
  });
}
function parseHeaders(text) {
  const headers = {};
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':'); if (i < 1) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (headers[k] === undefined) headers[k] = v; else if (k === 'received') headers[k] += '\n' + v;
  }
  return headers;
}
// 'text/plain; charset="utf-8"; name=x' → { value: 'text/plain', params: { charset, name } }
function headerParams(v) {
  const parts = []; let cur = '', q = false;
  for (const c of String(v || '')) { if (c === '"') q = !q; if (c === ';' && !q) { parts.push(cur); cur = ''; } else cur += c; }
  parts.push(cur);
  const params = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf('='); if (i < 0) continue;
    let k = p.slice(0, i).trim().toLowerCase(), val = p.slice(i + 1).trim().replace(/^"|"$/g, '');
    if (k.endsWith('*') || /\*\d+\*?$/.test(k)) { // RFC 2231: filename*=UTF-8''name%20x.pdf, filename*0*=…
      const base = k.replace(/\*.*$/, '');
      const m = val.match(/^([^']*)'[^']*'(.*)$/);
      const pct = s => { const b = []; for (let i = 0; i < s.length; i++) { if (s[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { b.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else b.push(...Buffer.from(s[i])); } return Buffer.from(b); };
      const dec = m ? decodeCharset(pct(m[2]), m[1] || 'utf-8') : decodeCharset(pct(val), 'utf-8');
      params[base] = (params[base] && /\*\d/.test(k) ? params[base] : '') + dec;
    } else params[k] = decodeWords(val);
  }
  return { value: parts[0].trim().toLowerCase(), params };
}
function splitHeadBody(buf) {
  const s = buf.toString('latin1');
  let i = s.indexOf('\r\n\r\n'), n = 4;
  const j = s.indexOf('\n\n'); if (i < 0 || (j >= 0 && j < i)) { i = j; n = 2; }
  if (i < 0) return { head: s, body: Buffer.alloc(0) };
  return { head: s.slice(0, i), body: buf.subarray(i + n) };
}
function decodeBody(body, cte) {
  const e = String(cte || '').toLowerCase().trim();
  if (e === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (e === 'quoted-printable') return qpDecode(body.toString('latin1'));
  return body;
}
function walk(buf, out, depth = 0) {
  const { head, body } = splitHeadBody(buf);
  const h = parseHeaders(head);
  const ct = headerParams(h['content-type'] || 'text/plain');
  const cd = headerParams(h['content-disposition'] || '');
  if (ct.value.startsWith('multipart/') && ct.params.boundary && depth < 12) {
    const b = '--' + ct.params.boundary, s = body.toString('latin1');
    const pieces = s.split(b).slice(1);
    for (const p of pieces) {
      if (p.startsWith('--')) break;
      walk(Buffer.from(p.replace(/^\r?\n/, '').replace(/\r?\n$/, ''), 'latin1'), out, depth + 1);
    }
    return;
  }
  if (ct.value === 'message/rfc822' && depth < 12) { out.attachments.push({ filename: 'forwarded.eml', type: 'message/rfc822', content: decodeBody(body, h['content-transfer-encoding']) }); return; }
  const data = decodeBody(body, h['content-transfer-encoding']);
  const filename = cd.params.filename || ct.params.name;
  const isAttach = cd.value === 'attachment' || (filename && !ct.value.startsWith('text/')) || (!ct.value.startsWith('text/') && ct.value !== '');
  if (isAttach) { out.attachments.push({ filename: filename || 'attachment', type: ct.value || 'application/octet-stream', content: data, contentId: String(h['content-id'] || '').trim().replace(/^<|>$/g, '') || null }); return; }
  const txt = decodeCharset(data, ct.params.charset);
  if (ct.value === 'text/html') { if (out.html === null) out.html = txt; }
  else if (out.text === null) out.text = txt;
}
const htmlToText = html => String(html || '')
  .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table|blockquote)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function parse(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  const { head } = splitHeadBody(buf);
  const h = parseHeaders(head);
  const out = { text: null, html: null, attachments: [] };
  walk(buf, out);
  const ids = v => (String(v || '').match(/<[^>]+>/g) || []);
  return {
    headers: h,
    subject: decodeWords(h.subject || ''),
    from: decodeWords(h.from || ''), fromAddress: addrOnly(decodeWords(h.from || '')).toLowerCase(),
    to: decodeWords(h.to || ''), cc: decodeWords(h.cc || ''),
    date: h.date ? new Date(h.date) : null,
    messageId: ids(h['message-id'])[0] || null,
    inReplyTo: ids(h['in-reply-to']), references: ids(h.references),
    text: out.text !== null ? out.text : htmlToText(out.html),
    html: out.html,
    attachments: out.attachments,
  };
}

// The new part of a reply: everything above the quoted message ("On … wrote:", "-----Original Message-----", "From: …", "> …")
function replyOnly(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const cut = lines.findIndex((l, i) =>
    /^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}/i.test(l) ||
    /^\s*_{10,}\s*$/.test(l) ||
    (/^\s*On\b.*\b(wrote|writes):\s*$/i.test(l)) ||
    (/^\s*On\b/i.test(l) && /\bwrote:\s*$/i.test(lines[i + 1] || '')) ||
    (/^\s*From:\s/i.test(l) && lines.slice(i + 1, i + 5).some(x => /^\s*(Sent|Date|To|Subject):\s/i.test(x))) ||
    /^\s*>/.test(l));
  const keep = (cut >= 0 ? lines.slice(0, cut) : lines).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return keep || String(text || '').trim();
}

module.exports = { build, parse, replyOnly, htmlToText, newMessageId, addrOnly, decodeWords, _test: { qpDecode, headerParams } };
