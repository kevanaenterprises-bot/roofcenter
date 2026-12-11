// Two websites from one set of pages: the domain picks the city (src/website.js)
const test = require('node:test');
const assert = require('node:assert');
const { CITIES, cityText, cityFor } = require('../src/website');
const req = (host, cookie) => ({ headers: { host, cookie } });
const u = s => new URL('http://x' + s);

test('the domain picks the city; a preview address takes ?city= and remembers it', () => {
  assert.strictEqual(cityFor(req('dentcenterokc.com'), u('/')).city.key, 'okc');
  assert.strictEqual(cityFor(req('www.dentcenterokc.com:443'), u('/')).city.key, 'okc');
  assert.strictEqual(cityFor(req('dentcenterphoenix.com'), u('/?city=okc')).city.key, 'phx');   // a real domain can't be switched
  const p = cityFor(req('dentcenter-production.up.railway.app'), u('/site/?city=okc'));
  assert.strictEqual(p.city.key, 'okc'); assert.match(p.cookie, /^dc_city=okc;/);
  assert.strictEqual(cityFor(req('dentcenter-production.up.railway.app', 'a=1; dc_city=okc'), u('/site/insurance')).city.key, 'okc');
  assert.strictEqual(cityFor(req('localhost'), u('/site/')).city.key, 'phx');
});

test('pages fill in the city: tokens, city blocks and "opening soon" until OKC has an address', () => {
  const page = 'Call {{phone}} <a href="tel:{{tel}}">x</a> <!--if phx-->Dunlap<!--endif--><!--if okc-->OKC shop<!--endif--><!--if !open--> soon<!--endif--> {{address}} {{nope}}';
  assert.strictEqual(cityText(page, CITIES.okc), 'Call 800-87-DENTS <a href="tel:+18008733687">x</a> OKC shop soon Oklahoma City, OK · shop opening soon {{nope}}');
  assert.strictEqual(cityText(page, CITIES.phx), 'Call (602) 905-1566 <a href="tel:+16029051566">x</a> Dunlap 2510 W Dunlap Ave, Suite 100, Phoenix, AZ 85021 {{nope}}');
  assert.strictEqual(CITIES.okc.tel, '+18008733687');   // 800-87-DENTS: D3 E3 N6 T8 S7
});
