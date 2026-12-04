// TapTruth mobile app (sample mode). No backend, no keys: sample records come from data/sample-records.json,
// saved checks live in this phone's localStorage. See DATA-DICTIONARY.md for every field and rule.
'use strict';

const TZ = 'America/Chicago';
const STORE_KEY = 'taptruth.checks.v1';
const LOADED_KEY = 'taptruth.sampleLoaded.v1';
const WEBSITE = 'https://taptruth.vercel.app';
const PART_VALUES = ['lead', 'galvanized_replace', 'galvanized', 'copper', 'iron_transite', 'not_lead', 'unknown'];
const CLASS_VALUES = ['lead', 'galvanized_replace', 'suspected_lead', 'not_lead'];

const PART_LABEL = {
  lead: 'Lead', galvanized_replace: 'Galvanized (needs replacing)', galvanized: 'Galvanized', copper: 'Copper',
  iron_transite: 'Iron / transite', not_lead: 'Not lead', unknown: 'Unknown'
};
const PART_COLOR = {lead: 'lead', galvanized_replace: 'galvanized_replace', galvanized: 'galvanized_replace', unknown: 'unknown'};
const RESULT = {
  lead: {label: 'Lead', title: 'Lead service line on record', icon: '⚠️',
    text: 'The record lists at least one part of this service line as lead.'},
  galvanized_replace: {label: 'Galvanized (replace)', title: 'Galvanized line, needs replacing', icon: '🟠',
    text: 'Galvanized pipe that sat downstream of lead can hold lead. The record says it needs replacing.'},
  suspected_lead: {label: 'Suspected lead', title: 'Material unknown: suspected lead', icon: '❓',
    text: 'At least one part has not been identified, so it is treated as suspected lead until checked.'},
  not_lead: {label: 'Not lead', title: 'No lead on record', icon: '✅',
    text: 'No part of this line is recorded as lead, galvanized or unknown. Fixtures inside a home can still add lead.'},
  unknown: {label: 'Not recorded', title: 'Classification not recorded', icon: '❔',
    text: 'This record has no overall classification. We show what the record says about each part, and do not fill the gap.'},
  likely_lead: {label: 'Likely lead', title: 'Likely LEAD', icon: '⚠️',
    text: 'Soft metal, shiny silver when scratched, and not magnetic: these are signs of lead.'},
  likely_galvanized: {label: 'Likely galvanized', title: 'Likely GALVANIZED steel', icon: '🟠',
    text: 'A magnet sticks, so this is likely galvanized steel. It can collect lead over time.'},
  likely_copper: {label: 'Likely copper', title: 'Likely COPPER', icon: '✅',
    text: 'A penny-coloured scratch and no magnet suggest copper.'},
  not_sure: {label: 'Not sure', title: 'Not sure', icon: '❔',
    text: 'A dull gray scratch could be plastic, painted pipe or something else. This test can\'t tell.'}
};

const $main = document.getElementById('main');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// ---------- Storage (with honest failure handling) ----------
const demo = {failNextSaves: false}; // test switch on the About screen

