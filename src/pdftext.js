// Reads the text out of a PDF, with where each piece sits on the page, so tables can be put back together.
// Written for the PDFs CCC ONE prints (estimates, final bills, self-audits): text-based PDFs with embedded subset
// fonts (Identity-H + ToUnicode maps) or simple fonts. Scans and photos have no text — they come back empty.
// No dependencies: the caller passes an inflate function (zlib on the server, DecompressionStream in a browser),
// which may return a Promise.
//
//   const pages = await pdfText(bytes, inflate)  →  [{ page: 1, items: [{ x, y, s, size }] }, …]   (y grows upward)
//   pdfRows(pages)                               →  [{ page, y, cells: [{ x, s }] }, …]  top to bottom, left to right

const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
// WinAnsi bytes 0x80–0x9F that differ from Latin-1
const WIN = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž',
  0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ' };

function ascii85(b) {
  const s = latin1(b).replace(/\s+/g, '').replace(/^<~/, '').replace(/~>.*$/, '');
  const out = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
    const chunk = s.slice(i, i + 5); i += 5;
    const n = chunk.length; if (n < 2) break;
    const padded = chunk.padEnd(5, 'u');
    let v = 0; for (const ch of padded) v = v * 85 + (ch.charCodeAt(0) - 33);
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return new Uint8Array(out);
}
function asciiHex(b) {
  const h = latin1(b).replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.ceil(h.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt((h.slice(i * 2, i * 2 + 2) + '0').slice(0, 2), 16);
  return out;
}

// ---------- a small PDF object reader ----------
function tokenizer(s, pos = 0) {
  const ws = c => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const delim = c => '()<>[]{}/%'.includes(String.fromCharCode(c));
  function skip() {
    for (;;) {
      while (pos < s.length && ws(s.charCodeAt(pos))) pos++;
      if (s[pos] === '%') { while (pos < s.length && s[pos] !== '\n' && s[pos] !== '\r') pos++; continue; }
      return;
    }
  }
  function next() {
    skip();
    if (pos >= s.length) return null;
    const c = s[pos];
    if (c === '(') { // literal string with escapes and nested parens
      let depth = 1, out = ''; pos++;
      while (pos < s.length && depth) {
        let ch = s[pos++];
        if (ch === '\\') {
          const e = s[pos++];
          if (e === 'n') out += '\n'; else if (e === 'r') out += '\r'; else if (e === 't') out += '\t'; else if (e === 'b') out += '\b'; else if (e === 'f') out += '\f';
          else if (/[0-7]/.test(e)) { let o = e; while (o.length < 3 && /[0-7]/.test(s[pos])) o += s[pos++]; out += String.fromCharCode(parseInt(o, 8) & 255); }
          else if (e === '\r') { if (s[pos] === '\n') pos++; } else if (e === '\n') { /* line continuation */ } else out += e;
          continue;
        }
        if (ch === '(') depth++; else if (ch === ')') { depth--; if (!depth) break; }
        out += ch;
      }
      return { t: 'str', v: out };
    }
    if (c === '<' && s[pos + 1] === '<') { pos += 2; return { t: '<<' }; }
    if (c === '>' && s[pos + 1] === '>') { pos += 2; return { t: '>>' }; }
    if (c === '<') { const e = s.indexOf('>', pos); const h = s.slice(pos + 1, e).replace(/\s+/g, ''); pos = e + 1; let out = ''; for (let i = 0; i < h.length; i += 2) out += String.fromCharCode(parseInt((h.slice(i, i + 2) + '0').slice(0, 2), 16)); return { t: 'str', v: out, hex: true }; }
    if (c === '[' || c === ']' || c === '{' || c === '}') { pos++; return { t: c }; }
    if (c === '/') { let e = pos + 1; while (e < s.length && !ws(s.charCodeAt(e)) && !delim(s.charCodeAt(e))) e++; const v = s.slice(pos + 1, e).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); pos = e; return { t: 'name', v }; }
    let e = pos; while (e < s.length && !ws(s.charCodeAt(e)) && !delim(s.charCodeAt(e))) e++;
    if (e === pos) e++;
    const w = s.slice(pos, e); pos = e;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) return { t: 'num', v: Number(w) };
    return { t: 'op', v: w };
  }
  return { next, get pos() { return pos; }, set pos(p) { pos = p; } };
}
// Parse one value (dict, array, string, name, number, ref) from a tokenizer
function readValue(tk, first) {
  const t = first || tk.next();
  if (!t) return null;
  if (t.t === '<<') {
    const d = {};
    for (;;) { const k = tk.next(); if (!k || k.t === '>>') break; if (k.t !== 'name') continue; d[k.v] = readValue(tk); }
    return d;
  }
  if (t.t === '[') { const a = []; for (;;) { const x = tk.next(); if (!x || x.t === ']') break; a.push(readValue(tk, x)); } return a; }
  if (t.t === 'num') {
    // "12 0 R" is a reference
    const save = tk.pos, a = tk.next(), b = a && a.t === 'num' ? tk.next() : null;
    if (a && a.t === 'num' && b && b.t === 'op' && b.v === 'R') return { ref: t.v };
    tk.pos = save; return t.v;
  }
  if (t.t === 'str') return { str: t.v };
  if (t.t === 'name') return { name: t.v };
  if (t.t === 'op') return t.v === 'true' ? true : t.v === 'false' ? false : t.v === 'null' ? null : { op: t.v };
  return null;
}

