// The final copy of the repair authorization & direction to pay: the signed sheet with the FINAL AMOUNT (the job's
// AMOUNT APPROVED) written on it. Made when the roof is finished (the job's completed date filled in, or its task status
// set to a done status), saved to the job's documents (and so to the DIRECTION TO PAY folder in Drive) and emailed to the customer.
//
// The signed original is never redrawn: the amount is stamped on top of a copy, so the signature and everything the
// customer signed stay exactly as they were.
//  - Sheets this app made (src/signup-form.js): the amount goes in the empty space under the ESTIMATE total.
//  - Anything else (a scanned paper form uploaded by the office): a one-page "final amount" sheet is added at the end.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

// Sheets made by src/signup-form.js are titled "<company> Authorization & Direction to Pay - Job …"
const OUR_TITLE = /Authorization & Direction to Pay - Job /i;
const INK = rgb(0.1, 0.11, 0.13), GRAY = rgb(0.42, 0.45, 0.5), RULE = rgb(0.6, 0.62, 0.66);
const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Amount approved as a number ("$5,790.18", "5790.18" → 5790.18); null when blank or not a number
function amountOf(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

// Layout of src/signup-form.js (letter page, 32 pt margins): the right column starts here, and its ESTIMATE box ends
// with a note line at about y = 500; the form leaves a blank line under it, and the full-width AUTHORIZATION box starts
// at about y = 468. The final amount goes in that blank line.
const W = 612, H = 792, M = 32, GAP = 16, COL = (W - 2 * M - GAP) / 2, RX = M + COL + GAP;

// A scanned form uploaded as a photo (JPEG / PNG) becomes a one-page PDF first
async function imageToPdf(buf, mime) {
  const doc = await PDFDocument.create();
  const img = /png/i.test(mime) ? await doc.embedPng(buf) : await doc.embedJpg(buf);
  const s = Math.min((W - 2 * M) / img.width, (H - 2 * M) / img.height);
  const page = doc.addPage([W, H]);
  page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
  return Buffer.from(await doc.save());
}

async function buildFinalAuthorization(original, { amount, deliveredText, jobNo, customer, property, claim, insurance }) {
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const first = doc.getPage(0), { width, height } = first.getSize();
  const ours = OUR_TITLE.test(doc.getTitle() || '') && Math.round(width) === W && Math.round(height) === H;

  if (ours) {
    const y = 479;
    first.drawRectangle({ x: RX - 2, y: y - 6, width: COL + 2, height: 22, color: rgb(1, 1, 1) });
    first.drawText('FINAL AMOUNT:', { x: RX + 2, y, size: 11, font: bold, color: INK });
    first.drawText(money(amount), { x: RX + 92, y: y - 0.5, size: 12, font: bold, color: INK });
    first.drawLine({ start: { x: RX + 88, y: y - 3 }, end: { x: RX + COL, y: y - 3 }, thickness: 0.8, color: INK });
    const note = clean(`Amount approved${deliveredText ? ` - work completed ${deliveredText}` : ''}`);
    first.drawText(note, { x: RX + COL - font.widthOfTextAtSize(note, 6.6), y: y + 10, size: 6.6, font, color: GRAY });
  } else {
    // Unknown layout: add a page rather than write over something
    const page = doc.addPage([W, H]);
    let y = H - 72;
    const t = (s, x, yy, size, f = font, color = INK) => page.drawText(clean(s), { x, y: yy, size, font: f, color });
    t(require('./brand').profile().name.toUpperCase(), M + 40, y, 18, bold); y -= 22;
    t('Repair Authorization & Direction to Pay - Final Amount', M + 40, y, 12, font, GRAY); y -= 40;
    for (const [label, value] of [['Job #', jobNo], ['Customer', customer], ['Property', property], ['Insurance', insurance], ['Claim #', claim], ['Completed', deliveredText]]) {
      if (!value) continue;
      t(label + ':', M + 40, y, 10, font, GRAY); t(value, M + 150, y, 11, bold);
      page.drawLine({ start: { x: M + 148, y: y - 3 }, end: { x: W - M - 40, y: y - 3 }, thickness: 0.5, color: RULE });
      y -= 22;
    }
    y -= 16;
    t('FINAL AMOUNT:', M + 40, y, 16, bold);
    t(money(amount), M + 180, y, 18, bold);
    page.drawLine({ start: { x: M + 176, y: y - 5 }, end: { x: W - M - 40, y: y - 5 }, thickness: 1, color: INK });
    y -= 30;
    t('The amount approved for the work on this property. It completes the repair authorization & direction to pay on the previous page(s).', M + 40, y, 8.5, font, GRAY);
  }
  doc.setTitle(`${require('./brand').profile().name} Authorization & Direction to Pay - FINAL - Job ${jobNo}`);
  doc.setModificationDate(new Date());
  return Buffer.from(await doc.save());
}

module.exports = { buildFinalAuthorization, imageToPdf, amountOf, money };
