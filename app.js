// IndexedDB + SM-2 + Importer
const DB_NAME = 'lv_roots_db';
const DB_VER = 1;
let db;

function openDB(){
  return new Promise((resolve, reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e)=>{
      const d = e.target.result;
      const card = d.createObjectStore('card', {keyPath:'id', autoIncrement:true});
      card.createIndex('due', 'due');
      card.createIndex('front', 'front', { unique:false });
      card.createIndex('root', 'root', { unique:false });
      d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = ()=>{ db = req.result; resolve(db); };
    req.onerror = ()=>reject(req.error);
  });
}

function addCards(rows){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['card'], 'readwrite');
    const store = tx.objectStore('card');
    let c = 0;
    rows.forEach(r=>{
      const rec = {
        front: (r.front || r.lemma || '').trim(),
        back: (r.back || r.meaning || '').trim(),
        pos: (r.pos || '').trim(),
        root: (r.root || '').trim(),
        ef: 2.5, interval: 0, reps: 0,
        due: Date.now(), created: Date.now(), updated: Date.now()
      };
      if (!rec.front || !rec.back) return;
      store.add(rec); c++;
    });
    tx.oncomplete = ()=>resolve(c);
    tx.onerror = ()=>reject(tx.error);
  });
}

function queryCards({q='', pos='', limit=500}){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['card'], 'readonly');
    const store = tx.objectStore('card');
    const out = [];
    store.openCursor().onsuccess = (e)=>{
      const cur = e.target.result;
      if (!cur) { resolve(out.slice(0, limit)); return; }
      const r = cur.value;
      const matchesQ = !q || r.front.toLowerCase().includes(q) || r.back.toLowerCase().includes(q) || (r.root||'').toLowerCase().includes(q);
      const matchesPos = !pos || r.pos === pos;
      if (matchesQ && matchesPos) out.push(r);
      cur.continue();
    };
    tx.onerror = ()=>reject(tx.error);
  });
}

function nextDue(){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['card'], 'readonly');
    const idx = tx.objectStore('card').index('due');
    const now = Date.now();
    const req = idx.openCursor(IDBKeyRange.upperBound(now));
    req.onsuccess = (e)=>{
      const cur = e.target.result;
      if (cur){ resolve(cur.value); } else {
        // fallback: any with reps=0 (new)
        const tx2 = db.transaction(['card'], 'readonly');
        tx2.objectStore('card').openCursor().onsuccess = (ev)=>{
          const c = ev.target.result;
          if (!c){ resolve(null); return; }
          if (c.value.reps === 0){ resolve(c.value); return; }
          c.continue();
        };
      }
    };
    req.onerror = ()=>reject(req.error);
  });
}

function updateCard(c){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['card'], 'readwrite');
    const store = tx.objectStore('card');
    store.put(c);
    tx.oncomplete = ()=>resolve();
    tx.onerror = ()=>reject(tx.error);
  });
}

function grade(card, grade){
  const q = Math.max(0, Math.min(5, +grade||0));
  let { reps, interval, ef } = card;
  if (q < 3){
    reps = 0; interval = 1;
  } else {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 6;
    else interval = Math.round(interval * ef);
    reps += 1;
    ef = Math.max(1.3, ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  }
  const due = Date.now() + interval * 86400000;
  card.reps = reps; card.interval = interval; card.ef = ef; card.due = due; card.updated = Date.now();
  return updateCard(card);
}

function countStats(){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['card'], 'readonly');
    const store = tx.objectStore('card');
    let total = 0, due = 0;
    const now = Date.now();
    store.openCursor().onsuccess = (e)=>{
      const cur = e.target.result;
      if (!cur){ resolve({total, due}); return; }
      const r = cur.value; total++; if (r.due <= now) due++;
      cur.continue();
    };
  });
}

function resetDB(){
  return new Promise((resolve,reject)=>{
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = ()=>resolve();
    req.onerror = ()=>reject(req.error);
  });
}

