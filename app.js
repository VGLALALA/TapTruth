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
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function distM(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const $ = id => document.getElementById(id);

// ---------- Map ----------
const map = L.map('map', { preferCanvas: true }).setView([41.84, -87.68], 11);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(map);
const DOT_ZOOM = 16;

// ---------- Data loading ----------
// The four data files are fetched independently, because they are needed at very
// different moments and one of them is 350x the size of another:
//   summary.json  (0.4K) paints the counters, so nothing may block it
//   cells.json    (9K)   says which grid cells exist; needed before any lookup
//   streets.json  (277K) only matters once someone types an address
//   tracts.geojson(355K) only matters for the choropleth and the tract breakdown
// Loading these together, as one Promise.all, made the headline numbers wait on
// the largest file on the site.
let CELLS = new Set(), STREETS = {}, STREET_INDEX = [], TRACTS = [], tractLayer = null;

function getJSON(file) {
  return fetch(DATA + file).then(r => {
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    return r.json();
  });
}

function dataError(title, detail) {
  $('lookup-result').innerHTML =
    `<div class="result neutral"><div class="result-icon">⚠️</div><div class="result-body"><h2>${esc(title)}</h2><p>${detail}</p></div></div>`;
}

const summaryReady = getJSON('summary.json').then(summary => {
  const c = summary.counts;
  const counts = { total: summary.total, lead: c.L, galvanized: c.GRR, unknown: c.U, notlead: c.NL };
  countUp([...document.querySelectorAll('[data-count]')].map(el => [el, counts[el.dataset.count]]));
}).catch(err => {
  console.error('Failed to load the inventory summary', err);
  document.querySelectorAll('[data-count]').forEach(el => { el.textContent = '–'; });
});

const cellsReady = getJSON('cells.json').then(cells => { CELLS = new Set(cells); }).catch(err => {
  console.error('Failed to load the inventory cell list', err);
  dataError("Couldn't load the inventory",
    'Check that the <code>data/chicago</code> folder exists and the site is served over HTTP.');
  throw err;
});

// Lazy: started on first use, then shared. Rejections are not cached, so a
// failed load can be retried by typing again or panning again.
let streetsPromise = null;
function loadStreets() {
  if (!streetsPromise) {
    streetsPromise = getJSON('streets.json').then(streets => {
      STREETS = streets;
      // Precomputed so the autocomplete does not re-normalise 1,967 street names
      // on every keystroke.
      STREET_INDEX = Object.keys(streets).map(k => [squash(k), namePart(k), k]);
    }).catch(err => { streetsPromise = null; throw err; });
  }
  return streetsPromise;
}

let tractsPromise = null;
function loadTracts() {
  if (!tractsPromise) {
    tractsPromise = getJSON('tracts.geojson').then(setupTracts)
      .catch(err => { tractsPromise = null; throw err; });
  }
  return tractsPromise;
}

// The inventory abbreviates the top of a house-number range to its trailing
// digits: "13510, 16" means 13510-13516, which is also how the address is written.
// 6% of rows are stored that way, and read literally their range runs backwards
// and can never contain anything. Expand it for matching; the address keeps the
// short form because that is the real address.
function expandHigh(n1, n2) {
  if (typeof n1 !== 'number' || typeof n2 !== 'number') return n1;
  if (n2 >= n1) return n2;
  const hi = n1 - (n1 % (10 ** String(n2).length)) + n2;
  return hi >= n1 ? hi : n1;
}
function toRec(row, streets) {
  const [lat, lng, s, n1, n2, zip, cls, g, p, c] = row;
  const street = typeof s === 'number' ? streets[s] : null;
  const address = street ? `${n1}${n2 ? '-' + n2 : ''} ${street}` : s;
  return { lat, lng, street, n1, n2: expandHigh(n1, n2) ?? n1, zip, cls: CLS[cls] || 'unknown', g, p, c, address };
}

// Panning across the city would otherwise hold every cell ever visited; the whole
// grid is 28MB of JSON. Least-recently-used, re-inserting on a hit.
const CELL_CACHE_MAX = 120;
const cellCache = new Map();
function loadCell(key) {
  if (!CELLS.has(key)) return Promise.resolve([]);
  const hit = cellCache.get(key);
  if (hit) { cellCache.delete(key); cellCache.set(key, hit); return hit; }
  const p = getJSON(`grid/${key}.json`).then(d => d.r.map(row => toRec(row, d.s)));
  p.catch(() => cellCache.delete(key)); // a failed cell must stay retryable
  cellCache.set(key, p);
  if (cellCache.size > CELL_CACHE_MAX) cellCache.delete(cellCache.keys().next().value);
  return p;
}

// Returns the rows that loaded plus a count of the ones that did not. A dropped
// request must never read as "no lead pipe on record here", so callers check
// `failed` before telling anyone an address is absent from the inventory.
async function loadCells(keys) {
  const settled = await Promise.allSettled(keys.map(loadCell));
  const rows = [];
  let failed = 0;
  for (const s of settled) {
    if (s.status === 'fulfilled') rows.push(...s.value);
    else { failed++; console.error('Failed to load a grid cell', s.reason); }
  }
  return { rows, failed };
}

const cellOf = (lat, lng) => [Math.floor(lat * 100), Math.floor(lng * 100)];
async function loadAround(lat, lng) {
  const [y, x] = cellOf(lat, lng), keys = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) keys.push(`${y + dy}_${x + dx}`);
  return loadCells(keys);
}

