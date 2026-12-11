// Builds the signed vehicle condition report PDF (info + signatures on page 1, photos after).
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const fs = require('node:fs');
const path = require('node:path');
// The company's logo and name (Settings → Company profile, src/brand.js)
const brand = () => require('./brand');
// Brand colors from thedentcenter.com
const NAVY = rgb(0.302, 0.376, 0.647), GOLD = rgb(1, 0.867, 0), INK = rgb(0.12, 0.137, 0.157), GRAY = rgb(0.4, 0.45, 0.5), RED = rgb(0.75, 0.15, 0.15), LINE = rgb(0.85, 0.87, 0.9);
const W = 612, H = 792, M = 40;

const { degrees } = require('pdf-lib');

// Draw the top-down car outline with numbered damage marks.
// (x, yTop) is the top-left corner of the drawing; height in points. Returns the drawing's width.
function drawDiagram(page, font, bold, diagram, x, yTop, height, marks = [], prior = []) {
  const s = height / diagram.height, w = diagram.width * s;
  for (const d of diagram.paths) page.drawSvgPath(d, { x, y: yTop, scale: s, borderColor: rgb(0.25, 0.27, 0.3), borderWidth: 1 });
  for (const l of diagram.labels) {
    const size = 6.5, tw = bold.widthOfTextAtSize(l.text, size);
    if (l.rotate) {
      const px = x + l.x * s + (l.rotate > 0 ? -size / 2 : size / 2), py = yTop - l.y * s + (l.rotate > 0 ? tw / 2 : -tw / 2);
      page.drawText(l.text, { x: px, y: py, size, font: bold, color: GRAY, rotate: degrees(-l.rotate) });
    } else page.drawText(l.text, { x: x + l.x * s - tw / 2, y: yTop - l.y * s - size / 2, size, font: bold, color: GRAY });
  }
  const dot = (m, filled) => {
    const cx = x + m.pos_x * s, cy = yTop - m.pos_y * s, r = 7;
    page.drawCircle({ x: cx, y: cy, size: r, color: filled ? RED : rgb(1, 1, 1), borderColor: filled ? RED : GRAY, borderWidth: 1.2, opacity: filled ? 0.95 : 0.9 });
    const t = String(m.n), tw = bold.widthOfTextAtSize(t, 7.5);
    page.drawText(t, { x: cx - tw / 2, y: cy - 2.7, size: 7.5, font: bold, color: filled ? rgb(1, 1, 1) : GRAY });
  };
  prior.forEach(m => dot(m, false));
  marks.forEach(m => dot(m, true));
  return w;
}

async function mergePdfs(buffers) {
  const out = await PDFDocument.create();
  for (const b of buffers) {
    const src = await PDFDocument.load(b);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
  }
  out.setTitle(`${brand().profile().name} Rental Agreement and Condition Report`);
  out.setAuthor(brand().profile().name);
  return Buffer.from(await out.save());
}

// Standard PDF fonts only handle basic Latin characters
const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

