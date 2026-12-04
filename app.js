// TapTruth: Chicago lead service line lookup.
// Data: City of Chicago 2025 service line inventory, parsed and geocoded by Inside Climate News / Grist / WBEZ,
// packed into 0.01° grid cells by build_data.py (see README).
const DATA = 'data/chicago/';

const MAT = {
  lead: {
    color: '#e0484f', icon: '⚠️', risk: [92, 'High'], label: 'Lead',
    title: 'Lead service line on record',
    text: 'The city lists this service line as lead. Use a filter certified to NSF/ANSI 53 for drinking and cooking, and test your water.'
  },
  galvanized: {
    color: '#ec8f1f', icon: '🟠', risk: [72, 'Elevated'], label: 'Galvanized',
    title: 'Galvanized line, needs replacement',
    text: 'Galvanized pipe that was downstream of lead can hold lead. The city says this line needs replacing. Treat it as risky and test your water.'
  },
  unknown: {
    color: '#9a6fe0', icon: '❓', risk: [80, 'Likely high'], label: 'Suspected lead',
    title: 'Material unknown: suspected lead',
    text: 'The city has not confirmed what this line is made of and counts it as suspected lead until proven otherwise. Use a filter and request a free test kit (call 311).'
  },
  notlead: {
    color: '#22a565', icon: '✅', risk: [12, 'Low'], label: 'Not lead',
    title: 'No lead on record',
    text: 'The city lists no lead, galvanized or unknown parts on this line. Old fixtures and solder inside a home can still add lead, so testing is still smart.'
  }
};
const CLS = { L: 'lead', GRR: 'galvanized', U: 'unknown', NL: 'notlead' };
const ORDER = ['lead', 'galvanized', 'unknown', 'notlead'];
const PART = {
  L: ['Lead', 'lead'], U: ['Unknown (suspected lead)', 'unknown'], UNL: ['Unknown, not lead', 'notlead'],
  C: ['Copper', 'notlead'], GRR: ['Galvanized (replace)', 'galvanized'], G: ['Galvanized', 'galvanized'],
  O: ['Iron / transite', 'notlead'], NL: ['Not lead', 'notlead']
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n).toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const fmtM = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
const toRad = d => d * Math.PI / 180;
function distM(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// ---------- Map ----------
const map = L.map('map', { preferCanvas: true }).setView([41.84, -87.68], 11);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(map);
const DOT_ZOOM = 16;

// ---------- Data loading ----------
let CELLS = new Set(), STREETS = {}, TRACTS = [], tractLayer = null;
const cellCache = new Map();

function toRec(row, streets) {
  const [lat, lng, s, n1, n2, zip, cls, g, p, c] = row;
  const street = typeof s === 'number' ? streets[s] : null;
  const address = street ? `${n1}${n2 != null ? '-' + n2 : ''} ${street}` : s;
  return { lat, lng, street, n1, n2: n2 ?? n1, zip, cls: CLS[cls] || 'unknown', g, p, c, address };
}
function fetchJson(url) {
  return fetch(url).then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });
}
function loadCell(key) {
  if (!CELLS.has(key)) return Promise.resolve([]);
  if (!cellCache.has(key)) {
    cellCache.set(key, fetchJson(`${DATA}grid/${key}.json`)
      .then(d => d.r.map(row => toRec(row, d.s)))
      .catch(() => { cellCache.delete(key); return []; }));
  }
  return cellCache.get(key);
}
const cellOf = (lat, lng) => [Math.floor(lat * 100), Math.floor(lng * 100)];
async function loadAround(lat, lng) {
  const [y, x] = cellOf(lat, lng), keys = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) keys.push(`${y + dy}_${x + dx}`);
  return (await Promise.all(keys.map(loadCell))).flat();
}