// CSV/NDJSON import helpers
function parseCSV(text, onRow){
  const lines = text.replace(/\r/g,'').split('\n');
  const header = (lines.shift()||'').split(',').map(h=>h.trim());
  let count = 0;
  for (const line of lines){
    if (!line) continue;
    const cols = csvSplit(line);
    const obj = {};
    header.forEach((h,i)=> obj[h] = (cols[i]||'').trim());
    onRow(obj); count++;
  }
  return count;
}
function csvSplit(line){
  const out=[]; let cur=''; let q=false;
  for (let i=0;i<line.length;i++){
    const ch=line[i];
    if (ch === '"'){ if (q && line[i+1] === '"'){cur+='"'; i++;} else q=!q; }
    else if (ch === ',' && !q){ out.push(cur); cur=''; }
    else cur += ch;
  }
  out.push(cur); return out;
}

function importCSVFile(file, progressEl){
  return new Promise(async (resolve,reject)=>{
    const text = await file.text();
    const rows = [];
    let processed = 0;
    progressEl.style.display = 'block'; progressEl.value = 0;
    const total = text.split('\n').filter(Boolean).length;
    parseCSV(text, (obj)=>{
      rows.push(obj);
      processed++;
      if (processed % 1000 === 0){
        progressEl.value = Math.floor(processed/total*100);
      }
    });
    const added = await addCards(rows);
    progressEl.value = 100;
    setTimeout(()=>progressEl.style.display='none', 600);
    resolve(added);
  });
}

function importNDJSONFile(file, progressEl){
  return new Promise(async (resolve,reject)=>{
    const text = await file.text();
    const lines = text.split('\n').filter(Boolean);
    progressEl.style.display = 'block'; progressEl.value = 0;
    let batch = [], added = 0;
    for (let i=0;i<lines.length;i++){
      try{
        const obj = JSON.parse(lines[i]);
        batch.push(obj);
        if (batch.length >= 1000){
          added += await addCards(batch); batch = [];
        }
      }catch{}
      if (i % 1000 === 0) progressEl.value = Math.floor(i/lines.length*100);
    }
    if (batch.length) added += await addCards(batch);
    progressEl.value = 100;
    setTimeout(()=>progressEl.style.display='none', 600);
    resolve(added);
  });
}

// Backup/Restore
async function backupDB(){
  const rows = await queryCards({limit: 1e12});
  const payload = { exportedAt: new Date().toISOString(), cards: rows };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'lv_roots_backup.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
}

async function restoreDB(file){
  const text = await file.text();
  const data = JSON.parse(text);
  const cards = Array.isArray(data) ? data : data.cards;
  await resetDB();
  await openDB();
  await addCards(cards);
}

// UI wiring
const tabs = document.querySelectorAll('.tab');
const btns = document.querySelectorAll('.tab-btn');
btns.forEach(b=>b.addEventListener('click',()=>{
  tabs.forEach(t=>t.classList.remove('active'));
  document.getElementById(b.dataset.tab).classList.add('active');
}));

const statsEl = document.getElementById('stats');
async function refreshStats(){
  const s = await countStats();
  statsEl.textContent = `Cards ${s.total} • Due ${s.due}`;
}

let current = null;
const frontTerm = document.getElementById('front-term');
const frontPos = document.getElementById('front-pos');
const frontRoot = document.getElementById('front-root');
const backAns = document.getElementById('back-ans');
const frontDiv = document.getElementById('front');
const backDiv = document.getElementById('back');

async function nextCard(){
  const card = await nextDue();
  current = card;
  if (!card){
    frontTerm.textContent = "Nothing due. 🎉";
    frontPos.textContent = "";
    frontRoot.textContent = "";
    document.getElementById('reveal').disabled = true;
    backDiv.classList.add('hidden');
    frontDiv.classList.remove('hidden');
    return;
  }
  document.getElementById('reveal').disabled = false;
  backDiv.classList.add('hidden');
  frontDiv.classList.remove('hidden');
  frontTerm.textContent = card.front;
  frontPos.textContent = card.pos ? `POS: ${card.pos}` : "";
  frontRoot.textContent = card.root ? `Root: ${card.root}` : "";
  backAns.textContent = card.back;
}
document.getElementById('reveal').addEventListener('click',()=>{
  frontDiv.classList.add('hidden');
  backDiv.classList.remove('hidden');
});
document.querySelectorAll('.grade').forEach(btn=>btn.addEventListener('click', async ()=>{
  if (!current) return;
  await grade(current, btn.dataset.g);
  await nextCard();
  await refreshStats();
}));

