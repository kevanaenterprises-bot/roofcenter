// Builds PDFs laid out like real Xactimate and Symbility estimate printouts (and an EagleView measurement report),
// so the readers can be tested without shipping anyone's real claim.
const { PDFDocument, StandardFonts } = require('pdf-lib');

// rows: [[x, text], [x, text], …] per line; '' = blank line; { page: true } = new page
async function makePdf(rows, { size = 8 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let page = doc.addPage([612, 792]), y = 760;
  for (const r of rows) {
    if (r && r.page) { page = doc.addPage([612, 792]); y = 760; continue; }
    if (r && r.length) for (const [x, s] of r) page.drawText(String(s), { x, y, size, font });
    y -= size + 4;
    if (y < 40) { page = doc.addPage([612, 792]); y = 760; }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

// Columns of an Xactimate line item table
const X = { desc: 40, qty: 250, price: 300, tax: 345, op: 385, rcv: 430, dep: 485, acv: 540 };
const xLine = (n, d, q, p, t, o, r, dp, a) => [[X.desc, `${n}. ${d}`], [X.qty, q], [X.price, p], [X.tax, t], [X.op, o], [X.rcv, r], [X.dep, dp], [X.acv, a]];

function xactimateRows({ supplement = false } = {}) {
  return [
    [[40, 'State Farm Insurance']],
    [[40, 'Fire Claims'], [400, 'P.O. Box 106110']],
    '',
    [[40, 'Insured:'], [110, 'JOHN A SMITH'], [330, 'Home:'], [380, '(602) 555-1212']],
    [[40, 'Property:'], [110, '4521 E Cactus Rd'], [330, 'E-mail:'], [380, 'jsmith@example.com']],
    [[110, 'Phoenix, AZ 85032']],
    '',
    [[40, 'Claim Rep:'], [110, 'Dana Whitaker'], [330, 'Business:'], [380, '(480) 555-7788']],
    [[330, 'E-mail:'], [380, 'dana.whitaker@statefarm.com']],
    [[40, 'Estimator:'], [110, 'Dana Whitaker']],
    '',
    [[40, 'Claim Number:'], [130, '03-4K88-219'], [300, 'Policy Number:'], [380, '03-BX-7731-2']],
    [[40, 'Type of Loss:'], [130, 'Hail'], [300, 'Date of Loss:'], [380, '5/14/2026 12:00 AM']],
    [[40, 'Deductible:'], [130, '$2,500.00'], [300, 'Price List:'], [380, 'AZPH8X_MAY26']],
    [[40, 'Estimate:'], [130, supplement ? 'SMITH_JOHN_SUPP1' : 'SMITH_JOHN']],
    { page: true },
    [[40, 'SMITH_JOHN']],
    [[40, 'Roof']],
    [[40, '2,533.12 Surface Area'], [220, '25.33 Number of Squares'], [400, '188.29 Total Perimeter Length']],
    [[40, 'Pitch: 6/12']],
    [[X.desc, 'DESCRIPTION'], [X.qty, 'QUANTITY'], [X.price, 'UNIT PRICE'], [X.tax, 'TAX'], [X.op, 'O&P'], [X.rcv, 'RCV'], [X.dep, 'DEPREC.'], [X.acv, 'ACV']],
    xLine(1, 'Remove Laminated - comp. shingle rfg. - w/out felt', '25.33 SQ', '62.33', '0.00', '315.76', '1,894.58', '(0.00)', '1,894.58'),
    xLine(2, 'Laminated - comp. shingle rfg. - w/out felt', '27.67 SQ', '268.47', '310.25', '1,547.70', '9,286.53', '(2,786.00)', '6,500.53'),
    xLine(3, 'Roofing felt - synthetic underlayment', '25.33 SQ', '41.62', '30.12', '216.88', '1,301.24', '(390.37)', '910.87'),
    xLine(4, 'Drip edge', '188.29 LF', '3.12', '22.10', '121.92', '731.48', '(219.44)', '512.04'),
    xLine(5, 'Hip / Ridge cap - Standard profile - composition shingles', '96.50 LF', '8.21', '18.33', '162.12', '972.67', '<291.80>', '680.87'),
    xLine(6, 'Flashing - pipe jack', '3.00 EA', '52.40', '4.60', '32.36', '194.16', '(58.25)', '135.91'),
    '',
    [[40, 'Totals: Roof'], [X.tax, '385.40'], [X.op, '2,396.74'], [X.rcv, '14,380.66'], [X.dep, '3,745.86'], [X.acv, '10,634.80']],
    '',
    [[40, 'Line Item Total'], [400, '11,598.52']],
    [[40, 'Material Sales Tax'], [400, '385.40']],
    [[40, 'Overhead'], [400, '1,198.37']],
    [[40, 'Profit'], [400, '1,198.37']],
    { page: true },
    [[40, 'Summary for Dwelling']],
    [[40, 'Line Item Total'], [400, '11,598.52']],
    [[40, 'Material Sales Tax'], [400, '385.40']],
    [[40, 'Overhead'], [400, '1,198.37']],
    [[40, 'Profit'], [400, '1,198.37']],
    [[40, 'Replacement Cost Value'], [400, '$14,380.66']],
    [[40, 'Less Recoverable Depreciation'], [400, '(3,454.06)']],
    [[40, 'Less Non-recoverable Depreciation'], [400, '<291.80>']],
    [[40, 'Actual Cash Value'], [400, '$10,634.80']],
    [[40, 'Less Deductible'], [400, '(2,500.00)']],
    [[40, 'Net Claim'], [400, '$8,134.80']],
    '',
    [[40, 'Total Recoverable Depreciation'], [400, '3,454.06']],
    [[40, 'Net Claim if Depreciation is Recovered'], [400, '$11,588.86']],
    '',
    [[40, 'SMITH_JOHN'], [400, '5/20/2026'], [500, 'Page: 3']],
  ];
}

function symbilityRows() {
  return [
    [[40, 'Travelers'], [400, 'Symbility Mobile Claims']],
    [[40, 'Estimate Summary']],
    '',
    [[40, 'Insured:'], [130, 'Garcia, Maria']],
    [[40, 'Loss Location:'], [130, '1180 W Elm St Mesa, AZ 85201']],
    [[40, 'Phone:'], [130, '480-555-0199']],
    [[40, 'Claim #:'], [130, 'H7Q2201']],
    [[40, 'Policy #:'], [130, '987-554-1']],
    [[40, 'Date of Loss:'], [130, '10/02/2026']],
    [[40, 'Adjuster:'], [130, 'Kevin Ortiz 602-555-4410 kortiz@travelers.com']],
    '',
    [[40, 'Description'], [260, 'Qty'], [320, 'Unit Price'], [390, 'RCV'], [450, 'Dep'], [520, 'ACV']],
    [[40, '1 Tear off composition shingles'], [260, '18.40 SQ'], [320, '58.00'], [390, '1,067.20'], [450, '(0.00)'], [520, '1,067.20']],
    [[40, '2 Composition shingles - architectural'], [260, '20.20 SQ'], [320, '275.00'], [390, '5,555.00'], [450, '(1,666.50)'], [520, '3,888.50']],
    [[40, '3 Ridge vent'], [260, '42.00 LF'], [320, '9.50'], [390, '399.00'], [450, '(119.70)'], [520, '279.30']],
    '',
    [[40, 'Claim Summary']],
    [[40, 'Replacement Cost Value'], [400, '7,021.20']],
    [[40, 'Overhead & Profit'], [400, '0.00']],
    [[40, 'Less Depreciation'], [400, '(1,786.20)']],
    [[40, 'Actual Cash Value'], [400, '5,235.00']],
    [[40, 'Less Deductible'], [400, '(1,000.00)']],
    [[40, 'Net Claim'], [400, '4,235.00']],
    [[40, 'Powered by CoreLogic']],
  ];
}

function eagleviewRows() {
  return [
    [[40, 'EagleView Premium Report']],
    [[40, '4521 E Cactus Rd, Phoenix, AZ 85032']],
    [[40, 'Report: 49120773']],
    '',
    [[40, 'Total Roof Area = 2,533 sq ft']],
    [[40, 'Total Roof Facets = 12']],
    [[40, 'Predominant Pitch = 6/12']],
    [[40, 'Number of Stories <= 1']],
    [[40, 'Total Ridges/Hips = 96 ft']],
    [[40, 'Total Valleys = 38 ft']],
    [[40, 'Total Rakes = 84 ft']],
    [[40, 'Total Eaves = 104 ft']],
    [[40, 'Total Step Flashing = 22 ft']],
    [[40, 'Total Flashing = 14 ft']],
    [[40, 'Total Penetrations = 4']],
    '',
    [[40, 'Waste %'], [120, '0%'], [170, '10%'], [220, '12%'], [270, '15%']],
    [[40, 'Squares'], [120, '25.33'], [170, '27.86'], [220, '28.37'], [270, '29.13']],
    [[40, 'Suggested waste: 12%']],
  ];
}

module.exports = { makePdf, xactimateRows, symbilityRows, eagleviewRows };