const ready = Promise.all([
  fetchJson(DATA + 'summary.json'),
  fetchJson(DATA + 'cells.json'),
  fetchJson(DATA + 'streets.json'),
  fetchJson(DATA + 'tracts.geojson')
]).then(([summary, cells, streets, tracts]) => {
  CELLS = new Set(cells);
  STREETS = streets;
  const c = summary.counts;
  const counts = { total: summary.total, lead: c.L, galvanized: c.GRR, unknown: c.U, notlead: c.NL };
  document.querySelectorAll('[data-count]').forEach(el => countUp(el, counts[el.dataset.count]));
  setupTracts(tracts);
}).catch(err => {
  console.error('Failed to load inventory data', err);
  document.getElementById('lookup-result').innerHTML =
    `<div class="result neutral"><div class="result-icon">⚠️</div><div class="result-body"><h2>Couldn't load the inventory</h2><p>Check that the <code>data/chicago</code> folder exists and the site is served over HTTP.</p></div></div>`;
});

function countUp(el, target) {
  const start = performance.now(), dur = 1300;
  const tick = now => {
    const t = Math.min(1, (now - start) / dur);
    el.textContent = fmt(Math.round(target * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- Census tracts (choropleth + context) ----------
const RAMP = ['#fde3c8', '#f9c093', '#f2905f', '#e05a43', '#b8283a'];
const rampColor = share => RAMP[share < 0.1 ? 0 : share < 0.2 ? 1 : share < 0.35 ? 2 : share < 0.5 ? 3 : 4];

function bbox(geom) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = c => typeof c[0] === 'number'
    ? (x0 = Math.min(x0, c[0]), y0 = Math.min(y0, c[1]), x1 = Math.max(x1, c[0]), y1 = Math.max(y1, c[1]))
    : c.forEach(walk);
  walk(geom.coordinates);
  return [x0, y0, x1, y1];
}
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPoly = (x, y, rings) => inRing(x, y, rings[0]) && !rings.slice(1).some(h => inRing(x, y, h));
function tractAt(lat, lng) {
  for (const t of TRACTS) {
    const [x0, y0, x1, y1] = t.bb;
    if (lng < x0 || lng > x1 || lat < y0 || lat > y1) continue;
    const g = t.f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    if (polys.some(p => inPoly(lng, lat, p))) return t.f.properties;
  }
  return null;
}
function tractStyle(f) {
  const p = f.properties, zoomedIn = map.getZoom() >= DOT_ZOOM;
  return {
    fillColor: rampColor(p.total ? p.L / p.total : 0),
    fillOpacity: zoomedIn ? 0.08 : (p.total < 25 ? 0.15 : 0.45),
    color: '#ffffff', opacity: zoomedIn ? 0.15 : 0.35, weight: 0.6
  };
}
function setupTracts(geo) {
  TRACTS = geo.features.map(f => ({ f, bb: bbox(f.geometry) }));
  tractLayer = L.geoJSON(geo, { style: tractStyle, interactive: false }).addTo(map);
}

function breakdown(counts, total) {
  const bar = total > 0 ? ORDER.filter(m => counts[m] > 0)
    .map(m => `<i style="width:${(counts[m] / total * 100).toFixed(2)}%;background:${MAT[m].color}" title="${MAT[m].label}"></i>`).join('') : '';
  const legend = ORDER.map(m => `<li><b style="background:${MAT[m].color}"></b>${MAT[m].label} <em>${pct(counts[m], total)}%</em></li>`).join('');
  return `<div class="bd-bar">${bar}</div><ul class="bd-legend">${legend}</ul>`;
}
function tractBlock(t) {
  if (!t || !t.total) return '';
  const counts = { lead: t.L, galvanized: t.GRR, unknown: t.U, notlead: t.NL };
  return `<div class="tract"><span>Your census tract · ${fmt(t.total)} service lines</span>${breakdown(counts, t.total)}</div>`;
}

// ---------- Service line dots (zoomed in) ----------
const dotLayer = L.layerGroup().addTo(map);
let dotToken = 0;
async function refreshDots() {
  const z = map.getZoom(), token = ++dotToken;
  document.getElementById('legend-tracts').hidden = z >= DOT_ZOOM;
  if (tractLayer) tractLayer.setStyle(tractStyle);
  if (z < DOT_ZOOM) { dotLayer.clearLayers(); return; }
  const b = map.getBounds(), [y0, x0] = cellOf(b.getSouth(), b.getWest()), [y1, x1] = cellOf(b.getNorth(), b.getEast());
  const keys = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) keys.push(`${y}_${x}`);
  const recs = (await Promise.all(keys.slice(0, 40).map(loadCell))).flat();
  if (token !== dotToken) return;
  dotLayer.clearLayers();
  const r = z >= 18 ? 7 : z >= 17 ? 5.5 : 4;
  recs.forEach(rec => {
    if (!b.contains([rec.lat, rec.lng])) return;
    L.circleMarker([rec.lat, rec.lng], {
      radius: r, color: '#fff', weight: 1, fillColor: MAT[rec.cls].color, fillOpacity: 0.95, bubblingMouseEvents: false
    }).on('click', () => { placePin(rec.lat, rec.lng); showRecord(rec, {}); }).addTo(dotLayer);
  });
}
map.on('zoomend moveend', refreshDots);

// ---------- Address matching ----------
const DIRS = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
const TYPES = {
  STREET: 'ST', AVENUE: 'AVE', BOULEVARD: 'BLVD', ROAD: 'RD', DRIVE: 'DR', PLACE: 'PL', COURT: 'CT', PARKWAY: 'PKWY',
  TERRACE: 'TER', LANE: 'LN', HIGHWAY: 'HWY', SQUARE: 'SQ', CIRCLE: 'CIR', EXPRESSWAY: 'EXPY'
};
const TYPE_ABBR = new Set(Object.values(TYPES));
function normStreet(s) {
  const t = s.toUpperCase().replace(/[.,#']/g, ' ').split(/\s+/).filter(Boolean);
  return t.map((w, i) => (i === 0 && DIRS[w]) ? DIRS[w] : (i === t.length - 1 && TYPES[w]) ? TYPES[w] : w).join(' ');
}
const squash = s => s.replace(/\s+/g, '');
function namePart(key) {
  const t = key.split(' ');
  if (t.length > 1 && /^[NSEW]$/.test(t[0])) t.shift();
  if (t.length > 1 && TYPE_ABBR.has(t[t.length - 1])) t.pop();
  return squash(t.join(' '));
}
// The inventory spells some streets several ways (e.g. "S LASALLE ST" and "S LA SALLE ST"), so search them all.
function matchStreets(street) {
  const keys = Object.keys(STREETS);
  const sq = squash(street);
  let hits = keys.filter(k => squash(k) === sq);
  if (!hits.length) { const np = namePart(street); hits = keys.filter(k => namePart(k) === np); }
  return hits;
}
const MAX_GAP = 100;
function parseAddress(q) {
  const m = q.trim().match(/^(\d+)(?:-\d+)?\s+(.+)$/);
  if (!m) return null;
  const street = normStreet(m[2].replace(/,.*$/, ''));
  return street ? { n: +m[1], street } : null;
}
// Returns {rec, gap, rank}: gap 0 = exact; otherwise house-number distance on the same street.
// rank prefers matches within MAX_GAP first, then same side of the street (same odd/even parity) before opposite side.
async function findAddress(n, street) {
  if (!Number.isFinite(n) || !street) return null;
  let best = null;
  for (const key of matchStreets(street)) {
    const segs = STREETS[key];
    const gapOf = ([lo, hi]) => n < lo ? lo - n : n > hi ? n - hi : 0;
    let cand = segs.filter(s => gapOf(s) === 0);
    if (!cand.length) cand = [...segs].sort((a, b) => gapOf(a) - gapOf(b)).slice(0, 2);
    const rows = (await Promise.all(cand.map(s => loadCell(s[2])))).flat().filter(r => r.street === key);
    for (const r of rows) {
      const gap = n >= r.n1 && n <= r.n2 ? 0 : Math.min(Math.abs(n - r.n1), Math.abs(n - r.n2));
      const rank = gap > MAX_GAP ? gap + 10000 : gap + (gap && r.n1 % 2 !== n % 2 ? 1000 : 0);
      if (!best || rank < best.rank) best = { rec: r, gap, rank };
    }
  }
  return best;
}

// ---------- Result cards ----------
function render(out, type, html, risk) {
  out.innerHTML = `<div class="result ${type}">${html}${risk ? `
    <div class="meter">
      <div class="meter-label"><span>Lead risk</span><span>${risk[1]}</span></div>
      <div class="meter-track"><div class="meter-knob"></div></div>
    </div>` : ''}</div></div>`;
  const knob = out.querySelector('.meter-knob');
  if (knob) requestAnimationFrame(() => requestAnimationFrame(() => { knob.style.left = risk[0] + '%'; }));
  out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
const head = (icon, title) => `<div class="result-icon">${icon}</div><div class="result-body"><h2>${esc(title)}</h2>`;
const part = (label, code) => {
  const [name, m] = PART[code] || [code || 'Not listed', 'unknown'];
  return `<div class="part"><small>${label}</small><b><i style="background:${MAT[m].color}"></i>${esc(name)}</b></div>`;
};
const setPopup = (title, m, tag) => dropMarker && dropMarker
  .bindPopup(`<div class="popup"><b>${esc(title)}</b><span style="background:${MAT[m] ? MAT[m].color : '#8a94a6'}">${esc(tag)}</span></div>`).openPopup();

function showRecord(rec, { note = '', distance = null } = {}) {
  const m = MAT[rec.cls], out = document.getElementById('lookup-result');
  const where = distance != null ? `<span class="chip">📏 ${fmtM(distance)} from your pin</span> ` : '';
  setPopup(rec.address, rec.cls, m.label);
  render(out, rec.cls, `${head(m.icon, m.title)}
    ${note ? `<p class="note">${note}</p>` : ''}
    <p class="addr">${esc(rec.address)}${rec.zip ? `, Chicago IL ${esc(rec.zip)}` : ''}</p>
    <p>${m.text}</p>
    <div class="parts">${part('City side', rec.p)}${part('Gooseneck', rec.g)}${part('Your side', rec.c)}</div>
    ${where}<span class="chip">🗂️ City inventory, 2025</span>
    ${tractBlock(tractAt(rec.lat, rec.lng))}`, m.risk);
}

// ---------- Address search ----------
const input = document.getElementById('address'), list = document.getElementById('addr-list');
input.addEventListener('input', () => {
  const m = input.value.trim().match(/^(\d+)\s+(.{2,})$/);
  if (!m) { list.innerHTML = ''; return; }
  const q = squash(normStreet(m[2]));
  const hits = Object.keys(STREETS).filter(k => squash(k).includes(q)).slice(0, 8);
  list.innerHTML = hits.map(k => `<option value="${esc(m[1] + ' ' + k)}">`).join('');
});

document.getElementById('lookup-form').addEventListener('submit', async e => {
  e.preventDefault();
  await ready;
  const out = document.getElementById('lookup-result');
  const q = parseAddress(input.value);
  if (!q) {
    render(out, 'neutral', `${head('🔢', 'Add a street number')}<p>Type a full Chicago address, for example <b>1200 W Madison St</b>.</p>`);
    return;
  }
  const best = await findAddress(q.n, q.street);
  if (best && best.gap <= 100) {
    placePin(best.rec.lat, best.rec.lng);
    map.flyTo([best.rec.lat, best.rec.lng], 18, { duration: 1.2 });
    showRecord(best.rec, best.gap === 0 ? {} : {
      note: `No exact record for <b>${esc(q.n + ' ' + q.street)}</b>. This is the closest address ${best.rank < 1000 ? 'on the same side of the block' : 'across the street'}, which is a good guide since nearby homes were often built at the same time.`
    });
    return;
  }
  render(out, 'neutral', `${head('🔎', 'Not in the inventory')}<p>We couldn't find <b>${esc(q.n + ' ' + q.street)}</b> in Chicago's service line inventory. Check the spelling, try clicking your home on the map, or use the <a href="#" data-goto="scan">Pipe check</a>.</p>`);
});

// ---------- Drop a pin anywhere ----------
const dropIcon = L.divIcon({
  className: '', iconSize: [30, 42], iconAnchor: [15, 38], popupAnchor: [0, -34],
  html: '<div class="drop-pin"><span></span></div><div class="drop-shadow"></div>'
});
let dropMarker = null, geoCtrl = null;
function placePin(lat, lng) {
  document.getElementById('map-hint').classList.add('hide');
  if (!dropMarker) {
    dropMarker = L.marker([lat, lng], { icon: dropIcon, draggable: true, zIndexOffset: 1000 }).addTo(map);
    dropMarker.on('dragend', () => { const ll = dropMarker.getLatLng(); analyzeSpot(ll.lat, ll.lng); });
  } else {
    dropMarker.setLatLng([lat, lng]).setIcon(dropIcon); // re-creating the icon replays the drop animation
  }
}
map.on('click', e => { placePin(e.latlng.lat, e.latlng.lng); analyzeSpot(e.latlng.lat, e.latlng.lng); });

async function reverseGeocode(lat, lng) {
  if (geoCtrl) geoCtrl.abort();
  geoCtrl = new AbortController();
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`;
  const r = await fetch(url, { signal: geoCtrl.signal });
  return r.ok ? r.json() : null;
}

let spotToken = 0;
async function analyzeSpot(lat, lng) {
  const token = ++spotToken, out = document.getElementById('lookup-result');
  out.innerHTML = `<div class="result loading"><div class="result-icon"><span class="spinner"></span></div><div class="result-body"><h2>Checking this spot…</h2><p>Finding the address and nearby service lines.</p><div class="skeleton"></div></div></div>`;
  setPopup('Looking up…', null, '…');
  await ready;

  const [rows, place] = await Promise.all([
    loadAround(lat, lng),
    reverseGeocode(lat, lng).catch(err => err.name === 'AbortError' ? 'aborted' : null)
  ]);
  if (token !== spotToken || place === 'aborted') return; // a newer pin replaced this one

  const a = (place && place.address) || {};
  const line1 = [a.house_number, a.road].filter(Boolean).join(' ');
  if (line1) input.value = line1;
  const pin = { lat, lng };

  // 1. The address at this spot is in the inventory.
  if (a.house_number && a.road) {
    const houseNum = parseInt(a.house_number, 10);
    if (Number.isFinite(houseNum)) {
      const best = await findAddress(houseNum, normStreet(a.road));
      if (token !== spotToken) return;
      if (best && best.gap === 0 && distM(pin, best.rec) < 150) { showRecord(best.rec); return; }
    }
  }

  // 2. A service line on record right where the pin is.
  const near = rows.map(r => ({ r, d: distM(pin, r) })).sort((x, y) => x.d - y.d);
  if (near.length && near[0].d <= 30) {
    showRecord(near[0].r, { distance: near[0].d, note: line1 ? `${esc(line1)} isn't listed by that exact address. This is the service line on record closest to your pin.` : '' });
    return;
  }

  const tract = tractAt(lat, lng);
  const label = line1 || (place && place.display_name ? place.display_name.split(',').slice(0, 2).join(',') : `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
  const chip = `<span class="chip">📍 ${lat.toFixed(5)}, ${lng.toFixed(5)}</span>`;

  // 3. Estimate from the closest service lines within 400 m.
  const k = near.filter(x => x.d <= 400).slice(0, 25);
  if (k.length >= 5) {
    const counts = { lead: 0, galvanized: 0, unknown: 0, notlead: 0 };
    k.forEach(({ r }) => counts[r.cls]++);
    const top = ORDER.reduce((x, y) => counts[y] > counts[x] ? y : x);
    const score = Math.round(ORDER.reduce((s, m) => s + counts[m] / k.length * MAT[m].risk[0], 0));
    const nearby = k.slice(0, 3).map(({ r, d }) =>
      `<li><b style="background:${MAT[r.cls].color}"></b>${esc(r.address)} <em>${MAT[r.cls].label} · ${fmtM(d)}</em></li>`).join('');
    setPopup(label, top, `likely ${MAT[top].label.toLowerCase()}`);
    render(out, top, `${head(MAT[top].icon, `Estimate: likely ${MAT[top].label.toLowerCase()}`)}
      <p class="addr">${esc(label)}</p>
      <p>No service line is on record at this exact spot. Of the ${k.length} closest lines (within ${fmtM(k[k.length - 1].d)}), here's the mix. Confirm with the <a href="#" data-goto="scan">Pipe check</a>.</p>
      ${chip}
      <div class="breakdown">${breakdown(counts, k.length)}</div>
      <div class="nearby"><span>Closest service lines on record</span><ul>${nearby}</ul></div>
      ${tractBlock(tract)}`, [score, score >= 80 ? 'High' : score >= 60 ? 'Elevated' : score >= 35 ? 'Moderate' : 'Low']);
    return;
  }

  // 4. Inside Chicago but few lines nearby (parks, industrial land): tract-level picture.
  if (tract && tract.total) {
    const risky = (tract.L + tract.GRR + tract.U) / tract.total;
    setPopup(label, 'unknown', 'tract data');
    render(out, 'neutral', `${head('🏙️', 'No homes on record nearby')}
      <p class="addr">${esc(label)}</p>
      <p>There are few or no service lines within 400 m of this spot. Here's the picture for the surrounding census tract.</p>
      ${chip}${tractBlock(tract)}`, [Math.round(risky * 90), `${pct(tract.L + tract.GRR + tract.U, tract.total)}% need replacing`]);
    return;
  }

  // 5. Outside the inventory.
  setPopup(label, null, 'no data');
  render(out, 'neutral', `${head('🗺️', 'Outside Chicago’s inventory')}
    <p class="addr">${esc(label)}</p>
    <p>This spot isn't covered by the City of Chicago water service line inventory. Ask your local water utility for its lead service line inventory, or use the <a href="#" data-goto="scan">Pipe check</a>.</p>${chip}`);
}

// ---------- Pipe check ----------
let previewUrl = null;
document.getElementById('photo').addEventListener('change', e => {
  const f = e.target.files[0];
  if (f) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(f);
    document.getElementById('preview').src = previewUrl;
  }
});

// Same rule the EPA suggests (scratch + magnet test).
// Hook point: send the photo to an image model here for an AI guess.
document.getElementById('scan-form').addEventListener('submit', e => {
  e.preventDefault();
  const scratch = e.target.scratch.value, magnet = e.target.magnet.value;
  const out = document.getElementById('scan-result');
  if (!scratch || !magnet) {
    render(out, 'neutral', `${head('✋', 'Almost there')}<p>Answer both questions first.</p>`);
    return;
  }
  let type;
  if (magnet === 'yes') type = 'galvanized';
  else if (scratch === 'copper') type = 'notlead';
  else if (scratch === 'silver') type = 'lead';
  else type = 'neutral';
  const msg = {
    lead: ['⚠️', 'Likely LEAD', 'Soft metal, shiny silver when scratched, not magnetic. Stop drinking unfiltered tap water and contact your utility.', MAT.lead.risk],
    galvanized: ['🟠', 'Likely GALVANIZED steel', 'Magnetic pipe. It can collect lead over time. Test your water.', MAT.galvanized.risk],
    notlead: ['✅', 'Likely COPPER', 'Copper pipes are safe. Fixtures and solder may still contain lead in older homes.', MAT.notlead.risk],
    neutral: ['❓', 'Not sure', 'Could be plastic or painted pipe. Ask your water utility for an inspection.', [50, 'Unknown']]
  }[type];
  render(out, type, `${head(msg[0], msg[1])}<p>${msg[2]}</p><p><a href="#" data-goto="act">See what to do →</a></p>`, msg[3]);
});

// ---------- Tabs ----------
const indicator = document.querySelector('.tab-indicator');
function moveIndicator() {
  const a = document.querySelector('.tab.active');
  if (!a || !indicator) return;
  indicator.style.left = a.offsetLeft + 'px';
  indicator.style.width = a.offsetWidth + 'px';
}
function showTab(id) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === id));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === id));
  moveIndicator();
  if (id === 'lookup') setTimeout(() => map.invalidateSize(), 50);
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) { e.preventDefault(); showTab(g.dataset.goto); document.querySelector('.tabs').scrollIntoView({ behavior: 'smooth' }); }
});
window.addEventListener('resize', moveIndicator);
document.fonts.ready.then(moveIndicator);
moveIndicator();