function storageAvailable() {
  try {
    const k = '__tt_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}
function readChecks() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return {ok: true, checks: []};
    const checks = JSON.parse(raw);
    return {ok: true, checks: Array.isArray(checks) ? checks : []};
  } catch (err) {
    return {ok: false, checks: [], error: err};
  }
}
function writeChecks(checks) {
  if (demo.failNextSaves) throw new Error('Simulated save failure (turned on in About → Test tools).');
  localStorage.setItem(STORE_KEY, JSON.stringify(checks));
  // Read back to make sure the save really happened. Never report a false success.
  const back = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
  if (back.length !== checks.length) throw new Error('The phone did not keep the saved data.');
}
function saveCheck(check) {
  const current = readChecks();
  if (!current.ok) throw new Error('Saved checks could not be read on this phone.');
  writeChecks([check, ...current.checks]);
}
function deleteCheck(id) {
  const current = readChecks();
  if (!current.ok) throw new Error('Saved checks could not be read on this phone.');
  writeChecks(current.checks.filter((c) => c.id !== id));
}
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(16).slice(2)}`);

// ---------- Sample records ----------
let records = null; // validated records once loaded
let dataset = null;

function isMissing(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}
function classify(parts) {
  if (parts.some((p) => p === 'lead')) return 'lead';
  if (parts.some((p) => p === 'galvanized_replace')) return 'galvanized_replace';
  if (parts.some((p) => p === 'unknown')) return 'suspected_lead';
  return 'not_lead';
}
function isValidIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function todayInChicago() {
  return new Intl.DateTimeFormat('en-CA', {timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
}
function validate(raw, all) {
  if (isMissing(raw.record_id) || isMissing(raw.address)) return null; // required fields: reject
  const flags = [];
  const parts = {};
  for (const key of ['city_side', 'gooseneck', 'customer_side']) {
    const v = raw[key];
    if (isMissing(v)) {
      parts[key] = {value: 'unknown', note: 'Not recorded'};
      flags.push({code: 'missing', text: `${partName(key)} is not recorded, so it stays unknown.`});
    } else if (!PART_VALUES.includes(v)) {
      parts[key] = {value: 'unknown', note: `Unrecognized value "${v}"`};
      flags.push({code: 'unrecognized', text: `${partName(key)} has an unrecognized value ("${v}"). We don't guess; it's treated as unknown.`});
    } else {
      parts[key] = {value: v};
    }
  }
  const expected = classify(Object.values(parts).map((p) => p.value));
  let classification = raw.classification;
  if (isMissing(classification)) {
    classification = 'unknown';
    flags.push({code: 'missing', text: 'The record has no overall classification. We do not fill it in.'});
  } else if (!CLASS_VALUES.includes(classification)) {
    flags.push({code: 'unrecognized', text: `Unrecognized classification "${classification}".`});
    classification = 'unknown';
  } else if (classification !== expected) {
    flags.push({code: 'conflict', text: `Conflict: the record says "${RESULT[classification].label}", but its parts point to "${RESULT[expected].label}". Both are shown; check with the water utility.`});
  }
  let date = raw.record_date;
  if (isMissing(date)) {
    date = null;
    flags.push({code: 'date_unknown', text: 'The record has no date, so we can\'t tell how current it is.'});
  } else if (!isValidIsoDate(date)) {
    flags.push({code: 'unrecognized', text: `Unrecognized record date "${date}". We can't tell how current it is.`});
    date = null;
  } else {
    const ageYears = (Date.parse(todayInChicago()) - Date.parse(date)) / (365.25 * 864e5);
    if (ageYears > 3) flags.push({code: 'outdated', text: `This record is from ${fmtDate(date)}, over 3 years old. It may not match the pipe today.`});
  }
  const dupes = raw.duplicate_group ? all.filter((r) => r.duplicate_group === raw.duplicate_group && r.record_id !== raw.record_id) : [];
  if (dupes.length) {
    flags.push({code: 'duplicate', text: `Possible duplicate of ${dupes.map((d) => `${d.record_id} (${d.address})`).join(', ')}. Both records are kept and linked.`, links: dupes.map((d) => d.record_id)});
  }
  const maxYear = new Date().getFullYear();
  const yearBuilt = Number.isInteger(raw.year_built) && raw.year_built >= 1800 && raw.year_built <= maxYear ? raw.year_built : null;
  return {
    id: String(raw.record_id), address: raw.address, area: isMissing(raw.area) ? null : raw.area,
    year_built: yearBuilt,
    parts, classification, expected, date, flags
  };
}
const partName = (k) => ({city_side: 'City side', gooseneck: 'Gooseneck', customer_side: 'Your side'}[k]);

async function loadSampleRecords() {
  const res = await fetch('data/sample-records.json', {cache: 'no-cache'});
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  const json = await res.json();
  if (!json.sample) throw new Error('This file is not marked as sample data, so it was not loaded.');
  dataset = json;
  records = json.records.map((r) => validate(r, json.records)).filter(Boolean);
  try { localStorage.setItem(LOADED_KEY, '1'); } catch { /* loading still works without storage */ }
  return records;
}

// ---------- Formatting ----------
function fmtDate(iso) {
  return new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric'}).format(new Date(iso + 'T00:00:00Z'));
}
function fmtSaved(iso) {
  return new Intl.DateTimeFormat('en-US', {timeZone: TZ, dateStyle: 'medium', timeStyle: 'short'}).format(new Date(iso)) + ' CT';
}
const norm = (s) => s.toLowerCase().replace(/\./g, '').replace(/\bboulevard\b/g, 'blvd').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave')
  .replace(/\bdrive\b/g, 'dr').replace(/\broad\b/g, 'rd').replace(/\bplace\b/g, 'pl').replace(/\s+/g, ' ').trim();