async function loadObjects(bytes, inflate) {
  const s = latin1(bytes);
  const objs = {};
  const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const tk = tokenizer(s, re.lastIndex);
    const val = readValue(tk);
    const after = tk.pos;
    const sm = /^\s*stream(\r\n|\n|\r)?/.exec(s.slice(after, after + 20));
    if (sm && val && typeof val === 'object' && !Array.isArray(val)) {
      const start = after + sm[0].length;
      let len = typeof val.Length === 'number' ? val.Length : null;
      let end = len !== null ? start + len : s.indexOf('endstream', start);
      if (len !== null && !/^\s*endstream/.test(s.slice(end, end + 30))) end = s.indexOf('endstream', start); // wrong /Length
      objs[num] = { dict: val, raw: bytes.subarray(start, end) };
      re.lastIndex = end;
    } else if (!(num in objs) || objs[num].dict === undefined) objs[num] = { dict: val };
  }
  const resolve = v => (v && typeof v === 'object' && 'ref' in v ? objs[v.ref]?.dict : v);
  const filters = d => { const f = resolve(d.Filter); return (Array.isArray(f) ? f : f ? [f] : []).map(x => x.name); };
  async function data(o) {
    if (!o || !o.raw) return null;
    if (o.text !== undefined) return o.text;
    let b = o.raw;
    for (const f of filters(o.dict)) {
      if (f === 'FlateDecode' || f === 'Fl') { try { b = await inflate(b); } catch { o.text = null; return null; } }
      else if (f === 'ASCII85Decode' || f === 'A85') b = ascii85(b);
      else if (f === 'ASCIIHexDecode' || f === 'AHx') b = asciiHex(b);
      else { o.text = null; return null; } // images and other encodings aren't text
      if (!(b instanceof Uint8Array)) b = new Uint8Array(b);
    }
    o.text = latin1(b instanceof Uint8Array ? b : new Uint8Array(b));
    return o.text;
  }
  // objects packed inside object streams (PDF 1.5+)
  for (const o of Object.values(objs)) {
    if (o.dict?.Type?.name !== 'ObjStm') continue;
    const txt = await data(o); if (!txt) continue;
    const n = o.dict.N, firstOff = o.dict.First;
    const head = txt.slice(0, firstOff).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = head[i * 2], off = head[i * 2 + 1];
      if (objs[num]?.raw) continue;
      const tk = tokenizer(txt, firstOff + off);
      objs[num] = { dict: readValue(tk) };
    }
  }
  return { objs, resolve, data };
}