// Kick the two big files off once the page is otherwise idle, so they are usually
// already in hand by the time someone types or zooms in, without ever competing
// with the first paint.
const warm = () => { loadStreets().catch(() => {}); loadTracts().catch(() => {}); };
if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 2500 });
else setTimeout(warm, 1200);

// One animation loop for all five counters rather than one per counter.
function countUp(items) {
  if (reducedMotion) {
    for (const [el, target] of items) el.textContent = fmt(target);
    return;
  }
  const start = performance.now(), dur = 1300;
  const tick = now => {
    // requestAnimationFrame reports the time the current frame began, which can
    // be earlier than the performance.now() taken just above it. Left unclamped
    // that makes t negative, and the easing below then renders a negative count.
    const t = Math.min(1, Math.max(0, (now - start) / dur)), eased = 1 - Math.pow(1 - t, 3);
    for (const [el, target] of items) el.textContent = fmt(Math.round(target * eased));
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

// Tract outlines are simplified for size, but shared borders are simplified once
// and reused by both neighbours (see tools/geometry.py), so the tiling stays
// watertight and a point never falls into a gap between tracts. That is why this
// needs no nearest-tract fallback: a null here means the point really is outside
// the city's tracts, which is what the caller should say.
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
  lastZoomedIn = map.getZoom() >= DOT_ZOOM;
}

function breakdown(counts, total) {
  const bar = ORDER.filter(m => counts[m] > 0)
    .map(m => `<i style="width:${(counts[m] / total * 100).toFixed(2)}%;background:${MAT[m].color}" title="${MAT[m].label}"></i>`).join('');
  const legend = ORDER.map(m => `<li><b style="background:${MAT[m].color}"></b>${MAT[m].label} <em>${pct(counts[m], total)}%</em></li>`).join('');
  return `<div class="bd-bar">${bar}</div><ul class="bd-legend">${legend}</ul>`;
}
function tractBlock(t) {
  if (!t || !t.total) return '';
  const counts = { lead: t.L, galvanized: t.GRR, unknown: t.U, notlead: t.NL };
  return `<div class="tract"><span>Your census tract · ${fmt(t.total)} service lines</span>${breakdown(counts, t.total)}</div>`;
}
// The tract file is lazy, so a result card paints at once and the breakdown drops
// in when the geometry arrives. If a newer result has already replaced the card
// the slot is detached and this is a no-op.
function fillTract(out, lat, lng) {
  const slot = out.querySelector('.tract-slot');
  if (!slot) return;
  loadTracts().then(() => { slot.outerHTML = tractBlock(tractAt(lat, lng)); })
    .catch(() => slot.remove());
}

// ---------- Service line dots (zoomed in) ----------
const MAX_DOT_CELLS = 40;
const dotLayer = L.layerGroup().addTo(map);
let dotToken = 0, dotSignature = '', lastZoomedIn = null, dotTimer = 0;
const radiusFor = z => z >= 18 ? 7 : z >= 17 ? 5.5 : 4;

async function refreshDots() {
  const z = map.getZoom(), zoomedIn = z >= DOT_ZOOM;
  $('legend-tracts').hidden = zoomedIn;
  // Restyling 803 polygons costs real time and only the DOT_ZOOM threshold
  // changes their style, so this no longer runs on every pan.
  if (tractLayer && zoomedIn !== lastZoomedIn) tractLayer.setStyle(tractStyle);
  lastZoomedIn = zoomedIn;
  if (!zoomedIn) { dotLayer.clearLayers(); dotSignature = ''; return; }

  try { await cellsReady; } catch { return; }
  const b = map.getBounds(), [y0, x0] = cellOf(b.getSouth(), b.getWest()), [y1, x1] = cellOf(b.getNorth(), b.getEast());
  const keys = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const k = `${y}_${x}`;
    if (CELLS.has(k)) keys.push(k);
  }
  const capped = keys.length > MAX_DOT_CELLS;
  const wanted = capped ? keys.slice(0, MAX_DOT_CELLS) : keys;
  // Dots are drawn per whole cell rather than per viewport, so panning inside the
  // same cells at the same marker size needs no work at all.
  const signature = `${radiusFor(z)}|${wanted.join()}`;
  if (signature === dotSignature) return;

  const token = ++dotToken;
  const { rows, failed } = await loadCells(wanted);
  if (token !== dotToken) return;
  dotSignature = signature;
  dotLayer.clearLayers();
  const r = radiusFor(z);
  for (const rec of rows) {
    L.circleMarker([rec.lat, rec.lng], {
      radius: r, color: '#fff', weight: 1, fillColor: MAT[rec.cls].color, fillOpacity: 0.95, bubblingMouseEvents: false
    }).on('click', () => { placePin(rec.lat, rec.lng); showRecord(rec, {}); }).addTo(dotLayer);
  }
  // Say so rather than quietly drawing part of the view.
  mapNotice(capped ? 'Showing part of this view — zoom in to see every line.'
    : failed ? `${failed} area${failed > 1 ? 's' : ''} of this view failed to load. Some lines may be missing.` : '');
}
// moveend/zoomend fire in bursts while dragging; coalesce them.
function scheduleDots() {
  clearTimeout(dotTimer);
  dotTimer = setTimeout(refreshDots, 120);
}
map.on('zoomend moveend', scheduleDots);
function mapNotice(text) {
  const el = $('map-notice');
  el.textContent = text;
  el.hidden = !text;
}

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
  const sq = squash(street);
  let hits = STREET_INDEX.filter(e => e[0] === sq).map(e => e[2]);
  if (!hits.length) {
    const np = namePart(street);
    hits = STREET_INDEX.filter(e => e[1] === np).map(e => e[2]);
  }
  return hits;
}
function parseAddress(q) {
  const m = q.trim().match(/^(\d+)(?:-\d+)?\s+(.+)$/);
  return m ? { n: +m[1], street: normStreet(m[2].replace(/,.*$/, '')) } : null;
}
// Returns {best, failed}: best is {rec, gap, rank} where gap 0 = exact, otherwise
// house-number distance on the same street, and rank prefers the same side of the
// street (same odd/even parity). `failed` counts cells that would not load, so an
// empty result is never mistaken for a confirmed absence.
async function findAddress(n, street) {
  let best = null, failed = 0;
  for (const key of matchStreets(street)) {
    const segs = STREETS[key];
    const gapOf = ([lo, hi]) => n < lo ? lo - n : n > hi ? n - hi : 0;
    let cand = segs.filter(s => gapOf(s) === 0);
    if (!cand.length) cand = [...segs].sort((a, b) => gapOf(a) - gapOf(b)).slice(0, 1);
    const loaded = await loadCells(cand.map(s => s[2]));
    failed += loaded.failed;
    for (const r of loaded.rows) {
      if (r.street !== key) continue;
      const gap = n >= r.n1 && n <= r.n2 ? 0 : Math.min(Math.abs(n - r.n1), Math.abs(n - r.n2));
      const rank = gap + (gap && r.n1 % 2 !== n % 2 ? 1000 : 0);
      if (!best || rank < best.rank) best = { rec: r, gap, rank };
    }
  }
  return { best, failed };
}