// ---------- UI helpers ----------
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function render(html, title) {
  $main.innerHTML = html;
  document.title = `${title} · TapTruth app`;
  $main.focus({preventScroll: true});
  window.scrollTo(0, 0);
}
function setTab(tab) {
  document.querySelectorAll('.tabbar a').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}
const pill = (cls) => {
  const key = RESULT[cls] ? cls : 'unknown';
  return `<span class="pill c-${key}"><span class="dot" aria-hidden="true"></span>${esc(RESULT[key].label)}</span>`;
};
const sampleNotice = `<div class="notice" role="note"><span aria-hidden="true">🧪</span><div><b>Sample mode: fictional data</b>These 30 homes and addresses are made up for the demo. Nothing here describes a real home.</div></div>`;

// ---------- Screens ----------
async function screenCheck() {
  setTab('check');
  if (!records && !localStorageFlag()) {
    render(`
      <h1>Check a home's water line</h1>
      <p class="lead-text">Look up a home's service line record, see all three pipe parts, and save the result to your phone.</p>
      ${sampleNotice}
      <div class="card">
        <h2 style="margin-top:0">Start with sample records</h2>
        <p>Load 30 fictional sample homes to try the app. No account and no real data.</p>
        <button class="btn btn-primary btn-block" id="load">Load sample records</button>
        <div id="loadmsg" aria-live="polite"></div>
      </div>`, 'Check a home');
    document.getElementById('load').addEventListener('click', () => loadAndShow());
    return;
  }
  if (!records) return loadAndShow();
  showList('');
}
function localStorageFlag() {
  try { return localStorage.getItem(LOADED_KEY) === '1'; } catch { return false; }
}
async function loadAndShow(afterLoad = () => showList('')) {
  const btn = document.getElementById('load');
  const msg = document.getElementById('loadmsg');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Loading…'; }
  else render(`<h1>Check a home's water line</h1><p class="lead-text" aria-live="polite"><span class="spinner" aria-hidden="true"></span> Loading sample records…</p>`, 'Loading');
  try {
    await loadSampleRecords();
    toast(`Loaded ${records.length} sample homes`);
    afterLoad();
  } catch (err) {
    const html = `<div class="error" role="alert"><b>Couldn't load the sample records</b>${esc(err.message)}. Check your connection and try again.</div>
      <button class="btn btn-primary btn-block" id="retry">Try again</button>`;
    if (msg) { msg.innerHTML = html; btn.disabled = false; btn.textContent = 'Load sample records'; }
    else $main.insertAdjacentHTML('beforeend', html);
    document.getElementById('retry').addEventListener('click', () => loadAndShow(afterLoad));
  }
}
function showList(query) {
  render(`
    <h1>Check a home's water line</h1>
    ${sampleNotice}
    <label for="q">Search a sample address</label>
    <input id="q" class="field" type="search" inputmode="search" autocomplete="off" placeholder="e.g. 1200 W Sample St" value="${esc(query)}" aria-describedby="qhint">
    <p class="hint" id="qhint">Or pick a home from the list. Each one shows its overall status.</p>
    <p class="sr" id="count" aria-live="polite"></p>
    <ul class="list" id="results" aria-label="Sample homes"></ul>`, 'Check a home');
  const q = document.getElementById('q');
  const draw = () => {
    const n = norm(q.value);
    const hits = records.filter((r) => !n || norm(`${r.address} ${r.area ?? ''} ${r.id}`).includes(n));
    document.getElementById('count').textContent = `${hits.length} homes found`;
    document.getElementById('results').innerHTML = hits.length ? hits.map((r) => `
      <li><a href="#/home/${encodeURIComponent(r.id)}">
        <span class="grow"><span class="addr">${esc(r.address)}</span><span class="sub">${esc(r.area ?? 'Area not recorded')} · ${esc(r.id)}${r.flags.length ? ` · ${r.flags.length} note${r.flags.length > 1 ? 's' : ''}` : ''}</span></span>
        ${pill(r.classification)}
      </a></li>`).join('') : `<li class="empty"><div class="big" aria-hidden="true">🔎</div>No sample home matches "${esc(q.value)}". Try the <a href="#/pipe">pipe test</a> instead.</li>`;
  };
  q.addEventListener('input', draw);
  draw();
}

