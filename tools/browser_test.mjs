import {withPage} from './cdp.mjs';

const URL = process.env.TAPTRUTH_URL || 'http://localhost:8000/';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
};

console.log(`testing ${URL}`);
await withPage(URL, async (page) => {
  await page.waitFor('!!window.L && !!document.querySelector(".leaflet-tile")', {label: 'leaflet + tiles'});

  // --- A. critical path: counters paint without waiting on the big files ---
  await page.waitFor('document.querySelector("[data-count=total]").textContent !== "–"',
    {label: 'counters populated'});
  const counterTiming = await page.eval(`(() => {
    const r = performance.getEntriesByType('resource');
    const pick = n => r.find(e => e.name.includes(n));
    return {
      summary: pick('summary.json')?.responseEnd ?? null,
      tracts: pick('tracts.geojson')?.responseEnd ?? null,
      streets: pick('streets.json')?.responseEnd ?? null,
      total: document.querySelector('[data-count=total]').textContent
    };
  })()`);
  ok('summary.json resolved', counterTiming.summary !== null);
  ok('counters show a real number', /^[0-9][0-9,]*$/.test(counterTiming.total), `got "${counterTiming.total}"`);
  ok('counters do not wait on tracts.geojson',
    counterTiming.tracts === null || counterTiming.summary < counterTiming.tracts,
    `summary=${counterTiming.summary} tracts=${counterTiming.tracts}`);

  // --- B. address search end to end ---
  await page.eval(`(() => {
    document.getElementById('address').value = '1200 W Madison St';
    document.getElementById('lookup-form').dispatchEvent(new Event('submit', {cancelable:true}));
  })()`);
  await page.waitFor(`!!document.querySelector('#lookup-result .result .addr')`, {label: 'address result card'});
  const card = await page.eval(`(() => {
    const el = document.querySelector('#lookup-result .result');
    return {cls: el.className, addr: el.querySelector('.addr')?.textContent,
            parts: el.querySelectorAll('.part').length,
            meter: !!el.querySelector('.meter-knob')};
  })()`);
  ok('result card has an address', !!card.addr, JSON.stringify(card));
  ok('result card shows 3 pipe parts', card.parts === 3, `got ${card.parts}`);
  ok('result card shows the risk meter', card.meter);
  ok('result card is not the error state', !/neutral/.test(card.cls), card.cls);

  // --- C. lazy tract block fills in after the fact ---
  await page.waitFor(`!document.querySelector('#lookup-result .tract-slot')`, {label: 'tract slot resolved'});
  const tract = await page.eval(`!!document.querySelector('#lookup-result .tract')`);
  ok('tract breakdown filled in lazily', tract);

  // --- D. dots render when zoomed in, and panning inside the same cells is free ---
  await page.eval(`(map.setView([41.8819, -87.6278], 17), true)`);
  await page.waitFor(`dotLayer.getLayers().length > 0`, {label: 'service line dots drawn'});
  await new Promise(r => setTimeout(r, 800));
  const before = await page.eval(`performance.getEntriesByType('resource').filter(e=>e.name.includes('/grid/')).length`);
  // nudge the view a few metres: same cells, same zoom
  await page.eval(`(map.panBy([12, 8], {animate:false}), true)`);
  await new Promise(r => setTimeout(r, 900));
  const after = await page.eval(`performance.getEntriesByType('resource').filter(e=>e.name.includes('/grid/')).length`);
  ok('grid cells loaded while zoomed in', before > 0, `before=${before}`);
  ok('small pan inside the same cells refetches nothing', after === before, `${before} -> ${after}`);

  // --- E. tab semantics ---
  const tabsBefore = await page.eval(`[...document.querySelectorAll('.tab')].map(t=>t.getAttribute('aria-selected')+'/'+t.tabIndex).join(',')`);
  ok('one tab selected and focusable at a time', tabsBefore === 'true/0,false/-1,false/-1', tabsBefore);
  await page.eval(`(() => {
    document.querySelector('.tab.active').focus();
    document.querySelector('.tabs').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  })()`);
  const afterKey = await page.eval(`({active: document.querySelector('.tab.active').dataset.tab,
    panel: document.querySelector('.panel.active').id,
    sel: document.querySelector('.tab[data-tab=scan]').getAttribute('aria-selected')})`);
  ok('ArrowRight moves to the next tab', afterKey.active === 'scan', JSON.stringify(afterKey));
  ok('panel follows the tab', afterKey.panel === 'scan', afterKey.panel);
  ok('aria-selected follows the tab', afterKey.sel === 'true', afterKey.sel);

  // --- F. pipe check still works ---
  await page.eval(`(() => {
    const f = document.getElementById('scan-form');
    f.scratch.value='silver'; f.magnet.value='no';
    f.dispatchEvent(new Event('submit',{cancelable:true}));
  })()`);
  const scan = await page.eval(`document.querySelector('#scan-result .result h2')?.textContent ?? ''`);
  ok('pipe check returns a verdict', /LEAD/.test(scan), `got "${scan}"`);

  // --- abbreviated house-number ranges ---
  const ranges = await page.eval(`[
    expandHigh(13510, 16),
    expandHigh(9040, 59),
    expandHigh(13500, 4),
    expandHigh(100, 108),
    expandHigh(500, null),
    expandHigh(null, null)
  ]`);
  ok('abbreviated range tops expand to full house numbers',
    JSON.stringify(ranges) === JSON.stringify([13516, 9059, 13504, 108, 500, null]),
    JSON.stringify(ranges));

  // A real address inside an abbreviated range must resolve to its own record.
  const inRange = await page.eval(`(async () => {
    await loadStreets();
    const r = await findAddress(9049, 'S YALE AVE');
    return r.best ? {gap: r.best.gap, addr: r.best.rec.address} : null;
  })()`);
  ok('an address in an abbreviated range matches exactly',
    inRange && inRange.gap === 0, JSON.stringify(inRange));

  // --- clean console, checked before any fault injection ---
  const problems = page.drain();
  ok('no uncaught exceptions or console errors', problems.length === 0, '\n    ' + problems.join('\n    '));

  // --- G. LRU cache is bounded ---
  const lru = await page.eval(`(async () => {
    const keys = [...CELLS].slice(0, 160);
    // In batches: 160 parallel requests overwhelm a plain dev server and the
    // resulting connection resets look like app errors.
    for (let i = 0; i < keys.length; i += 4) {
      await Promise.allSettled(keys.slice(i, i + 4).map(k => loadCell(k)));
    }
    return {asked: keys.length, held: cellCache.size};
  })()`);
  ok('cell cache stays bounded', lru.held <= 120 && lru.asked > 120, JSON.stringify(lru));

  // --- H. honest failure: a dead data path must not read as "not in the inventory" ---
  const honest = await page.eval(`(async () => {
    const realFetch = window.fetch;
    window.fetch = (u, o) => String(u).includes('/grid/')
      ? Promise.reject(new TypeError('simulated network failure'))
      : realFetch(u, o);
    cellCache.clear();
    document.getElementById('address').value = '1200 W Madison St';
    document.getElementById('lookup-form').dispatchEvent(new Event('submit',{cancelable:true}));
    await new Promise(r => setTimeout(r, 1500));
    const h2 = document.querySelector('#lookup-result .result h2')?.textContent ?? '';
    window.fetch = realFetch;
    return h2;
  })()`);
  ok('a failed fetch reports a load problem, not an absent address',
    /Couldn't reach/i.test(honest) && !/Not in the inventory/i.test(honest), `got "${honest}"`);

  // Browser-level "Failed to load resource" lines depend on how the static
  // server copes with the burst of grid requests above, so they are not an app
  // signal; what matters is that no JS threw and the injected failure surfaced.
  const appLevel = page.drain()
    .filter(l => !problems.includes(l))
    .filter(l => !/^\[(error|warning)\] Failed to load resource/.test(l));
  ok('the injected failure is the only app-level error',
    appLevel.length > 0 && appLevel.every(l => /simulated network failure/.test(l)),
    '\n    ' + appLevel.join('\n    '));
});

// logs are drained in the finally block, so re-run a tiny pass to show them
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