// ---------- Result cards ----------
function render(out, type, html, risk) {
  out.innerHTML = `<div class="result ${type}">${html}${risk ? `
    <div class="meter">
      <div class="meter-label"><span>Lead risk</span><span>${risk[1]}</span></div>
      <div class="meter-track"><div class="meter-knob"></div></div>
    </div>` : ''}</div></div>`;
  const knob = out.querySelector('.meter-knob');
  if (knob) {
    if (reducedMotion) knob.style.left = risk[0] + '%';
    else requestAnimationFrame(() => requestAnimationFrame(() => { knob.style.left = risk[0] + '%'; }));
  }
  out.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
}
const head = (icon, title) => `<div class="result-icon">${icon}</div><div class="result-body"><h2>${esc(title)}</h2>`;
const part = (label, code) => {
  const [name, m] = PART[code] || [code || 'Not listed', 'unknown'];
  return `<div class="part"><small>${label}</small><b><i style="background:${MAT[m].color}"></i>${esc(name)}</b></div>`;
};
const setPopup = (title, m, tag) => dropMarker && dropMarker
  .bindPopup(`<div class="popup"><b>${esc(title)}</b><span style="background:${MAT[m] ? MAT[m].color : '#8a94a6'}">${esc(tag)}</span></div>`).openPopup();