function screenHome(id) {
  setTab('check');
  if (!records) {
    const expectedHash = `#/home/${encodeURIComponent(id)}`;
    loadAndShow(() => {
      if (records && (location.hash === expectedHash || location.hash === `#/home/${id}`)) screenHome(id);
    });
    return;
  }
  const r = records.find((x) => x.id === id);
  if (!r) {
    render(`<a class="back" href="#/check">← All sample homes</a><div class="error" role="alert"><b>Record not found</b>There's no sample record "${esc(id)}".</div>`, 'Not found');
    return;
  }
  const info = RESULT[r.classification];
  const partsHtml = Object.entries(r.parts).map(([k, p]) => `
    <div class="part"><div><small>${partName(k)}</small><strong class="c-${PART_COLOR[p.value] ?? 'not_lead'}"><span class="dot" aria-hidden="true"></span>${esc(PART_LABEL[p.value])}</strong>${p.note ? `<span class="meta">${esc(p.note)}</span>` : ''}</div></div>`).join('');
  const flagsHtml = r.flags.length ? `<h2>Data notes</h2><ul class="flags">${r.flags.map((f) => `<li><b>${esc(flagTitle(f.code))}</b>${esc(f.text)}${f.links ? ` ${f.links.map((l) => `<a href="#/home/${encodeURIComponent(l)}">Open ${esc(l)}</a>`).join(' ')}` : ''}</li>`).join('')}</ul>` : '';
  render(`
    <a class="back" href="#/check">← All sample homes</a>
    <div class="result-head c-${r.classification}">
      <p class="meta" style="margin:0">Sample record ${esc(r.id)}</p>
      <h1><span aria-hidden="true">${info.icon}</span> ${esc(info.title)}</h1>
      <p style="margin:0;font-weight:700">${esc(r.address)}</p>
    </div>
    <p>${esc(info.text)}</p>
    <h2>The three parts of this line</h2>
    <div class="parts">${partsHtml}</div>
    <div class="facts">
      <div class="fact"><small>Record date</small>${r.date ? esc(fmtDate(r.date)) : 'Unknown'}</div>
      <div class="fact"><small>Year built</small>${r.year_built ?? 'Unknown'}</div>
      <div class="fact"><small>Area</small>${esc(r.area ?? 'Not recorded')}</div>
      <div class="fact"><small>Source</small>Sample data (fictional)</div>
    </div>
    ${flagsHtml}
    ${adviceHtml(r.classification)}
    <section class="card savebox" aria-labelledby="savehead">
      <h2 id="savehead" style="margin-top:0">Save this check</h2>
      <label for="note">Note (optional)</label>
      <textarea id="note" class="field" maxlength="280" placeholder="e.g. Ask landlord about the basement pipe"></textarea>
      <div id="savemsg" aria-live="assertive"></div>
      <button class="btn btn-primary btn-block" id="save" style="margin-top:10px">Save to My checks</button>
    </section>`, r.address);
  wireSave(() => ({
    id: newId(), kind: 'record', saved_at: new Date().toISOString(), record_id: r.id, address: r.address,
    result: r.classification, parts: Object.fromEntries(Object.entries(r.parts).map(([k, p]) => [k, p.value])),
    flags: [...new Set(r.flags.map((f) => f.code))], record_date: r.date, note: document.getElementById('note').value.trim(), sample: true
  }));
}
const flagTitle = (code) => ({missing: 'Missing data', unrecognized: 'Unrecognized value', conflict: 'Record conflict', duplicate: 'Possible duplicate', outdated: 'May be outdated', date_unknown: 'Date unknown'}[code] || 'Note');

function adviceHtml(cls) {
  if (cls === 'not_lead' || cls === 'likely_copper') {
    return `<div class="card advice"><b>What to do</b><ul><li>Older faucets and solder can still add lead. A water test is the only way to know.</li></ul></div>`;
  }
  return `<div class="card advice"><b>What to do now</b><ul>
    <li>Use a filter certified to NSF/ANSI 53 for lead for drinking and cooking.</li>
    <li>Use cold water only for drinking, cooking and baby formula.</li>
    <li>Ask your water utility for a lead test and about replacement programs.</li>
  </ul><p class="meta" style="margin:8px 0 0">This app is not a water test and not medical advice.</p></div>`;
}

