// The Roof Center customer sign-up form (the paper "Auto Hail Repair" form), filled in and signed on the rep's phone.
// Builds a one-to-two page PDF laid out like the paper form, which is saved to the job and emailed to the customer.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const fs = require('node:fs');
const path = require('node:path');
const { drawDiagram } = require('./pdf');
const CAR = require('./car-diagram');

let LOGO = null;
try { LOGO = fs.readFileSync(path.join(__dirname, 'logo-pdf.png')); } catch {}

const COMPANY = { tagline: 'Auto Hail Repair', phone: '1-866-401-4245', web: 'www.thedentcenter.com' };

// Damage type rows, in the paper form's order
const DAMAGE_ROWS = [
  ['hood', 'Hood'], ['front_cowl', 'Front Cowl Panel'], ['roof', 'Roof'], ['rear_cowl', 'Rear Cowl Panel'], ['deck_lid', 'Deck Lid / Tail Gate'],
  ['left_fender', 'Left Fender'], ['left_front_door', 'Left Front Door'], ['left_rear_door', 'Left Rear Door'], ['left_roof_rail', 'Left Roof Rail / Sail Panel'],
  ['left_quarter', 'Left Quarter Panel'], ['right_fender', 'Right Fender'], ['right_front_door', 'Right Front Door'], ['right_rear_door', 'Right Rear Door'],
  ['right_roof_rail', 'Right Roof Rail / Sail Panel'], ['right_quarter', 'Right Quarter Panel'], ['ri_headliner', 'Remove / Install Headliner'], ['ri_sunroof', 'Remove / Install Sunroof'],
];

// Word for word from the paper form
const AUTH_TEXT = 'I hereby authorize the complete repair of my vehicle, once approved by my insurance. I agree that Roof Center is not responsible for loss or damage to this vehicle and/or articles left in the vehicle, due to fire, theft or any other causes beyond its control. I also hereby grant permission to this company\'s employees to operate the vehicle for the purpose of testing and/or inspection. Further I acknowledge that if closer analysis reveals additional repairs are necessary, either I or my insurance company will be contacted for authorization of any additional repair charges. If new parts listed in the insurance estimate are not available or are repairable, I authorize Roof Center to repair such parts when possible. Old parts will be thrown away unless otherwise instructed. I authorize Roof Center to manufacture access to dents that may not be accessible due to their location on the vehicle. The total amount of the repair charges must be paid before the attached vehicle can be released for delivery. If insurance coverage pays either a portion of or the total amount due, I acknowledge that the insurance check/draft must be obtained by me or sent in advance by the insurance company. I also acknowledge that I must make arrangements with any lien holder or other payees to endorse the insurance check/draft prior to the release of the above repaired vehicle. I authorize any and all supplements payable directly to Roof Center for the consideration of repairs made to the vehicle. I hereby authorize Roof Center to act as power of attorney to sign or endorse any check and/or drafts made payable to me and any release thereto, as settlement for my claim for damage to this vehicle. Roof Center is not responsible for prior damage listed on vehicle diagram to the right or damage found in photographs taken upon check-in or by insurance company. If I remove my vehicle from the shop before repairs are complete, I agree to pay for the work completed including any applicable handling fees or service charges. To secure payment in amount of repairs, an expressed mechanics lien on the vehicle is acknowledged and I further agree to pay reasonable attorneys fees and court costs in the event that legal action becomes necessary to enforce this contract. Roof Center may also repossess my vehicle if payment is not secured.';

const W = 612, H = 792, M = 32, GAP = 16, COL = (W - 2 * M - GAP) / 2;
const INK = rgb(0.1, 0.11, 0.13), GRAY = rgb(0.42, 0.45, 0.5), RULE = rgb(0.6, 0.62, 0.66), BAR = rgb(0.13, 0.14, 0.16);
const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
const money = n => n == null || n === '' || isNaN(Number(n)) ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Where the car is repaired — the valet picks one on the sign-off screen (the canvassing app uses Addison)
const FACILITIES = {
  addison: { label: 'Addison, TX', lines: ['THE ROOF CENTER LLC', '15200 MIDWAY RD', 'ADDISON, TX 75001'] },
  phoenix: { label: 'Phoenix, AZ', lines: ['THE ROOF CENTER LLC', '2510 W DUNLAP AVE SUITE #100', 'PHOENIX, AZ 85021'] },
};
// Direction to Pay — from the company's paper form, with the new mailing address
const DTP = {
  facility: FACILITIES.addison.lines, taxId: '800276747',
  text: 'By signing this form I authorize the above named insurance company to issue payment for the damages on my vehicle as well as rental car payment to DC Roof Center and mail directly to the address below.',
  payable: 'The check will be made payable to the Roof Center only and mailed to the address below:',
  mailTo: ['ROOF CENTER', '905 South Bluffview Dr', 'Lucas, TX 75002'],
};