function showRecord(rec, { note = '', distance = null } = {}) {
  const m = MAT[rec.cls], out = $('lookup-result');
  const where = distance != null ? `<span class="chip">📏 ${fmtM(distance)} from your pin</span> ` : '';
  setPopup(rec.address, rec.cls, m.label);
  render(out, rec.cls, `${head(m.icon, m.title)}
    ${note ? `<p class="note">${note}</p>` : ''}
    <p class="addr">${esc(rec.address)}${rec.zip ? `, Chicago IL ${esc(rec.zip)}` : ''}</p>
    <p>${m.text}</p>
    <div class="parts">${part('City side', rec.p)}${part('Gooseneck', rec.g)}${part('Your side', rec.c)}</div>
    ${where}<span class="chip">🗂️ City inventory, 2025</span>
    <div class="tract-slot"></div>`, m.risk);
  fillTract(out, rec.lat, rec.lng);
}
const couldNotLoad = out => render(out, 'neutral', `${head('📡', "Couldn't reach the inventory")}
  <p>Part of the service line data didn't load, so we can't say whether this address is on record. Check your connection and try again.</p>`);

// ---------- Address search ----------
const input = $('address'), list = $('addr-list');
let suggestTimer = 0;
input.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(suggest, 120);
});
input.addEventListener('focus', () => { loadStreets().catch(() => {}); });
async function suggest() {
  const m = input.value.trim().match(/^(\d+)\s+(.{2,})$/);
  if (!m) { list.innerHTML = ''; return; }
  try { await loadStreets(); } catch { return; }
  const q = squash(normStreet(m[2]));
  const hits = [];
  for (const [sq, , key] of STREET_INDEX) {
    if (sq.includes(q)) { hits.push(key); if (hits.length === 8) break; }
  }
  list.innerHTML = hits.map(k => `<option value="${esc(m[1] + ' ' + k)}">`).join('');
}