// Save with honest feedback: success only after the data is really stored; on failure keep the draft and offer a retry.
function wireSave(buildCheck) {
  const btn = document.getElementById('save');
  const msg = document.getElementById('savemsg');
  const attempt = () => {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Saving…';
    const check = buildCheck();
    setTimeout(() => {
      try {
        if (!storageAvailable() && !demo.failNextSaves) throw new Error('This browser is blocking storage (for example, a private window).');
        saveCheck(check);
        msg.innerHTML = `<div class="success"><b>Saved to My checks</b>${esc(fmtSaved(check.saved_at))}. <a href="#/saved/${encodeURIComponent(check.id)}">Open it</a></div>`;
        btn.textContent = 'Saved';
        toast('Saved to My checks');
      } catch (err) {
        msg.innerHTML = `<div class="error" role="alert"><b>Not saved</b>${esc(err.message)} Your check and note are still here.</div>`;
        btn.disabled = false;
        btn.textContent = 'Try saving again';
      }
    }, 250);
  };
  btn.addEventListener('click', attempt);
}

function screenPipe() {
  setTab('pipe');
  render(`
    <h1>Pipe test</h1>
    <p class="lead-text">Home not on record? Find the pipe where water enters the home (usually in the basement near the meter) and answer two questions.</p>
    <form id="pipe" novalidate>
      <label for="paddr">Address (optional)</label>
      <input id="paddr" class="field" autocomplete="off" placeholder="Leave blank if you prefer" maxlength="120">
      <p class="hint">Stays on this phone only.</p>
      <fieldset style="margin-top:14px">
        <legend>1. Gently scratch the pipe with a coin. What colour is the scratch?</legend>
        <div class="choices">
          <label class="choice"><input type="radio" name="scratch" value="silver"><span><i class="sw" style="background:linear-gradient(135deg,#fff,#b9c2cc)" aria-hidden="true"></i>Shiny silver</span></label>
          <label class="choice"><input type="radio" name="scratch" value="copper"><span><i class="sw" style="background:linear-gradient(135deg,#f3b27a,#b5652b)" aria-hidden="true"></i>Penny colour</span></label>
          <label class="choice"><input type="radio" name="scratch" value="gray"><span><i class="sw" style="background:#6d747c" aria-hidden="true"></i>Dull gray, stays dull</span></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>2. Does a fridge magnet stick to it?</legend>
        <div class="choices">
          <label class="choice"><input type="radio" name="magnet" value="yes"><span>Yes, it sticks</span></label>
          <label class="choice"><input type="radio" name="magnet" value="no"><span>No, it doesn't</span></label>
        </div>
      </fieldset>
      <div id="formmsg" aria-live="assertive"></div>
      <button class="btn btn-primary btn-block" type="submit">See my result</button>
    </form>
    <div id="pipe-result"></div>`, 'Pipe test');
  document.getElementById('pipe').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const scratch = f.scratch.value, magnet = f.magnet.value;
    const formmsg = document.getElementById('formmsg');
    if (!scratch || !magnet) {
      formmsg.innerHTML = `<div class="error" role="alert"><b>Answer both questions</b>${!scratch ? 'Pick a scratch colour. ' : ''}${!magnet ? 'Say whether a magnet sticks.' : ''}</div>`;
      (!scratch ? f.querySelector('input[name=scratch]') : f.querySelector('input[name=magnet]')).focus();
      return;
    }
    formmsg.innerHTML = '';
    const result = magnet === 'yes' ? 'likely_galvanized' : scratch === 'copper' ? 'likely_copper' : scratch === 'silver' ? 'likely_lead' : 'not_sure';
    const info = RESULT[result];
    const out = document.getElementById('pipe-result');
    out.innerHTML = `
      <div class="card" style="margin-top:14px">
        <div class="result-head c-${result}"><h1 tabindex="-1" id="pres"><span aria-hidden="true">${info.icon}</span> ${esc(info.title)}</h1></div>
        <p>${esc(info.text)}</p>
        <p class="meta">A home test is a first check, not proof. A plumber or your water utility can confirm.</p>
      </div>
      ${adviceHtml(result)}
      <section class="card savebox" aria-labelledby="savehead">
        <h2 id="savehead" style="margin-top:0">Save this result</h2>
        <label for="note">Note (optional)</label>
        <textarea id="note" class="field" maxlength="280" placeholder="e.g. Pipe is behind the water heater"></textarea>
        <div id="savemsg" aria-live="assertive"></div>
        <button class="btn btn-primary btn-block" id="save" style="margin-top:10px">Save to My checks</button>
      </section>`;
    document.getElementById('pres').focus();
    wireSave(() => {
      const addr = document.getElementById('paddr').value.trim();
      return {
        id: newId(), kind: 'pipe_test', saved_at: new Date().toISOString(), record_id: null, address: addr || null,
        result, answers: {scratch, magnet}, flags: [], note: document.getElementById('note').value.trim(), sample: true
      };
    });
  });
}

