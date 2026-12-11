// Owner of record for the house at a map point, from free public property (appraisal / assessor) records.
//   Texas   — TxGIO StratMap statewide land parcels (built from every county appraisal district: Dallas, Tarrant, Collin, Denton, …)
//   Arizona — Maricopa County Assessor parcels (Phoenix, Tempe, Mesa, Chandler, Gilbert, Scottsdale, Glendale, Peoria, …)
//   Oklahoma — Oklahoma County Assessor public tax parcels (Oklahoma City, Edmond, Midwest City, Del City, Bethany, Choctaw, …)
// Anywhere else returns { covered: false }. Answers are cached, since reps click the same houses over and over.
// The first source whose box covers the point is used, so the small county boxes come before Texas's rough state box
// (which also takes in Oklahoma City).

const SOURCES = [
  {
    key: 'okco', label: 'Oklahoma County Assessor',
    // Oklahoma County, OK (a little extra on each side; outside the county the service just finds nothing)
    covers: (lat, lng) => lat > 35.28 && lat < 35.74 && lng > -97.69 && lng < -97.13,
    async lookup(lat, lng) {
      const base = 'https://services8.arcgis.com/euhkr1dAJeQBIjV0/arcgis/rest/services/TaxParcelsPublics_view/FeatureServer/0/query?';
      const q = extra => base + new URLSearchParams({
        f: 'json', geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
        outFields: 'name1,name2,location,mailingaddress1,city,state,zipcode,accountno', returnGeometry: 'false', resultRecordCount: '1', ...extra,
      });
      let j = await getJson(q());
      if (!j.features?.length) j = await getJson(q({ distance: '8', units: 'esriSRUnit_Meter' })); // a click just off the lot line / on the driveway
      const a = j.features?.[0]?.attributes; if (!a) return null;
      const clean = v => (v == null ? null : String(v).replace(/\s+/g, ' ').trim() || null);
      // Two owners come as name1 "SMITH JOHN" + name2 "SMITH MARY": joined as "SMITH JOHN & MARY", the form the letter
      // name reader expects. A second owner with another last name is left off (the letter goes to the first owner).
      let owner = clean(a.name1);
      const n2 = clean(a.name2);
      if (owner && n2 && n2.split(' ')[0] === owner.split(' ')[0] && n2.includes(' ')) owner += ' & ' + n2.split(' ').slice(1).join(' ');
      const mail = [clean(a.mailingaddress1), [clean(a.city), clean(a.state), clean(a.zipcode)].filter(Boolean).join(' ')].filter(Boolean).join(' ');
      const address = /^0 UNKNOWN\b/i.test(clean(a.location) || '') ? null : clean(a.location); // vacant lots: "0 UNKNOWN EDMOND"
      return { owner, care_of: null, address, mail: mail || null, county: 'OKLAHOMA', parcel: clean(a.accountno) };
    },
  },
  {
    key: 'tx', label: 'Texas appraisal district (TxGIO)',
    // rough Texas box
    covers: (lat, lng) => lat > 25.8 && lat < 36.6 && lng > -106.7 && lng < -93.5,
    async lookup(lat, lng) {
      // This service does not allow /query, only /identify.
      const d = 0.0008; // map extent around the point; with tolerance 4px on a 400px image ≈ 1.5 m
      const q = new URLSearchParams({
        f: 'json', geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', sr: '4326', layers: 'all:0', tolerance: '4',
        mapExtent: [lng - d, lat - d, lng + d, lat + d].join(','), imageDisplay: '400,400,96', returnGeometry: 'false',
      });
      const j = await getJson('https://feature.geographic.texas.gov/arcgis/rest/services/Parcels/stratmap_land_parcels_48_most_recent/MapServer/identify?' + q);
      const a = j.results?.[0]?.attributes; if (!a) return null;
      const pick = (...ks) => { for (const k of ks) { const v = a[k] ?? a[k.toUpperCase()]; if (v && String(v).trim() && v !== 'Null') return String(v).trim(); } return null; };
      return {
        owner: pick('owner_name'), care_of: pick('name_care'),
        address: (pick('situs_addr') || '').split(',')[0].trim() || null,
        mail: pick('mail_addr'), county: pick('county'), parcel: pick('prop_id', 'geo_id'),
      };
    },
  },
  {
    key: 'maricopa', label: 'Maricopa County Assessor',
    covers: (lat, lng) => lat > 32.5 && lat < 34.1 && lng > -113.4 && lng < -111.0,
    async lookup(lat, lng) {
      const base = 'https://gis.mcassessor.maricopa.gov/arcgis/rest/services/Parcels/MapServer/0/query?';
      const q = extra => base + new URLSearchParams({
        f: 'json', geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
        outFields: 'OWNER_NAME,INCAREOF,PHYSICAL_ADDRESS,MAIL_ADDRESS,APN_DASH,APN', returnGeometry: 'false', resultRecordCount: '1', ...extra,
      });
      let j = await getJson(q());
      if (!j.features?.length) j = await getJson(q({ distance: '8', units: 'esriSRUnit_Meter' })); // a click just off the lot line / on the driveway
      const a = j.features?.[0]?.attributes; if (!a) return null;
      const clean = v => (v == null ? null : String(v).replace(/\s+/g, ' ').trim() || null);
      return {
        owner: clean(a.OWNER_NAME), care_of: clean(a.INCAREOF), address: clean(a.PHYSICAL_ADDRESS),
        mail: clean(a.MAIL_ADDRESS), county: 'MARICOPA', parcel: clean(a.APN_DASH || a.APN),
      };
    },
  },
];

async function getJson(url) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': process.env.GEOCODER_USER_AGENT || 'DentCenter-Canvassing/1.0' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'lookup failed');
    return j;
  } finally { clearTimeout(t); }
}

const cache = new Map();
const DAY = 86400000;

async function lookupOwner(lat, lng) {
  const src = SOURCES.find(s => s.covers(lat, lng));
  if (!src) return { covered: false };
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`; // ≈1 m
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 7 * DAY) return hit.value;
  let value;
  try {
    const r = await src.lookup(lat, lng);
    value = r && r.owner ? { covered: true, found: true, source: src.label, ...r } : { covered: true, found: false, source: src.label };
  } catch (e) {
    return { covered: true, found: false, error: 'Property records did not answer — try again in a moment', source: src.label }; // not cached
  }
  if (cache.size > 20000) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

module.exports = { lookupOwner };