// One page: customer / vehicle / insurance info, estimated total, repair authorization and direction to pay, one signature
async function buildSignupPdf(f) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Roof Center Repair Authorization & Direction to Pay - Job ${f.jobNo}`);
  doc.setAuthor('The Roof Center');
  doc.setCreationDate(new Date());
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), boldIt = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  const page = doc.addPage([W, H]);
  const text = (t, x, y, size = 9, f2 = font, color = INK) => page.drawText(clean(t), { x, y, size, font: f2, color });
  const fit = (t, f2, size, w) => { let s = clean(t); while (s && f2.widthOfTextAtSize(s, size) > w) s = s.slice(0, -1); return s; };
  const wrap = (t, f2, size, width) => {
    const out = [];
    for (const para of clean(t).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) { const test = line ? line + ' ' + word : word; if (f2.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = word; } else line = test; }
      out.push(line);
    }
    return out;
  };
  const bar = (t, x, y, w) => {
    page.drawRectangle({ x, y: y - 15, width: w, height: 15, color: BAR });
    const tw = font.widthOfTextAtSize(t, 10.5);
    text(t, x + (w - tw) / 2, y - 11, 10.5, font, rgb(1, 1, 1));
    return y - 18;
  };
  const line = (label, value, x, y, w, { h = 13.4, size = 9.2 } = {}) => {
    const lw = font.widthOfTextAtSize(clean(label), 8.4) + 4;
    text(label, x, y - h + 4, 8.4, font, GRAY);
    text(fit(value, bold, size, w - lw - 2), x + lw, y - h + 4, size, bold);
    page.drawLine({ start: { x, y: y - h + 1.5 }, end: { x: x + w, y: y - h + 1.5 }, thickness: 0.5, color: RULE });
    return y - h;
  };
  const para = (t, x, y, w, size, f2 = font, gap = 1.5) => { for (const l of wrap(t, f2, size, w)) { text(l, x, y - size, size, f2); y -= size + gap; } return y; };
  const yn = v => v === 'Yes' ? '[X] Y   [  ] N' : v === 'No' ? '[  ] Y   [X] N' : '[  ] Y   [  ] N';

  // ---- header ----
  const top = H - M;
  let logo = null; if (LOGO) { try { logo = await doc.embedPng(LOGO); } catch {} }
  if (logo) { const lh = 36; page.drawImage(logo, { x: M, y: top - lh, width: logo.width * lh / logo.height, height: lh }); }
  text(COMPANY.tagline, M, top - 52, 14, font);
  text(`${COMPANY.phone}  -  ${COMPANY.web}`, M, top - 65, 8.5, font, GRAY);
  const rx = M + COL + GAP;
  text('THE ROOF CENTER', rx + COL - boldIt.widthOfTextAtSize('THE ROOF CENTER', 17), top - 16, 17, boldIt);
  let hy = top - 26;
  hy = line('Representative:', f.rep, rx, hy, COL);
  hy = line('Estimate Date:', f.estimateDate, rx, hy, COL);
  hy = line('Job #:', f.jobNo, rx, hy, COL);

  // ---- left: customer + vehicle ----
  let ly = top - 76;
  ly = bar('CUSTOMER INFORMATION', M, ly, COL);
  ly = line('Name:', f.name, M, ly, COL);
  ly = line('Address:', f.address, M, ly, COL);
  ly = line('City, State, Zip:', [f.city, [f.st, f.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), M, ly, COL);
  ly = line('Email Address:', f.email, M, ly, COL);
  ly = line('Cell Phone:', f.cellPhone, M, ly, COL);
  { const half = COL / 2; const y2 = line('Home:', f.homePhone, M, ly, half - 6); line('Work:', f.workPhone, M + half, ly, half); ly = y2; }
  ly = line('Rental Car needed?', yn(f.rentalNeeded), M, ly, COL);
  ly = line('Rental Car coverage on insurance policy?', yn(f.rentalCoverage), M, ly, COL);
  ly -= 4; ly = bar('VEHICLE INFORMATION', M, ly, COL);
  { const half = COL * 0.58; const y2 = line('Color:', f.color, M, ly, half - 6); line('Year:', f.year, M + half, ly, COL - half); ly = y2; }
  { const half = COL / 2; const y2 = line('Make:', f.make, M, ly, half - 6); line('Model:', f.model, M + half, ly, half); ly = y2; }
  ly = line('License Plate #:', f.plate, M, ly, COL);
  ly = line('VIN:', f.vin, M, ly, COL);

  // ---- right: insurance + estimate ----
  let ry = top - 76;
  ry = bar('INSURANCE INFORMATION', rx, ry, COL);
  ry = line('Insurance Company:', f.insurance, rx, ry, COL);
  ry = line('Deductible Amount:', f.deductible, rx, ry, COL);
  ry = line('Claim #:', f.claim, rx, ry, COL);
  ry = line('Policy #:', f.policy, rx, ry, COL);
  ry = line('Date of Loss:', f.dol, rx, ry, COL);
  ry = line("Adjuster's Name:", f.adjName, rx, ry, COL);
  { const half = COL * 0.7; const y2 = line("Adjuster's Phone #:", f.adjPhone, rx, ry, half - 6); line('Ext.', f.adjExt, rx + half, ry, COL - half); ry = y2; }
  ry = line("Adjuster's Fax #:", f.adjFax, rx, ry, COL);
  ry -= 4; ry = bar('ESTIMATE', rx, ry, COL);
  text('TOTAL:', rx + 2, ry - 16, 11, bold);
  text(f.estimateTotal ? money(f.estimateTotal) : '$', rx + 60, ry - 16, 12, bold);
  page.drawLine({ start: { x: rx + 56, y: ry - 19 }, end: { x: rx + COL, y: ry - 19 }, thickness: 0.8, color: INK });
  ry -= 26;
  ry = para('Prior damage and hail damage are documented with photos saved to this job.', rx, ry, COL, 7.4, font) - 2;

  // ---- repair authorization (full width) ----
  let y = Math.min(ly, ry) - 10;
  const aw = W - 2 * M, asize = 6.9;
  const authLines = wrap(AUTH_TEXT, font, asize, aw - 12);
  const aH = authLines.length * (asize + 1.5) + 22;
  page.drawRectangle({ x: M, y: y - aH, width: aw, height: aH, borderColor: INK, borderWidth: 1 });
  text('REPAIR AUTHORIZATION', M + 6, y - 11, 8.5, bold);
  let ty = y - 16;
  for (const l of authLines) { text(l, M + 6, ty - asize, asize); ty -= asize + 1.5; }
  y -= aH + 8;

  // ---- direction to pay (full width) ----
  const dH = 134;
  page.drawRectangle({ x: M, y: y - dH, width: aw, height: dH, borderColor: INK, borderWidth: 1 });
  const dTitle = 'DIRECTION TO PAY';
  text(dTitle, M + (aw - bold.widthOfTextAtSize(dTitle, 10)) / 2, y - 13, 10, bold);
  const c1x = M + 8, c1w = aw * 0.34, c2x = M + 8 + c1w + 12, c2w = aw - c1w - 28;
  let dy = y - 26;
  text('REPAIR FACILITY:', c1x, dy - 8, 7.4, bold, GRAY); dy -= 11;
  for (const l of f.facility || DTP.facility) { text(l, c1x, dy - 8.4, 8.4, bold); dy -= 10.4; }
  text(`TAX ID #${DTP.taxId}`, c1x, dy - 8, 7.6, font); dy -= 13;
  text('MAIL CHECK TO:', c1x, dy - 8, 7.4, bold, GRAY); dy -= 11;
  for (const l of DTP.mailTo) { text(l, c1x, dy - 8.4, 8.4, bold); dy -= 10.4; }
  let ey = y - 24;
  ey = line('Customer Name:', f.name, c2x, ey, c2w, { h: 13 });
  ey = line('Insurance Co:', f.insurance, c2x, ey, c2w, { h: 13 });
  ey = line('Claim Number:', f.claim, c2x, ey, c2w, { h: 13 });
  ey -= 4;
  ey = para(DTP.text, c2x, ey, c2w, 7.6, font);
  ey = para(DTP.payable + ' ' + DTP.mailTo.join(', ') + '.', c2x, ey - 1, c2w, 7.6, bold);
  y -= dH + 10;

  // ---- one signature for both ----
  const sx = M, sw = aw * 0.62;
  text('X', sx, y - 30, 13, bold);
  page.drawLine({ start: { x: sx + 12, y: y - 32 }, end: { x: sx + sw, y: y - 32 }, thickness: 0.8, color: INK });
  if (f.signature) { try { const img = await doc.embedPng(f.signature); const sh = 30, sw2 = Math.min(sw - 24, img.width * sh / img.height); page.drawImage(img, { x: sx + 18, y: y - 31, width: sw2, height: sh }); } catch {} }
  text(fit(`Insured's / Customer's signature - authorizes the repair and the direction to pay above - ${f.signerName || ''}`, font, 7.4, sw), sx + 12, y - 42, 7.4, font, GRAY);
  const dx = sx + sw + 20;
  text('Date Signed:', dx, y - 28, 8.4, font, GRAY);
  text(fit(f.signedDate || f.signedAtText || '', bold, 9.2, W - M - dx - 56), dx + 54, y - 28, 9.2, bold);
  page.drawLine({ start: { x: dx + 52, y: y - 32 }, end: { x: W - M, y: y - 32 }, thickness: 0.6, color: INK });
  y -= 54;

  const rec = [`Signed electronically on the representative's phone by ${f.signerName || 'the customer'} on ${f.signedAtText || ''}.`,
    f.gps ? `Location: ${f.gps.lat.toFixed(5)}, ${f.gps.lng.toFixed(5)} (within ${Math.round(f.gps.accuracy || 0)} m).` : 'Location: not available.',
    `Representative: ${f.rep || ''}.  IP: ${f.ip || ''}.`].join('  ');
  for (const l of wrap(rec, font, 6.3, W - 2 * M)) { text(l, M, y - 6.3, 6.3, font, GRAY); y -= 8; }
  return Buffer.from(await doc.save());
}

module.exports = { buildSignupPdf, DAMAGE_ROWS, AUTH_TEXT, COMPANY, DTP, FACILITIES };