async function buildReport(r) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${r.typeLabel} - Job ${r.jobNumber}`);
  doc.setAuthor(brand().profile().name);
  doc.setCreationDate(new Date());
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page, y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const ensure = h => { if (y - h < M + 20) newPage(); };

  function wrap(text, f, size, width) {
    const out = [];
    for (const para of clean(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const test = line ? line + ' ' + word : word;
        if (f.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = word; } else line = test;
      }
      out.push(line);
    }
    return out;
  }
  function text(str, { x = M, size = 10, f = font, color = rgb(0.1, 0.12, 0.15), width = W - 2 * M, gap = 3 } = {}) {
    for (const line of wrap(str, f, size, width)) { ensure(size + gap); page.drawText(line, { x, y: y - size, size, font: f, color }); y -= size + gap; }
  }
  function heading(str) { y -= 8; ensure(30); text(str, { size: 12, f: bold, color: NAVY }); page.drawLine({ start: { x: M, y: y - 1 }, end: { x: W - M, y: y - 1 }, thickness: 1, color: LINE }); y -= 8; }
  function rows(pairs) {
    const colW = (W - 2 * M) / 2;
    for (let i = 0; i < pairs.length; i += 2) {
      const startY = y; let minY = y;
      [pairs[i], pairs[i + 1]].forEach((p, k) => {
        if (!p) return;
        y = startY;
        text(p[0].toUpperCase(), { x: M + k * colW, size: 7.5, f: bold, color: GRAY, width: colW - 12, gap: 2 });
        text(p[1] || '-', { x: M + k * colW, size: 10, width: colW - 12 });
        minY = Math.min(minY, y);
      });
      y = minY - 6;
    }
  }

  // ---- Page 1: header ----
  newPage();
  // White header with the company logo and a yellow rule, matching the website
  const logoImg = await brand().embedLogo(doc);
  if (logoImg) {
    const lh = 46, lw = logoImg.width * (lh / logoImg.height);
    page.drawImage(logoImg, { x: M, y: H - 22 - lh, width: lw, height: lh });
  } else {
    page.drawText(clean(brand().profile().name.toUpperCase()), { x: M, y: H - 46, size: 18, font: bold, color: INK });
  }
  page.drawRectangle({ x: 0, y: H - 80, width: W, height: 5, color: GOLD });
  const t = clean(r.typeLabel).toUpperCase();
  page.drawText(t, { x: W - M - bold.widthOfTextAtSize(t, 13), y: H - 36, size: 13, font: bold, color: NAVY });
  const sub = 'Vehicle Condition Report';
  page.drawText(sub, { x: W - M - font.widthOfTextAtSize(sub, 10), y: H - 51, size: 10, font, color: INK });
  const jn = `Job ${clean(r.jobNumber)} - Report #${r.reportId}`;
  page.drawText(jn, { x: W - M - font.widthOfTextAtSize(jn, 9), y: H - 64, size: 9, font, color: GRAY });
  y = H - 96;

  heading('Vehicle');
  rows([['Vehicle', r.vehicleDesc], ['Plate / VIN', r.plateVin], ['Odometer', r.mileage != null ? Number(r.mileage).toLocaleString('en-US') + ' mi' : '-'], ['Fuel level', r.fuelLevel]]);

  heading('Customer & visit');
  rows([['Customer', r.customerName], ['Phone', r.customerPhone], ['Address', r.address], ['Insurance claim #', r.claimNumber],
    ['Valet', r.valetName], ['Signed', r.signedAtText], ['GPS location', r.gpsText], ['Photos', String(r.photos.length)]]);

  const damage = r.photos.filter(p => p.is_damage).sort((a, b) => (a.n || 0) - (b.n || 0));
  const otherNotes = r.photos.filter(p => !p.is_damage && p.note);
  heading(`Noted condition / existing damage (${damage.length})`);
  const hasDiagram = !!(r.diagram && ((r.marks && r.marks.length) || (r.priorMarks && r.priorMarks.length)));
  if (!damage.length) text('No existing damage was noted.', { color: GRAY });
  damage.forEach(p => text(`${p.n}. ${p.label || 'Damage'}${p.note ? ' - ' + p.note : ''}`));
  otherNotes.forEach(p => text(`- ${p.label || 'Photo'}: ${p.note}`));
  if (damage.length || hasDiagram) text('See the damage page: the numbers on the car diagram match the numbered photos beside it.', { size: 8, color: GRAY });
  if (r.notes) { y -= 4; text('Valet notes: ' + r.notes); }

  heading('Sign-off');
  text(r.signoffText, { size: 9.5 });
  y -= 6;
  ensure(120);
  const sigW = (W - 2 * M - 20) / 2;
  async function sigBox(x, png, label, name) {
    const top = y;
    page.drawRectangle({ x, y: top - 80, width: sigW, height: 80, borderColor: LINE, borderWidth: 1 });
    if (png) {
      try {
        const img = await doc.embedPng(png);
        const s = Math.min((sigW - 10) / img.width, 70 / img.height);
        page.drawImage(img, { x: x + (sigW - img.width * s) / 2, y: top - 75, width: img.width * s, height: img.height * s });
      } catch { page.drawText('(signature image unreadable)', { x: x + 8, y: top - 45, size: 9, font, color: RED }); }
    }
    page.drawText(clean(label), { x, y: top - 94, size: 7.5, font: bold, color: GRAY });
    page.drawText(clean(name || '-'), { x, y: top - 107, size: 10, font });
  }
  await sigBox(M, r.customerSig, 'CUSTOMER SIGNATURE', r.customerSigner);
  await sigBox(M + sigW + 20, r.valetSig, clean(brand().profile().name.toUpperCase() + ' SIGNATURE'), r.valetName);
  y -= 118;
  text(`Signed electronically ${r.signedAtText}. ${r.gpsText !== '-' ? 'Location ' + r.gpsText + '. ' : ''}A copy of this report is kept on file with ${brand().profile().name}${r.customerEmail ? ' and sent to ' + r.customerEmail : ''}.`, { size: 8, color: GRAY });

  async function drawPhoto(p, x, top, cellW, imgH) {
    page.drawRectangle({ x, y: top - imgH, width: cellW, height: imgH, color: rgb(0.95, 0.96, 0.97), borderColor: p.is_damage ? RED : LINE, borderWidth: p.is_damage ? 2 : 1 });
    try {
      const img = p.buffer[0] === 0x89 ? await doc.embedPng(p.buffer) : await doc.embedJpg(p.buffer);
      const sc = Math.min((cellW - 4) / img.width, (imgH - 4) / img.height);
      page.drawImage(img, { x: x + (cellW - img.width * sc) / 2, y: top - imgH + (imgH - img.height * sc) / 2, width: img.width * sc, height: img.height * sc });
    } catch { page.drawText('(image could not be embedded)', { x: x + 10, y: top - imgH / 2, size: 9, font, color: RED }); }
    let cy = top - imgH - 8;
    for (const line of wrap(caption(p), p.is_damage ? bold : font, 9, cellW)) {
      page.drawText(line, { x, y: cy - 9, size: 9, font: p.is_damage ? bold : font, color: p.is_damage ? RED : INK }); cy -= 12;
    }
    if (p.takenAtText) { page.drawText(clean(p.takenAtText), { x, y: cy - 8, size: 7.5, font, color: GRAY }); cy -= 11; }
    return cy;
  }
  const caption = p => `${p.n ? '#' + p.n + ' ' : ''}${p.label && !String(p.label).startsWith('#') ? p.label : (p.label || (p.is_damage ? 'Damage' : 'Photo'))}${p.note ? ': ' + p.note : ''}`;

  // ---- Damage page(s): car diagram on the left, the numbered damage photos beside it ----
  if (damage.length || hasDiagram) {
    const diagH = 330, colL = r.diagram ? r.diagram.width * (diagH / r.diagram.height) + 10 : 0;
    const gapX = 22, rx = M + colL + gapX, rw = W - M - rx, imgH = 162;
    const startDamagePage = cont => {
      newPage();
      text(cont ? 'Damage locations & photos (continued)' : 'Damage locations & photos', { size: 14, f: bold, color: NAVY });
      text('The numbers on the car match the numbered photos.', { size: 8.5, color: GRAY });
      y -= 16;
      const top = y;
      if (r.diagram) {
        drawDiagram(page, font, bold, r.diagram, M + 5, top, diagH, r.marks || [], r.priorMarks || []);
        let ly = top - diagH - 26;
        const leg = (label, filled) => {
          page.drawCircle({ x: M + 10, y: ly + 3, size: 5, color: filled ? RED : rgb(1, 1, 1), borderColor: filled ? RED : GRAY, borderWidth: 1 });
          page.drawText(label, { x: M + 20, y: ly, size: 7.5, font, color: GRAY }); ly -= 12;
        };
        if ((r.marks || []).length) leg('Damage noted on this report', true);
        if ((r.priorMarks || []).length) leg('Already recorded earlier', false);
        ly -= 4;
        for (const p of damage) {
          for (const line of wrap(`${p.n}. ${p.label || 'Damage'}${p.pos_x == null ? ' (not marked)' : ''}`, font, 8, colL)) {
            if (ly < M + 24) break;
            page.drawText(line, { x: M, y: ly, size: 8, font, color: INK }); ly -= 10.5;
          }
        }
      }
      return top;
    };
    let top = startDamagePage(false);
    if (!damage.length) page.drawText('No new damage was photographed on this report.', { x: rx, y: top - 12, size: 10, font, color: GRAY });
    for (const p of damage) {
      const capH = wrap(caption(p), bold, 9, rw).length * 12 + (p.takenAtText ? 11 : 0) + 16;
      if (top - imgH - capH < M + 20) top = startDamagePage(true);
      top = await drawPhoto(p, rx, top, rw, imgH) - 10;
    }
  }

  // ---- Walk-around photos, two per row ----
  const walk = r.photos.filter(p => !p.is_damage);
  if (walk.length) {
    newPage();
    text(damage.length ? 'Walk-around photos' : 'Photos', { size: 14, f: bold, color: NAVY }); y -= 6;
    const cellW = (W - 2 * M - 16) / 2, imgH = 200;
    for (let i = 0; i < walk.length; i += 2) {
      const pair = [walk[i], walk[i + 1]].filter(Boolean);
      const capLines = pair.map(p => wrap(caption(p), font, 9, cellW).length);
      const blockH = imgH + 8 + Math.max(...capLines) * 12 + 14;
      ensure(blockH);
      const top = y;
      for (let k = 0; k < pair.length; k++) await drawPhoto(pair[k], M + k * (cellW + 16), top, cellW, imgH);
      y = top - blockH;
    }
  }

  // Footer on every page
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const f = `${brand().profile().name} - ${clean(r.typeLabel)} - Job ${clean(r.jobNumber)} - Report #${r.reportId} - Page ${i + 1} of ${pages.length}`;
    pg.drawText(f, { x: M, y: 20, size: 7.5, font, color: GRAY });
  });

  return Buffer.from(await doc.save());
}