$('lookup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const out = $('lookup-result');
  const q = parseAddress(input.value);
  if (!q) {
    render(out, 'neutral', `${head('🔢', 'Add a street number')}<p>Type a full Chicago address, for example <b>1200 W Madison St</b>.</p>`);
    return;
  }
  try {
    await cellsReady;
    await loadStreets();
  } catch {
    couldNotLoad(out);
    return;
  }
  const { best, failed } = await findAddress(q.n, q.street);
  if (best && best.gap <= 100) {
    placePin(best.rec.lat, best.rec.lng);
    map.flyTo([best.rec.lat, best.rec.lng], 18, { duration: reducedMotion ? 0 : 1.2 });
    showRecord(best.rec, best.gap === 0 ? {} : {
      note: `No exact record for <b>${esc(q.n + ' ' + q.street)}</b>. This is the closest address ${best.rank < 1000 ? 'on the same side of the block' : 'across the street'}, which is a good guide since nearby homes were often built at the same time.`
    });
    return;
  }
  // Only call an address absent once everything we needed actually loaded.
  if (failed) { couldNotLoad(out); return; }
  render(out, 'neutral', `${head('🔎', 'Not in the inventory')}<p>We couldn't find <b>${esc(q.n + ' ' + q.street)}</b> in Chicago's service line inventory. Check the spelling, try clicking your home on the map, or use the <a href="#" data-goto="scan">Pipe check</a>.</p>`);
});

// ---------- Drop a pin anywhere ----------
const dropIcon = L.divIcon({
  className: '', iconSize: [30, 42], iconAnchor: [15, 38], popupAnchor: [0, -34],
  html: '<div class="drop-pin"><span></span></div><div class="drop-shadow"></div>'
});
let dropMarker = null;
function placePin(lat, lng) {
  $('map-hint').classList.add('hide');
  if (!dropMarker) {
    dropMarker = L.marker([lat, lng], { icon: dropIcon, draggable: true, zIndexOffset: 1000 }).addTo(map);
    dropMarker.on('dragend', () => { const ll = dropMarker.getLatLng(); analyzeSpot(ll.lat, ll.lng); });
  } else {
    dropMarker.setLatLng([lat, lng]).setIcon(dropIcon); // re-creating the icon replays the drop animation
  }
}
map.on('click', e => { placePin(e.latlng.lat, e.latlng.lng); analyzeSpot(e.latlng.lat, e.latlng.lng); });