// ---------- fonts: character codes → text ----------
function parseCMap(txt) {
  const map = {}; let bytesPerCode = 2;
  const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(txt);
  if (cs) { const h = /<([0-9A-Fa-f]+)>/.exec(cs[1]); if (h) bytesPerCode = h[1].length / 2; }
  const u16 = h => { let out = ''; for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return out; };
  for (const b of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const x of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) map[parseInt(x[1], 16)] = u16(x[2]);
  for (const b of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    // <lo> <hi> <dst>   or   <lo> <hi> [<dst1> <dst2> …]
    for (const x of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(x[1], 16), hi = parseInt(x[2], 16);
      if (x[3] !== undefined) { const base = x[3]; const start = parseInt(base.slice(-4), 16), prefix = u16(base.slice(0, -4)); for (let c = lo; c <= hi; c++) map[c] = prefix + String.fromCharCode(start + c - lo); }
      else { const arr = [...x[4].matchAll(/<([0-9A-Fa-f]*)>/g)].map(a => u16(a[1])); for (let c = lo; c <= hi; c++) map[c] = arr[c - lo] ?? ''; }
    }
  }
  return { map, bytesPerCode };
}
async function makeFont(fontDict, ctx) {
  const d = ctx.resolve(fontDict) || {};
  const sub = d.Subtype?.name, enc = ctx.resolve(d.Encoding);
  const twoByte = sub === 'Type0' || (enc && enc.name && /Identity|UCS2|UTF16/.test(enc.name));
  let cmap = null;
  const tu = d.ToUnicode && ctx.objs[d.ToUnicode.ref];
  if (tu) { const txt = await ctx.data(tu); if (txt) cmap = parseCMap(txt); }
  // simple fonts: /Differences with glyph names like /quoteright
  const diffs = {};
  if (enc && enc.Differences) { let code = 0; for (const v of enc.Differences) { if (typeof v === 'number') code = v; else if (v && v.name) { diffs[code] = v.name; code++; } } }
  const GLYPH = { space: ' ', quoteright: '’', quoteleft: '‘', quotedbl: '"', quotesingle: "'", hyphen: '-', endash: '–', emdash: '—', bullet: '•', period: '.', comma: ',', colon: ':', semicolon: ';', slash: '/', dollar: '$', percent: '%', ampersand: '&', numbersign: '#', asterisk: '*', parenleft: '(', parenright: ')', at: '@', plus: '+', equal: '=' };
  // glyph widths (1/1000 em) so pieces can be placed and joined correctly
  const widths = {}; let dw = 500;
  if (sub === 'Type0') {
    const desc = ctx.resolve((ctx.resolve(d.DescendantFonts) || [])[0]) || {};
    dw = typeof desc.DW === 'number' ? desc.DW : 1000;
    const W = ctx.resolve(desc.W) || [];
    for (let i = 0; i < W.length;) {
      const c = W[i], nx = ctx.resolve(W[i + 1]);
      if (Array.isArray(nx)) { nx.forEach((w, k) => { widths[c + k] = w; }); i += 2; }
      else { for (let k = c; k <= nx; k++) widths[k] = W[i + 2]; i += 3; }
    }
  } else {
    const W = ctx.resolve(d.Widths), fc = d.FirstChar || 0;
    if (Array.isArray(W)) W.forEach((w, k) => { widths[fc + k] = ctx.resolve(w); });
    const fd = ctx.resolve(d.FontDescriptor); if (fd && typeof fd.MissingWidth === 'number') dw = fd.MissingWidth;
  }
  const bpc = twoByte ? (cmap?.bytesPerCode || 2) : 1;
  return {
    // → [{ ch, w, space }] one per character code
    glyphs(str) {
      const out = [];
      for (let i = 0; i < str.length; i += bpc) {
        let code = 0; for (let k = 0; k < bpc; k++) code = code * 256 + (str.charCodeAt(i + k) || 0);
        let ch = '';
        if (cmap && cmap.map[code] !== undefined) ch = cmap.map[code];
        else if (diffs[code]) ch = GLYPH[diffs[code]] ?? (diffs[code].length === 1 ? diffs[code] : '');
        else if (!twoByte) ch = WIN[code] || String.fromCharCode(code);
        out.push({ ch, w: (widths[code] ?? dw) / 1000, space: bpc === 1 && code === 32 });
      }
      return out;
    },
  };
}

// ---------- running a page's content stream ----------
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
async function runContent(txt, resources, ctx, items, depth = 0) {
  const fontCache = {};
  const fonts = ctx.resolve(resources?.Font) || {};
  const getFont = async name => fontCache[name] || (fontCache[name] = fonts[name] ? await makeFont(fonts[name], ctx) : null);
  const xobjs = ctx.resolve(resources?.XObject) || {};
  const tk = tokenizer(txt);
  let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0], font = null, size = 1, leading = 0, tc = 0, tw = 0, th = 1;
  let args = [];
  // place a string: one item per run, its start/end on the page
  const show = s => {
    if (!font || !s) return;
    const g = font.glyphs(s);
    const m0 = mul(tm, ctm); let text = '';
    for (const x of g) { text += x.ch; tm = mul([1, 0, 0, 1, (x.w * size + tc + (x.space ? tw : 0)) * th, 0], tm); }
    if (!text) return;
    const m1 = mul(tm, ctm), scale = Math.hypot(m0[2], m0[3]) || 1;
    items.push({ x: m0[4], y: m0[5], end: m1[4], s: text, size: Math.round(size * scale * 10) / 10 });
  };
  for (;;) {
    const t = tk.next(); if (!t) break;
    if (t.t !== 'op') { if (t.t === '[' || t.t === '<<') args.push(readValue(tk, t)); else args.push(t.t === 'num' ? t.v : t.t === 'str' ? { str: t.v } : t.t === 'name' ? { name: t.v } : t); continue; }
    const op = t.v, a = args; args = [];
    switch (op) {
      case 'q': stack.push(ctm); break;
      case 'Q': ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; break;
      case 'cm': if (a.length >= 6) ctm = mul(a.slice(-6), ctm); break;
      case 'BT': tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; break;
      case 'Tf': font = await getFont(a[0]?.name); size = a[1] || 1; break;
      case 'TL': leading = a[0]; break;
      case 'Tc': tc = a[0]; break;
      case 'Tw': tw = a[0]; break;
      case 'Tz': th = (a[0] ?? 100) / 100; break;
      case 'Tm': if (a.length >= 6) { tm = a.slice(-6); tlm = tm.slice(); } break;
      case 'Td': tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); break;
      case 'TD': leading = -a[1]; tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); break;
      case 'T*': tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); break;
      case 'Tj': show(a[0]?.str); break;
      case "'": tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); show(a[0]?.str); break;
      case '"': tw = a[0]; tc = a[1]; tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); show(a[2]?.str); break;
      case 'TJ': {
        for (const p of Array.isArray(a[0]) ? a[0] : []) {
          if (p && p.str !== undefined) show(p.str);
          else if (typeof p === 'number') tm = mul([1, 0, 0, 1, -p / 1000 * size * th, 0], tm);
        }
        break;
      }
      case 'Do': {
        const xo = xobjs[a[0]?.name]; const o = xo && ctx.objs[xo.ref];
        if (o && o.dict?.Subtype?.name === 'Form' && depth < 4) {
          const inner = await ctx.data(o);
          if (inner) { const saved = ctm; if (Array.isArray(o.dict.Matrix)) ctm = mul(o.dict.Matrix, ctm); await runContent(inner, ctx.resolve(o.dict.Resources) || resources, ctx, items, depth + 1); ctm = saved; }
        }
        break;
      }
      default: break;
    }
  }
}