function screenSaved() {
  setTab('saved');
  const {ok, checks} = readChecks();
  if (!ok) {
    render(`<h1>My checks</h1><div class="error" role="alert"><b>Couldn't read your saved checks</b>The saved data on this phone is unreadable. Nothing was deleted.</div>`, 'My checks');
    return;
  }
  render(`
    <h1>My checks</h1>
    <p class="lead-text">Saved on this phone only. ${checks.length} saved.</p>
    ${checks.length ? `<ul class="list">${checks.map((c) => `
      <li><a href="#/saved/${encodeURIComponent(c.id)}">
        <span class="grow"><span class="addr">${esc(c.address || 'No address given')}</span>
        <span class="sub">${c.kind === 'record' ? `Record ${esc(c.record_id)}` : 'Pipe test'} · ${esc(fmtSaved(c.saved_at))}</span></span>
        ${pill(c.result)}
      </a></li>`).join('')}</ul>` : `<div class="empty"><div class="big" aria-hidden="true">🗂️</div><p>No saved checks yet.</p><a class="btn btn-primary" href="#/check">Check a home</a></div>`}`, 'My checks');
}

function screenSavedOne(id) {
  setTab('saved');
  const {checks} = readChecks();
  const c = checks.find((x) => x.id === id);
  if (!c) {
    render(`<a class="back" href="#/saved">← My checks</a><div class="error" role="alert"><b>Saved check not found</b>It may have been deleted.</div>`, 'Not found');
    return;
  }
  const info = RESULT[c.result] || RESULT.unknown;
  const parts = c.parts ? `<h2>Parts at the time of saving</h2><div class="parts">${Object.entries(c.parts).map(([k, v]) => `<div class="part"><div><small>${partName(k)}</small><strong>${esc(PART_LABEL[v] || v)}</strong></div></div>`).join('')}</div>` : '';
  const answers = c.answers ? `<h2>Your answers</h2><div class="facts"><div class="fact"><small>Scratch colour</small>${esc({silver: 'Shiny silver', copper: 'Penny colour', gray: 'Dull gray'}[c.answers.scratch] || c.answers.scratch || 'Unknown')}</div><div class="fact"><small>Magnet</small>${c.answers.magnet === 'yes' ? 'Sticks' : 'Doesn\'t stick'}</div></div>` : '';
  render(`
    <a class="back" href="#/saved">← My checks</a>
    <div class="result-head c-${c.result}">
      <p class="meta" style="margin:0">${c.kind === 'record' ? `Saved lookup of sample record ${esc(c.record_id)}` : 'Saved pipe test'}</p>
      <h1><span aria-hidden="true">${info.icon}</span> ${esc(info.title)}</h1>
      <p style="margin:0;font-weight:700">${esc(c.address || 'No address given')}</p>
    </div>
    <div class="facts">
      <div class="fact"><small>Saved</small>${esc(fmtSaved(c.saved_at))}</div>
      <div class="fact"><small>Data</small>${c.sample ? 'Sample (fictional)' : 'Unknown'}</div>
      ${c.record_date !== undefined ? `<div class="fact"><small>Record date</small>${c.record_date ? esc(fmtDate(c.record_date)) : 'Unknown'}</div>` : ''}
      ${c.flags?.length ? `<div class="fact"><small>Data notes</small>${c.flags.map((f) => esc(flagTitle(f))).join(', ')}</div>` : ''}
    </div>
    ${parts}${answers}
    ${c.note ? `<h2>Your note</h2><div class="card">${esc(c.note)}</div>` : ''}
    <div class="row" style="margin-top:14px">
      ${c.record_id ? `<a class="btn btn-ghost" href="#/home/${encodeURIComponent(c.record_id)}">Open the record</a>` : ''}
      <button class="btn btn-danger" id="del">Delete this check</button>
    </div>
    <div id="delmsg" aria-live="assertive"></div>`, 'Saved check');
  document.getElementById('del').addEventListener('click', () => {
    if (!confirm('Delete this saved check from this phone?')) return;
    try {
      deleteCheck(c.id);
      toast('Deleted');
      location.hash = '#/saved';
    } catch (err) {
      document.getElementById('delmsg').innerHTML = `<div class="error" role="alert"><b>Not deleted</b>${esc(err.message)}</div>`;
    }
  });
}

