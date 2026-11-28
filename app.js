const COLORS = { lead: '#d64545', galvanized: '#e08a1e', unknown: '#8a94a6', copper: '#2e9e5b' };
const INFO = {
  lead: ['⚠️ Lead pipe on record', 'This address is listed with a lead service line. Use a certified filter and test your water now.'],
  galvanized: ['⚠️ Galvanized pipe (may contain lead)', 'Galvanized pipes that were downstream of lead can hold lead. Treat as risky and test your water.'],
  unknown: ['❓ Pipe material unknown', 'The city does not know yet. Use the Pipe check tab to find out and help fill the map.'],
  copper: ['✅ No lead pipe on record', 'This address is listed as copper. Inside plumbing or fixtures can still have lead, so testing is still smart.']
};

let records = [];
const map = L.map('map').setView([41.88, -87.65], 11);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);

fetch('data/service_lines.json').then(r => r.json()).then(data => {
  records = data.records;
  const list = document.getElementById('addr-list');
  records.forEach(rec => {
    rec.marker = L.circleMarker([rec.lat, rec.lng], {
      radius: 8, color: COLORS[rec.material], fillColor: COLORS[rec.material], fillOpacity: 0.8
    }).addTo(map).bindPopup(`<b>${rec.address}</b><br>${rec.material}`);
    list.insertAdjacentHTML('beforeend', `<option value="${rec.address}">`);
  });
});

const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

document.getElementById('lookup-form').addEventListener('submit', e => {
  e.preventDefault();
  const q = norm(document.getElementById('address').value);
  const out = document.getElementById('lookup-result');
  if (!q) return;
  const rec = records.find(r => norm(r.address) === q) || records.find(r => norm(r.address).includes(q));
  if (!rec) {
    out.innerHTML = `<div class="result"><h2>Not found</h2><p>No record for this address. Try the Pipe check tab.</p></div>`;
    return;
  }
  const [title, text] = INFO[rec.material];
  const oldHome = rec.year_built < 1986 ? `<p>Built in ${rec.year_built}, before the 1986 US lead pipe ban.</p>` : '';
  out.innerHTML = `<div class="result ${rec.material}"><h2>${title}</h2><p><b>${rec.address}</b></p><p>${text}</p>${oldHome}</div>`;
  map.setView([rec.lat, rec.lng], 15);
  rec.marker.openPopup();
});

document.getElementById('photo').addEventListener('change', e => {
  const f = e.target.files[0];
  if (f) document.getElementById('preview').src = URL.createObjectURL(f);
});

// Pipe check: same rule the EPA suggests (scratch + magnet test).
// Hook point: send the photo to an image model here for an AI guess.
document.getElementById('scan-form').addEventListener('submit', e => {
  e.preventDefault();
  const scratch = e.target.scratch.value, magnet = e.target.magnet.value;
  const out = document.getElementById('scan-result');
  if (!scratch || !magnet) {
    out.innerHTML = `<div class="result"><p>Answer both questions first.</p></div>`;
    return;
  }
  let type;
  if (magnet === 'yes') type = 'galvanized';
  else if (scratch === 'copper') type = 'copper';
  else if (scratch === 'silver') type = 'lead';
  else type = 'unknown';
  const msg = {
    lead: ['⚠️ Likely LEAD', 'Soft metal, shiny silver when scratched, not magnetic. Stop drinking unfiltered tap water and contact your utility.'],
    galvanized: ['⚠️ Likely GALVANIZED steel', 'Magnetic pipe. It can collect lead over time. Test your water.'],
    copper: ['✅ Likely COPPER', 'Copper pipes are safe. Fixtures and solder may still contain lead in older homes.'],
    unknown: ['❓ Not sure', 'Could be plastic or painted pipe. Ask your water utility for an inspection.']
  }[type];
  out.innerHTML = `<div class="result ${type}"><h2>${msg[0]}</h2><p>${msg[1]}</p><p><a href="#" data-goto="act">See what to do →</a></p></div>`;
});

function showTab(id) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === id));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === id));
  if (id === 'lookup') setTimeout(() => map.invalidateSize(), 50);
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
document.addEventListener('click', e => {
  if (e.target.dataset.goto) { e.preventDefault(); showTab(e.target.dataset.goto); }
});