// ---------------------------------------------------------------------------
// Rental Agreement — laid out like The Roof Center's paper form
// ---------------------------------------------------------------------------
async function buildAgreement(o) {
  const { A, a } = o;
  const doc = await PDFDocument.create();
  doc.setTitle(`Rental Agreement ${o.ra}`);
  doc.setAuthor(brand().profile().name);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const M2 = 34, CW = W - 2 * M2;
  let page, y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M2; };
  const ensure = h => { if (y - h < M2 + 18) newPage(); };
  const wrapT = (t, f, size, width) => {
    const out = [];
    for (const para of clean(t).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const test = line ? line + ' ' + word : word;
        if (f.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = word; } else line = test;
      }
      out.push(line);
    }
    return out;
  };
  // Text block at (x, y) of a given width; returns the new y below it (does not move the page cursor)
  const block = (t, x, yy, width, { size = 7.4, f = font, color = INK, gap = 1.6 } = {}) => {
    for (const line of wrapT(t, f, size, width)) { page.drawText(line, { x, y: yy - size, size, font: f, color }); yy -= size + gap; }
    return yy;
  };
  const embed = async png => { if (!png) return null; try { return await doc.embedPng(png); } catch { return null; } };
  // One row of labeled boxes, like the paper form's grid
  const row = (cells, h = 25) => {
    ensure(h);
    let x = M2;
    const total = cells.reduce((s, c) => s + c[2], 0);
    for (const [label, value, wPart] of cells) {
      const w = CW * wPart / total;
      page.drawRectangle({ x, y: y - h, width: w, height: h, borderColor: rgb(0.55, 0.57, 0.6), borderWidth: 0.6 });
      page.drawText(clean(label), { x: x + 3, y: y - 8, size: 6, font: bold, color: GRAY });
      let v = clean(value ?? '');
      while (v && font.widthOfTextAtSize(v, 9.5) > w - 6) v = v.slice(0, -1);
      page.drawText(v || '', { x: x + 3, y: y - h + 5, size: 9.5, font, color: INK });
      x += w;
    }
    y -= h;
  };
  const bar = (t, color = INK) => {
    ensure(18);
    page.drawRectangle({ x: M2, y: y - 15, width: CW, height: 15, color });
    const tw = bold.widthOfTextAtSize(t, 9.5);
    page.drawText(t, { x: M2 + (CW - tw) / 2, y: y - 11, size: 9.5, font: bold, color: rgb(1, 1, 1) });
    y -= 19;
  };

  // ---- Header ----
  newPage();
  const logo = await brand().embedLogo(doc);
  if (logo) { const lh = 40; page.drawImage(logo, { x: M2, y: H - M2 - lh, width: logo.width * lh / logo.height, height: lh }); }
  const title = A.TITLE;
  page.drawText(title, { x: W / 2 - bold.widthOfTextAtSize(title, 17) / 2 + 30, y: H - M2 - 22, size: 17, font: bold, color: INK });
  const rt = [[`RA # ${o.ra}`, 10.5, bold], [`Claim # ${o.claimNumber || '________________'}`, 10, bold], [`Job ${o.jobNumber}`, 8.5, font]];
  let ry = H - M2 - 10;
  for (const [t, sz, f] of rt) { page.drawText(clean(t), { x: W - M2 - f.widthOfTextAtSize(clean(t), sz), y: ry, size: sz, font: f, color: INK }); ry -= sz + 4; }
  y = H - M2 - 48;
  page.drawRectangle({ x: 0, y: y, width: W, height: 4, color: GOLD });
  y -= 10;

  // ---- Renter (name, phone, address and insurance come from the customer's job; license, DOB and SSN are entered at drop-off) ----
  row([["Renter (Print)", a.renter_name, 2.2], ['Phone', a.phone, 1.2], ['Social Security #', o.ssnMasked, 1.2], ['Date of Birth', a.dob, 1]]);
  row([['Home Address', a.address, 2.4], ['City', a.city, 1.3], ['State', a.state, 0.5], ['Zip', a.zip, 0.8]]);
  row([["Driver's License #", a.dl_number, 1.6], ['State', a.dl_state, 0.5], ['Exp. Date', a.dl_exp, 0.9], ['Insurance Company', a.ins_company, 1.6], ['Policy No.', a.ins_policy, 1.2]]);
  y -= 6;
  // ---- Vehicle + dates ----
  row([['Vehicle #', o.vehicle.unit, 0.8], ['Year/Make', o.vehicle.yearMake, 1.4], ['Model', o.vehicle.model, 1.2], ['Tag', o.vehicle.tag, 0.9], ['Color', o.vehicle.color, 0.9]]);
  row([['Date/Time Out', o.outText, 1], ['Date/Time Due In', o.dueText, 1]]);
  y -= 6;

  // ---- Fuel: gauge at drop-off + return policy the renter initials ----
  {
    ensure(70);
    const levels = A.FUEL_LEVELS, idx = levels.indexOf(o.fuelOut), gx = M2, gw = 190, gTop = y;
    page.drawText('FUEL OUT', { x: gx, y: gTop - 9, size: 8, font: bold, color: INK });
    page.drawText(clean(o.fuelOut ? (o.fuelOut === 'F' ? 'Full' : o.fuelOut === 'E' ? 'Empty' : o.fuelOut + ' tank') : 'Not recorded'), { x: gx + 48, y: gTop - 9, size: 9.5, font: bold, color: o.fuelOut ? INK : RED });
    const by = gTop - 30, bh = 13;
    page.drawRectangle({ x: gx, y: by, width: gw, height: bh, borderColor: INK, borderWidth: 1 });
    if (idx >= 0) page.drawRectangle({ x: gx + 1, y: by + 1, width: Math.max(0, (gw - 2) * idx / (levels.length - 1)), height: bh - 2, color: rgb(0.12, 0.48, 0.25) });
    levels.forEach((l, k) => {
      const tx = gx + gw * k / (levels.length - 1);
      page.drawLine({ start: { x: tx, y: by - 3 }, end: { x: tx, y: by + bh + 3 }, thickness: k === idx ? 2 : 0.7, color: k === idx ? RED : INK });
      const lw2 = bold.widthOfTextAtSize(l, 8);
      page.drawText(l, { x: Math.min(Math.max(tx - lw2 / 2, gx - 2), gx + gw - lw2 + 2), y: by - 12, size: 8, font: k === idx ? bold : font, color: INK });
    });
    const tx0 = gx + gw + 18, tw0 = CW - (gw + 18) - 62;
    const ty = block(o.fuelText || '', tx0, gTop, tw0, { size: 7.4, f: font });
    // initials box
    const ix = M2 + CW - 54, iy = gTop - 4;
    page.drawRectangle({ x: ix, y: iy - 26, width: 54, height: 26, borderColor: GRAY, borderWidth: 0.7 });
    page.drawText('Renter initials', { x: ix + 2, y: iy - 34, size: 6, font, color: GRAY });
    const ini = await embed(o.initials);
    if (ini && o.fuelAckAt) { const s2 = Math.min(50 / ini.width, 22 / ini.height); page.drawImage(ini, { x: ix + 2, y: iy - 24, width: ini.width * s2, height: ini.height * s2 }); }
    if (o.fuelAckAt) page.drawText(clean(o.fuelAckAt), { x: ix - 2 - font.widthOfTextAtSize(clean(o.fuelAckAt), 5.8) + 54, y: iy - 41, size: 5.8, font, color: GRAY });
    y = Math.min(by - 18, ty, iy - 44) - 4;
  }
  bar(A.AGE_NOTICE);

  // ---- Terms (left) and coverage elections (right) ----
  ensure(260);
  const colGap = 14, leftW = CW * 0.47, rightW = CW - leftW - colGap, rightX = M2 + leftW + colGap;
  const top = y;
  let ly = top;
  for (const t of A.TERMS) {
    ly = block(t.heading, M2, ly, leftW, { f: bold, size: 7.6 });
    ly = block(t.text, M2, ly, leftW);
    if (t.bold) ly = block(t.bold, M2, ly, leftW, { f: bold });
    ly -= 5;
  }
  const initialsImg = await embed(o.initials);
  let cy = top;
  for (const c of A.COVERAGES) {
    cy = block(c.name, rightX, cy, rightW, { f: bold, size: 8.4 });
    if (c.intro) cy = block(c.intro, rightX, cy, rightW, { size: 6.9 });
    const choice = a[c.key];
    const stmt = choice === 'accepted' ? c.accept : choice === 'declined' ? c.decline : 'No selection made.';
    // initials box + ACCEPTED / DECLINED
    const boxY = cy - 2;
    page.drawRectangle({ x: rightX, y: boxY - 18, width: 40, height: 18, borderColor: GRAY, borderWidth: 0.6 });
    if (initialsImg && choice) { const s = Math.min(36 / initialsImg.width, 15 / initialsImg.height); page.drawImage(initialsImg, { x: rightX + 2, y: boxY - 17, width: initialsImg.width * s, height: initialsImg.height * s }); }
    const tag = choice ? choice.toUpperCase() : 'NOT SELECTED';
    page.drawRectangle({ x: rightX + 44, y: boxY - 14, width: bold.widthOfTextAtSize(tag, 7.5) + 8, height: 11, color: choice === 'accepted' ? rgb(0.12, 0.48, 0.25) : choice === 'declined' ? rgb(0.45, 0.47, 0.5) : RED });
    page.drawText(tag, { x: rightX + 48, y: boxY - 11.5, size: 7.5, font: bold, color: rgb(1, 1, 1) });
    if (a[c.key + '_at']) { const at = clean(o.fmtTime ? o.fmtTime(a[c.key + '_at']) : new Date(a[c.key + '_at']).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'); page.drawText(at, { x: rightX + 56 + bold.widthOfTextAtSize(tag, 7.5), y: boxY - 11.5, size: 6, font, color: GRAY }); }
    cy = block(stmt, rightX + 44, boxY - 17, rightW - 44, { size: 6.9 });
    cy = Math.min(cy, boxY - 22) - 6;
  }
  y = Math.min(ly, cy) - 4;

  // ---- Signatures ----
  const sigBox = async (png, label, name, x, width) => {
    const img = await embed(png);
    page.drawText('X', { x, y: y - 30, size: 13, font: bold, color: INK });
    page.drawLine({ start: { x: x + 12, y: y - 32 }, end: { x: x + width, y: y - 32 }, thickness: 0.8, color: INK });
    if (img) { const s = Math.min((width - 20) / img.width, 30 / img.height); page.drawImage(img, { x: x + 16, y: y - 31, width: img.width * s, height: img.height * s }); }
    page.drawText(clean(label + (name ? ` - ${name}` : '')), { x: x + 12, y: y - 42, size: 7.5, font, color: GRAY });
  };
  ensure(110);
  y = block(A.SIGN_STATEMENT, M2, y, CW, { size: 7.6 }) - 4;
  const half = (CW - 20) / 2, sigTop = y;
  // left: renter's signature on the agreement
  await sigBox(o.renterSig, "Renter's Signature", a.renter_name, M2, half);
  if (a.addl_driver_name) { y -= 50; await sigBox(o.addlSig, "Additional Driver's Signature", a.addl_driver_name, M2, half); } // older agreements only
  const leftBottom = y - 50;
  // right: insurance billing approval, signed separately
  const bx = M2 + half + 20;
  const boxTop = sigTop - 4, boxH = 82;
  page.drawRectangle({ x: bx, y: boxTop - boxH, width: half, height: boxH, borderColor: INK, borderWidth: 1.4 });
  y = block(A.INSURANCE_AUTH, bx + 8, boxTop - 6, half - 16, { f: bold, size: 8.2 }) + 2;
  await sigBox(o.authSig, 'Renter', a.renter_name, bx + 8, half - 16);
  y = Math.min(leftBottom, boxTop - boxH) - 8;
  page.drawText(clean('Prior damage: see the photos and notes in the Rental Drop-off Condition Report attached to this agreement.'), { x: M2, y: y - 4, size: 7.6, font: bold, color: INK });
  y -= 16;

  page.drawText(clean(`Signed electronically ${o.signedAtText} with ${brand().profile().name} representative ${o.valetName || ''}${o.gpsText ? ' at GPS ' + o.gpsText : ''}.`), { x: M2, y: y, size: 7, font, color: GRAY });

  const pages = doc.getPages();
  pages.forEach((pg, k) => {
    const f = clean(`${brand().profile().name} Rental Agreement ${o.ra} - Page ${k + 1} of ${pages.length}`);
    pg.drawText(f, { x: M2, y: 16, size: 7, font, color: GRAY });
  });
  return Buffer.from(await doc.save());
}

module.exports = { buildReport, buildAgreement, mergePdfs, drawDiagram };
