// The current company's profile: name, logo, address, phone, license, tax ID, where insurance checks go, and the
// wording on the homeowner's sign-up form. Set by the company's admin under Settings → Company profile, used on the
// console, sign-up forms, PDFs, letters and emails. Anything left blank falls back to something sensible.
const fs = require('node:fs');
const path = require('node:path');
const { getSettings, saveSettings } = require('./db');
const tenancy = require('./tenancy');
const storage = require('./storage');

const DEFAULT_LOGO = (() => { try { return fs.readFileSync(path.join(__dirname, 'logo-pdf.png')); } catch { return null; } })();
const lines = v => String(v || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);

function profile() {
  const s = getSettings();
  const co = tenancy.companyRow(tenancy.companyId());
  const name = (s.company_name || '').trim() || co?.name || 'Your Roofing Company';
  const legal = (s.company_legal_name || '').trim() || name;
  const address = lines(s.company_address);
  const mailTo = lines(s.payment_mail_to).length ? lines(s.payment_mail_to) : [legal.toUpperCase(), ...address.map(a => a.toUpperCase())];
  return {
    name, legal, address, mailTo,
    tagline: (s.company_tagline || '').trim() || 'Roofing · Storm Restoration',
    phone: (s.company_phone || '').trim(), email: (s.company_email || '').trim(), website: (s.company_website || '').trim(),
    license: (s.company_license || '').trim(), taxId: (s.company_tax_id || '').trim(),
    authText: (s.authorization_text || '').trim() || defaultAuthText(name),
    dtpText: (s.dtp_text || '').trim() || defaultDtpText(legal),
    payable: `The check will be made payable to ${legal} and mailed to the address below:`,
    hasLogo: !!s.company_logo_key,
  };
}
const defaultAuthText = name => `I authorize ${name} to inspect my roof and property for storm damage, to meet my insurance adjuster, and to discuss the damage and the scope of work with my insurance company on my behalf. If my insurance company approves the claim, I agree that ${name} will do the approved work for the amount my insurance company approves, plus any upgrades or extra work I agree to in writing. I am responsible for paying my deductible; ${name} will not pay, waive or rebate it. If my insurance company denies the claim, this agreement ends and I owe ${name} nothing. I may cancel this agreement within three business days of signing it by giving ${name} written notice.`;
const defaultDtpText = legal => `I authorize and direct my insurance company to make payment for the approved repairs to my property payable to ${legal} (or jointly to me and ${legal}) and to mail it to the address below.`;

// The logo as image bytes: { data, type } — the company's upload, or the standard Roof Center logo
async function logo() {
  const key = getSettings().company_logo_key;
  if (key) {
    try { const data = await storage.get(key); return { data, type: /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/png' }; } catch {}
  }
  return DEFAULT_LOGO ? { data: DEFAULT_LOGO, type: 'image/png' } : null;
}
// Put the logo into a pdf-lib document (null if there's none)
async function embedLogo(doc) {
  const l = await logo();
  if (!l) return null;
  try { return l.type === 'image/jpeg' ? await doc.embedJpg(l.data) : await doc.embedPng(l.data); } catch { return null; }
}

function register({ route, send, readRaw, HttpError, ADMIN, EVERYONE }) {
  route('GET', '/api/brand', EVERYONE, (req, res) => send(res, 200, profile()));
  route('GET', '/api/brand/logo', EVERYONE, async (req, res) => {
    const l = await logo();
    if (!l) throw new HttpError(404, 'No logo');
    send(res, 200, l.data, { 'Content-Type': l.type, 'Cache-Control': 'private, max-age=300' });
  });
  // Upload a logo: the raw PNG or JPEG file as the body
  route('POST', '/api/brand/logo', ADMIN, async (req, res) => {
    const buf = await readRaw(req, 5e6);
    const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!png && !jpg) throw new HttpError(400, 'The logo has to be a PNG or JPG picture');
    const key = `branding/logo-${Date.now()}.${png ? 'png' : 'jpg'}`;
    await storage.put(key, buf, png ? 'image/png' : 'image/jpeg');
    const old = getSettings().company_logo_key;
    saveSettings({ company_logo_key: key });
    if (old) storage.remove(old).catch(() => {});
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/brand/logo', ADMIN, async (req, res) => {
    const old = getSettings().company_logo_key;
    saveSettings({ company_logo_key: '' });
    if (old) storage.remove(old).catch(() => {});
    send(res, 200, { ok: true });
  });
}

module.exports = { profile, logo, embedLogo, register, defaultAuthText, defaultDtpText };