// Browse
const qEl = document.getElementById('q');
const posEl = document.getElementById('pos');
const runBtn = document.getElementById('run');
const tBody = document.querySelector('#table tbody');
async function runQuery(){
  const q = (qEl.value||'').toLowerCase();
  const rows = await queryCards({q, pos: posEl.value, limit: 1000});
  tBody.innerHTML = rows.map(r=>`<tr><td>${esc(r.front)}</td><td>${esc(r.back)}</td><td>${esc(r.pos||'')}</td><td>${esc(r.root||'')}</td><td>${fmt(r.due)}</td></tr>`).join('');
}
runBtn.addEventListener('click', runQuery);

// Import
const csvInput = document.getElementById('csv');
const importCsvBtn = document.getElementById('import-csv');
const ndjsonInput = document.getElementById('ndjson');
const importNdjsonBtn = document.getElementById('import-ndjson');
const sampleBtn = document.getElementById('load-sample');
const packInput = document.getElementById('exhaustive-pack');
const packBtn = document.getElementById('load-exhaustive');
const progressEl = document.getElementById('progress');

importCsvBtn.addEventListener('click', async ()=>{
  const f = csvInput.files?.[0]; if (!f) return alert('Choose a CSV file first.');
  const added = await importCSVFile(f, progressEl);
  alert(`Imported ${added} cards.`);
  await refreshStats(); await runQuery();
});

importNdjsonBtn.addEventListener('click', async ()=>{
  const f = ndjsonInput.files?.[0]; if (!f) return alert('Choose an NDJSON file first.');
  const added = await importNDJSONFile(f, progressEl);
  alert(`Imported ${added} cards.`);
  await refreshStats(); await runQuery();
});

sampleBtn.addEventListener('click', async ()=>{
  const rows = [
    {root:"KRĀT", front:"krāt", back:"to save; to collect", pos:"verb"},
    {root:"KRĀT", front:"uzkrāt", back:"to accumulate", pos:"verb"},
    {root:"DRAUG-", front:"draugs", back:"friend (male)", pos:"noun"},
    {root:"DRAUG-", front:"draudzene", back:"friend (female)", pos:"noun"},
    {root:"MĀJ-", front:"māja", back:"house; home", pos:"noun"},
    {root:"REDZ-", front:"redzēt", back:"to see", pos:"verb"},
    {root:"DZIRD-", front:"dzirdēt", back:"to hear", pos:"verb"},
    {root:"RUNĀ-", front:"runāt", back:"to speak", pos:"verb"}
  ];
  const added = await addCards(rows);
  alert(`Added ${added} sample rows.`);
  await refreshStats(); await runQuery();
});

packBtn.addEventListener('click', async ()=>{
  const f = packInput.files?.[0]; if (!f) return alert('Pick the Exhaustive Pack file first.');
  const ext = (f.name.split('.').pop()||'').toLowerCase();
  let added = 0;
  if (ext === 'csv') added = await importCSVFile(f, progressEl);
  else added = await importNDJSONFile(f, progressEl);
  alert(`Loaded ${added} cards from Exhaustive Pack.`);
  await refreshStats(); await runQuery();
});

// Backup/Restore
document.getElementById('backup').addEventListener('click', backupDB);
document.getElementById('restore').addEventListener('click', async ()=>{
  const f = document.getElementById('restore-file').files?.[0];
  if (!f) return alert('Choose a backup JSON first.');
  await restoreDB(f);
  await refreshStats(); await runQuery(); await nextCard();
});

document.getElementById('reset-db').addEventListener('click', async ()=>{
  if (!confirm('Reset the entire database?')) return;
  await resetDB(); await openDB(); await refreshStats(); await runQuery(); await nextCard();
});

function fmt(ts){ try{ return new Date(ts).toLocaleString(); }catch{ return ''; } }
function esc(s){ return String(s||'').replace(/[&<>"']/g, m=>({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[m])); }

(async function init(){
  await openDB();
  await refreshStats();
  await nextCard();
  await runQuery();
})();
