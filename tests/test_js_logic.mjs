import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadWebApp() {
  const code = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const noopEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    hidden: false,
    offsetLeft: 0,
    offsetWidth: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    querySelector() { return null; },
    scrollIntoView() {},
  });
  const mapObj = {
    setView() { return this; },
    on() { return this; },
    getZoom() { return 11; },
    getBounds() { return { getSouth: () => 41, getWest: () => -88, getNorth: () => 42, getEast: () => -87, contains: () => true }; },
    flyTo() {},
    invalidateSize() {},
  };
  const layerObj = {
    addTo() { return this; },
    clearLayers() {},
    setStyle() {},
  };
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Set,
    Map,
    Promise,
    Object,
    Array,
    RegExp,
    Error,
    parseInt,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => {},
    performance: { now: () => 0 },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    AbortController,
    L: {
      map: () => mapObj,
      tileLayer: () => layerObj,
      layerGroup: () => layerObj,
      geoJSON: () => layerObj,
      divIcon: () => ({}),
      marker: () => ({ addTo() { return this; }, on() {}, setLatLng() { return this; }, setIcon() { return this; }, bindPopup() { return this; }, openPopup() { return this; } }),
      circleMarker: () => ({ on() { return this; }, addTo() { return this; } }),
    },
    document: {
      getElementById: () => noopEl(),
      querySelector: () => noopEl(),
      querySelectorAll: () => [],
      addEventListener: () => {},
      fonts: { ready: Promise.resolve() },
    },
    window: { addEventListener: () => {} },
    fetch: async (url) => {
      if (url.endsWith('summary.json')) return { ok: true, json: async () => ({ total: 0, counts: { L: 0, GRR: 0, U: 0, NL: 0 } }) };
      if (url.endsWith('cells.json')) return { ok: true, json: async () => ['4188_-8765'] };
      if (url.endsWith('streets.json')) {
        return {
          ok: true,
          json: async () => ({
            'W MADISON ST': [[1200, 1800, '4188_-8765']],
          }),
        };
      }
      if (url.endsWith('tracts.geojson')) return { ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) };
      if (url.endsWith('grid/4188_-8765.json')) {
        return {
          ok: true,
          json: async () => ({
            s: ['W MADISON ST'],
            r: [
              // 1202 (even, opposite side, gap=1 from 1201)
              [41.881, -87.651, 0, 1202, null, '60607', 'L', 'L', 'L', 'L'],
              // 1701 (odd, same side, gap=500 from 1201)
              [41.881, -87.659, 0, 1701, null, '60607', 'NL', 'C', 'C', 'C'],
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code + '\n;globalThis.__ready = ready;', sandbox);
  return sandbox;
}

function loadMobileApp() {
  const code = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const storage = new Map();
  const noopEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    classList: { add() {}, remove() {} },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    focus() {},
    insertAdjacentHTML() {},
  });
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Set,
    Map,
    Promise,
    Object,
    Array,
    RegExp,
    Error,
    Date,
    Intl,
    JSON,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    confirm: () => true,
    crypto: { randomUUID: () => 'test-uuid-1' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    location: { hash: '#/about', protocol: 'http:' },
    navigator: { onLine: true },
    document: {
      title: '',
      getElementById: () => noopEl(),
      querySelectorAll: () => [],
    },
    window: { addEventListener: () => {}, scrollTo: () => {} },
    fetch: async () => ({ ok: true, json: async () => ({ sample: true, records: [] }) }),
    _storage: storage,
  };
  vm.createContext(sandbox);
  vm.runInContext(code + '\n;globalThis.__pill = pill;', sandbox);
  return sandbox;
}

test('app.js: parseAddress rejects empty street after comma', () => {
  const app = loadWebApp();
  const parsed = app.parseAddress('1200 W Madison St, Chicago, IL');
  assert.equal(parsed.n, 1200);
  assert.equal(parsed.street, 'W MADISON ST');
  assert.equal(app.parseAddress('1200 , Chicago'), null);
  assert.equal(app.parseAddress('Madison St'), null);
});

test('app.js: distM never returns NaN for antipodal points', () => {
  const app = loadWebApp();
  const d = app.distM({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
  assert.ok(Number.isFinite(d) && d > 20_000_000);
});

test('app.js: findAddress prefers nearby opposite-side match over >100 gap same-side match', async () => {
  const app = loadWebApp();
  await app.__ready;
  const best = await app.findAddress(1201, 'W MADISON ST');
  assert.ok(best);
  assert.equal(best.rec.n1, 1202);
  assert.equal(best.gap, 1);
  assert.ok(best.gap <= 100);
});

test('app.js: findAddress returns null for NaN house number', async () => {
  const app = loadWebApp();
  await app.__ready;
  const best = await app.findAddress(NaN, 'W MADISON ST');
  assert.equal(best, null);
});

test('mobile/app.js: classify matches DATA-DICTIONARY.md rules', () => {
  const app = loadMobileApp();
  assert.equal(app.classify(['copper', 'galvanized', 'copper']), 'not_lead');
  assert.equal(app.classify(['copper', 'galvanized_replace', 'copper']), 'galvanized_replace');
  assert.equal(app.classify(['lead', 'galvanized_replace', 'unknown']), 'lead');
  assert.equal(app.classify(['copper', 'unknown', 'copper']), 'suspected_lead');
});

test('mobile/app.js: validate handles invalid date and out-of-range year_built safely', () => {
  const app = loadMobileApp();
  const rec = app.validate(
    {
      record_id: 'S-9999',
      address: '100 W Test St',
      year_built: 0,
      city_side: 'copper',
      gooseneck: 'copper',
      customer_side: 'copper',
      classification: 'not_lead',
      record_date: 'not-a-date',
    },
    []
  );
  assert.equal(rec.year_built, null);
  assert.equal(rec.date, null);
  assert.ok(rec.flags.some((f) => f.code === 'unrecognized'));
});

test('mobile/app.js: pill falls back to unknown for unrecognized result', () => {
  const app = loadMobileApp();
  const html = app.__pill('corrupted_value');
  assert.ok(html.includes('Not recorded'));
});

test('mobile/app.js: deleteCheck refuses to overwrite corrupted localStorage', () => {
  const app = loadMobileApp();
  app._storage.set('taptruth.checks.v1', '{not valid json');
  assert.throws(() => app.deleteCheck('abc'), /could not be read/i);
  assert.equal(app._storage.get('taptruth.checks.v1'), '{not valid json');
});

test('mobile/app.js: safeDecode handles malformed percent-encoding without throwing', () => {
  const app = loadMobileApp();
  assert.equal(app.safeDecode('%E0%A4%A'), '%E0%A4%A');
  assert.equal(app.safeDecode('S-0001'), 'S-0001');
});

test('mobile/sw.js: does not cache 500 responses and only falls back to index.html on navigate', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'mobile', 'sw.js'), 'utf8');
  const listeners = {};
  const putCalls = [];
  const cacheObj = {
    addAll: async () => {},
    put: async (req, res) => { putCalls.push({ req, res }); },
  };
  let nextFetch = async () => ({ ok: false, status: 500, clone() { return this; } });
  const sandbox = {
    URL,
    Response: { error: () => ({ type: 'error' }) },
    location: { origin: 'https://example.test' },
    caches: {
      open: async () => cacheObj,
      keys: async () => [],
      delete: async () => true,
      match: async (req) => (req === 'index.html' ? { html: true } : undefined),
    },
    self: {
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      skipWaiting: () => {},
      clients: { claim: () => {} },
    },
    fetch: (...args) => nextFetch(...args),
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  let responded;
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.test/data/sample-records.json', mode: 'cors' },
    respondWith: (p) => { responded = p; },
  });
  await responded;
  assert.equal(putCalls.length, 0, '500 response must not be cached');

  nextFetch = async () => { throw new Error('offline'); };
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.test/data/sample-records.json', mode: 'cors' },
    respondWith: (p) => { responded = p; },
  });
  const offlineData = await responded;
  assert.equal(offlineData.type, 'error', 'non-navigate fetch must not fall back to index.html');

  listeners.fetch({
    request: { method: 'GET', url: 'https://example.test/', mode: 'navigate' },
    respondWith: (p) => { responded = p; },
  });
  const offlineNav = await responded;
  assert.equal(offlineNav.html, true, 'navigate fetch should fall back to index.html');
});