async function pdfText(bytes, inflate) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (latin1(bytes.subarray(0, 5)) !== '%PDF-') throw new Error("This isn't a PDF file.");
  const ctx = await loadObjects(bytes, inflate);
  const { objs, resolve } = ctx;
  // pages in order: walk the page tree from the catalog; fall back to object order
  const pages = [];
  const catalog = Object.values(objs).find(o => o.dict?.Type?.name === 'Catalog');
  const walk = (node, inherited, seen = new Set()) => {
    const d = resolve(node); if (!d || seen.has(d)) return; seen.add(d);
    const res = d.Resources ? resolve(d.Resources) : inherited;
    if (d.Type?.name === 'Pages' || Array.isArray(d.Kids)) { for (const k of d.Kids || []) walk(k, res, seen); }
    else pages.push({ d, res });
  };
  if (catalog) walk(catalog.dict.Pages, null);
  if (!pages.length) for (const o of Object.values(objs)) if (o.dict?.Type?.name === 'Page') pages.push({ d: o.dict, res: resolve(o.dict.Resources) });
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    const { d, res } = pages[i];
    const contents = Array.isArray(d.Contents) ? d.Contents : d.Contents ? [d.Contents] : [];
    let txt = '';
    for (const c of contents) { const o = c.ref !== undefined ? objs[c.ref] : null; const t = o ? await ctx.data(o) : null; if (t) txt += t + '\n'; }
    const items = [];
    if (txt) await runContent(txt, res, ctx, items);
    out.push({ page: i + 1, items });
  }
  return out;
}

// Group items into rows (same baseline), left to right. Pieces that touch are one word; a word-sized gap is a
// space; a wider gap starts a new cell (a new column on the printed form).
function pdfRows(pages, { yTol = 2, cellGap = 0.6 } = {}) {
  const rows = [];
  for (const p of pages) {
    const items = p.items.filter(it => it.s && it.s.trim() !== '' || it.s === ' ').sort((a, b) => b.y - a.y || a.x - b.x);
    const pageRows = [];
    for (const it of items) {
      const r = pageRows.find(r => Math.abs(r.y - it.y) <= yTol);
      if (r) r.items.push(it); else pageRows.push({ y: it.y, items: [it] });
    }
    for (const r of pageRows.sort((a, b) => b.y - a.y)) {
      r.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const it of r.items) {
        const last = cells[cells.length - 1];
        const gap = last ? it.x - last.end : Infinity, em = Math.max(it.size, 4);
        if (last && gap < cellGap * em) { last.s += (gap > 0.18 * em && !/\s$/.test(last.s) ? ' ' : '') + it.s; last.end = Math.max(last.end, it.end); }
        else cells.push({ x: it.x, end: it.end, s: it.s, size: it.size });
      }
      const out = cells.map(c => ({ x: Math.round(c.x * 10) / 10, end: Math.round(c.end * 10) / 10, s: c.s.replace(/\s+/g, ' ').trim(), size: c.size })).filter(c => c.s);
      if (out.length) rows.push({ page: p.page, y: Math.round(r.y * 10) / 10, cells: out });
    }
  }
  return rows;
}

if (typeof module !== 'undefined') module.exports = { pdfText, pdfRows };