// Nominatim's usage policy allows roughly one request a second and no bulk use,
// and this fires on every click and every pin drag. So: remember answers at ~1 m
// resolution, and never send two requests inside a second.
const GEO_MIN_GAP = 1100, GEO_CACHE_MAX = 200;
const geoCache = new Map();
let lastGeoAt = 0, geoCtrl = null;
async function reverseGeocode(lat, lng, stillWanted) {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const wait = GEO_MIN_GAP - (Date.now() - lastGeoAt);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  if (!stillWanted()) return 'aborted';
  if (geoCtrl) geoCtrl.abort();
  geoCtrl = new AbortController();
  lastGeoAt = Date.now();
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`;
  const r = await fetch(url, { signal: geoCtrl.signal });
  if (!r.ok) return null;
  const place = await r.json();
  if (geoCache.size >= GEO_CACHE_MAX) geoCache.delete(geoCache.keys().next().value);
  geoCache.set(key, place);
  return place;
}

let spotToken = 0;
async function analyzeSpot(lat, lng) {
  const token = ++spotToken, out = $('lookup-result');
  const current = () => token === spotToken;
  out.innerHTML = `<div class="result loading"><div class="result-icon"><span class="spinner"></span></div><div class="result-body"><h2>Checking this spot…</h2><p>Finding the address and nearby service lines.</p><div class="skeleton"></div></div></div>`;
  setPopup('Looking up…', null, '…');

  try { await cellsReady; } catch { couldNotLoad(out); return; }
  const [loaded, place] = await Promise.all([
    loadAround(lat, lng),
    reverseGeocode(lat, lng, current).catch(err => err.name === 'AbortError' ? 'aborted' : null)
  ]);
  if (!current() || place === 'aborted') return; // a newer pin replaced this one
  const rows = loaded.rows;

  const a = (place && place.address) || {};
  const line1 = [a.house_number, a.road].filter(Boolean).join(' ');
  if (line1 && document.activeElement !== input) input.value = line1;
  const pin = { lat, lng };

  // 1. The address at this spot is in the inventory.
  if (a.house_number && a.road) {
    const { best } = await findAddress(parseInt(a.house_number, 10), normStreet(a.road));
    if (!current()) return;
    if (best && best.gap === 0 && distM(pin, best.rec) < 150) { showRecord(best.rec); return; }
  }

  // 2. A service line on record right where the pin is.
  const near = rows.map(r => ({ r, d: distM(pin, r) })).sort((x, y) => x.d - y.d);
  if (near.length && near[0].d <= 30) {
    showRecord(near[0].r, { distance: near[0].d, note: line1 ? `${esc(line1)} isn't listed by that exact address. This is the service line on record closest to your pin.` : '' });
    return;
  }

  // Nothing on record nearby: only the tract-level answers are left, and they all
  // need the geometry, so wait for it here rather than on the paths above.
  await loadTracts().catch(() => {});
  if (!current()) return;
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

  // 5. Nothing loaded and nothing on record: say which of the two it was.
  if (loaded.failed) { couldNotLoad(out); return; }
  setPopup(label, null, 'no data');
  render(out, 'neutral', `${head('🗺️', 'Outside Chicago’s inventory')}
    <p class="addr">${esc(label)}</p>
    <p>This spot isn't covered by the City of Chicago water service line inventory. Ask your local water utility for its lead service line inventory, or use the <a href="#" data-goto="scan">Pipe check</a>.</p>${chip}`);
}

// ---------- Pipe check ----------
let previewUrl = null;
$('photo').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  if (previewUrl) URL.revokeObjectURL(previewUrl); // the old blob would be held for the life of the page
  previewUrl = URL.createObjectURL(f);
  $('preview').src = previewUrl;
});

// Same rule the EPA suggests (scratch + magnet test).
// Hook point: send the photo to an image model here for an AI guess.
$('scan-form').addEventListener('submit', e => {
  e.preventDefault();
  const scratch = e.target.scratch.value, magnet = e.target.magnet.value;
  const out = $('scan-result');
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
const tabs = [...document.querySelectorAll('.tab')];
const indicator = document.querySelector('.tab-indicator');
function moveIndicator() {
  const a = document.querySelector('.tab.active');
  indicator.style.left = a.offsetLeft + 'px';
  indicator.style.width = a.offsetWidth + 'px';
}
function showTab(id, focus = false) {
  tabs.forEach(t => {
    const on = t.dataset.tab === id;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
    t.tabIndex = on ? 0 : -1; // one stop in the tab order, then arrow keys
  });
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === id));
  moveIndicator();
  if (focus) document.querySelector('.tab.active').focus();
  if (id === 'lookup') setTimeout(() => map.invalidateSize(), 50);
}
tabs.forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
// Arrow-key navigation, which role="tablist" leads screen reader users to expect.
document.querySelector('.tabs').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const i = tabs.findIndex(t => t.classList.contains('active'));
  const next = step === 'first' ? 0 : step === 'last' ? tabs.length - 1 : (i + step + tabs.length) % tabs.length;
  showTab(tabs[next].dataset.tab, true);
});
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) { e.preventDefault(); showTab(g.dataset.goto); document.querySelector('.tabs').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' }); }
});
window.addEventListener('resize', moveIndicator);
document.fonts.ready.then(moveIndicator);
moveIndicator();