function screenAbout() {
  setTab('about');
  render(`
    <h1>About this app</h1>
    <div class="card">
      <p style="margin-top:0"><b>TapTruth</b> helps people find out whether a lead pipe brings water into a home, and what to do about it. It supports <b>UN SDG target 6.1</b>: safe and affordable drinking water for all.</p>
      <p>This mobile app runs in <b>sample mode</b>: 30 fictional homes, no accounts, no real or private data. Results you save stay on this phone.</p>
      <a class="btn btn-ghost btn-block" href="${WEBSITE}" rel="noopener">Visit the TapTruth website</a>
    </div>
    <h2>What this app will not do</h2>
    <div class="card"><ul style="margin:0;padding-left:20px">
      <li>It is not a water test and can't tell you how much lead is in your water.</li>
      <li>It is not medical advice. Talk to a doctor about blood lead testing.</li>
      <li>It is not an official city record. Sample data is fictional.</li>
      <li>It never fills in unknown data with a guess. Unknown stays unknown.</li>
    </ul></div>
    <h2>Test tools</h2>
    <div class="card">
      <div class="switch"><div><span class="label" id="fail-label">Make saving fail</span><p class="hint" id="fail-hint">For testing: the next saves will fail so you can see the error and retry.</p></div>
        <input type="checkbox" id="fail" role="switch" aria-labelledby="fail-label" aria-describedby="fail-hint" ${demo.failNextSaves ? 'checked' : ''}></div>
      <div class="switch"><div><span class="label">Reset the app</span><p class="hint">Deletes all saved checks on this phone and unloads the sample records.</p></div>
        <button class="btn btn-danger" id="reset">Reset</button></div>
    </div>
    <h2>Data</h2>
    <div class="card">
      <p style="margin-top:0">Sample dataset: <b>${esc(dataset?.version ?? '1.0.0')}</b>, 30 fictional records. Fields, allowed values and the rules for missing, duplicate and outdated records are in the <a href="DATA-DICTIONARY.md">data dictionary</a>.</p>
      <p class="meta" style="margin:0">Times are shown in Chicago time (CT). Language: English. App version 1.0.0.</p>
    </div>`, 'About');
  document.getElementById('fail').addEventListener('change', (e) => {
    demo.failNextSaves = e.target.checked;
    toast(demo.failNextSaves ? 'Saving will now fail (test mode)' : 'Saving works normally again');
  });
  document.getElementById('reset').addEventListener('click', () => {
    if (!confirm('Delete all saved checks on this phone and unload the sample records?')) return;
    try {
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(LOADED_KEY);
    } catch { /* nothing stored */ }
    records = null;
    toast('App reset');
    location.hash = '#/check';
  });
}

// ---------- Router ----------
function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}
function route() {
  const [, screen, arg] = (location.hash || '#/check').split('/');
  const id = arg ? safeDecode(arg) : null;
  if (screen === 'home' && id) return screenHome(id);
  if (screen === 'pipe') return screenPipe();
  if (screen === 'saved' && id) return screenSavedOne(id);
  if (screen === 'saved') return screenSaved();
  if (screen === 'about') return screenAbout();
  return screenCheck();
}
window.addEventListener('hashchange', route);

// ---------- Connection status and offline support ----------
const net = document.getElementById('net');
const updateNet = () => { net.hidden = navigator.onLine; };
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);
updateNet();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* app still works online */ });
}

route();
