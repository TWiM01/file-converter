import { ACCEPT, MIME, kindOf, targetsFor } from './formats.js';

// Heavy code is loaded only when it's first needed, so the page opens fast.
const loadZip = () => import('jszip').then((m) => m.default);
const loadEngine = () => import('./engine.js');
const loadPdf = () => import('./pdf-tools.js');

const $ = (s) => document.querySelector(s);
const drop = $('#drop');
const picker = $('#picker');
const queueEl = $('#queue');
const allTarget = $('#all-target');
const engineEl = $('#engine');

picker.accept = ACCEPT;

/** @type {{id:number,file:File,target:string,status:string,detail:string,result?:{name:string,blob:Blob},el:HTMLElement}[]} */
let items = [];
let nextId = 1;
let busy = false;

// ---------- service worker (serves the engine and isolation headers) ----------

const swReady = (async () => {
  if (!('serviceWorker' in navigator)) return false;
  await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  }
  // Hosts that can't send isolation headers get them from the service worker,
  // which only applies after a reload.
  if (!crossOriginIsolated && !sessionStorage.getItem('coi-reloaded')) {
    sessionStorage.setItem('coi-reloaded', '1');
    location.reload();
    return new Promise(() => {});
  }
  return true;
})().catch((e) => {
  console.error(e);
  return false;
});

navigator.serviceWorker?.addEventListener('message', (e) => {
  const m = e.data;
  if (m?.type === 'engine-progress') {
    const pct = Math.floor((100 * m.loaded) / m.total);
    if (engineEl.dataset.state !== 'ready') showEngine(`Downloading the converter engine, one time only: ${pct}% (${mb(m.loaded)} of ${mb(m.total)})`, m.loaded / m.total);
  }
});

function mb(n) {
  return (n / 1e6).toFixed(0) + ' MB';
}

function showEngine(text, fraction, { error = false } = {}) {
  engineEl.hidden = false;
  engineEl.classList.toggle('error', error);
  engineEl.querySelector('.engine-text').textContent = text;
  const bar = engineEl.querySelector('progress');
  bar.hidden = error;
  if (fraction == null) bar.removeAttribute('value');
  else bar.value = fraction;
  engineEl.querySelector('.retry').hidden = !error;
}

let enginePromise = null;

// Starts loading the Office engine. Called as soon as an Office file is added,
// so the download overlaps with the user choosing formats.
function ensureEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const ok = await swReady;
      if (!ok || !crossOriginIsolated) {
        throw new Error('Your browser blocked a feature the Office converter needs. Try the latest Chrome, Edge or Firefox, and avoid private browsing.');
      }
      const { startEngine, engineReady } = await loadEngine();
      if (engineReady()) return;
      engineEl.dataset.state = 'loading';
      showEngine('Getting the converter engine ready…', null);
      await startEngine();
      engineEl.dataset.state = 'ready';
      engineEl.hidden = true;
    })().catch((e) => {
      enginePromise = null;
      engineEl.dataset.state = 'error';
      showEngine(e.message || String(e), 0, { error: true });
      throw e;
    });
  }
  return enginePromise;
}

engineEl.querySelector('.retry').addEventListener('click', () => {
  ensureEngine().catch(() => {});
});

// ---------- adding files ----------

drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  addFiles(e.dataTransfer.files);
});
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') picker.click();
});
picker.addEventListener('change', () => {
  addFiles(picker.files);
  picker.value = '';
});

function addFiles(fileList) {
  for (const file of fileList) {
    const targets = targetsFor(file.name);
    const item = { id: nextId++, file, target: targets[0]?.[0] || '', status: targets.length ? 'ready' : 'unsupported', detail: '' };
    if (!targets.length) item.detail = 'This file type is not supported yet.';
    item.el = renderItem(item);
    queueEl.append(item.el);
    items.push(item);
  }
  refresh();
  if (items.some((i) => ['document', 'spreadsheet', 'presentation'].includes(kindOf(i.file.name)))) ensureEngine().catch(() => {});
}

function renderItem(item) {
  const li = document.createElement('li');
  li.className = 'item';
  li.innerHTML = `
    <div class="name"></div>
    <div class="meta"></div>
    <select class="target"></select>
    <div class="status"></div>
    <div class="actions"><a class="download" hidden>Download</a><button class="remove ghost" title="Remove">✕</button></div>`;
  li.querySelector('.name').textContent = item.file.name;
  li.querySelector('.meta').textContent = `${kindOf(item.file.name) || 'unknown'} · ${size(item.file.size)}`;
  const sel = li.querySelector('.target');
  for (const [v, label] of targetsFor(item.file.name)) sel.append(new Option(label, v));
  sel.value = item.target;
  sel.disabled = !item.target;
  sel.addEventListener('change', () => {
    item.target = sel.value;
    if (item.status === 'done' || item.status === 'error') setStatus(item, 'ready', '');
  });
  li.querySelector('.remove').addEventListener('click', () => {
    if (item.status === 'working') return;
    li.remove();
    items = items.filter((i) => i !== item);
    refresh();
  });
  updateItem(item, li);
  return li;
}

function size(n) {
  return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
}

function setStatus(item, status, detail) {
  item.status = status;
  item.detail = detail;
  updateItem(item, item.el);
  refresh();
}

function updateItem(item, li) {
  li.dataset.status = item.status;
  const labels = { ready: 'Ready', queued: 'Waiting…', working: 'Converting…', done: 'Done', error: 'Failed', unsupported: 'Not supported' };
  li.querySelector('.status').textContent = item.detail || labels[item.status];
  const a = li.querySelector('.download');
  if (item.result) {
    a.hidden = false;
    a.download = item.result.name;
    if (a.href) URL.revokeObjectURL(a.href);
    a.href = URL.createObjectURL(item.result.blob);
  } else {
    a.hidden = true;
  }
}

function refresh() {
  $('#queue-section').hidden = items.length === 0;
  // "Convert all to" offers only formats that every file supports.
  const lists = items.filter((i) => !i.combined && i.status !== 'unsupported').map((i) => targetsFor(i.file.name));
  const common = lists.length ? lists[0].filter(([v]) => lists.every((l) => l.some(([w]) => w === v))) : [];
  const prev = allTarget.value;
  allTarget.replaceChildren(new Option('Choose…', ''), ...common.map(([v, l]) => new Option(l, v)));
  allTarget.value = common.some(([v]) => v === prev) ? prev : '';
  allTarget.disabled = busy || !common.length;

  const runnable = items.some((i) => !i.combined && (i.status === 'ready' || i.status === 'error'));
  $('#convert').disabled = busy || !runnable;
  const combinable = items.filter((i) => !i.combined && /^(pdf|image)$/.test(kindOf(i.file.name) || ''));
  $('#combine').hidden = combinable.length < 2;
  $('#combine').disabled = busy;
  $('#download-all').disabled = busy || items.filter((i) => i.result).length < 2;
  $('#clear').disabled = busy;
  for (const i of items) i.el.querySelector('.target').disabled = busy || !i.target;
}

allTarget.addEventListener('change', () => {
  if (!allTarget.value) return;
  for (const i of items) {
    if (i.combined || i.status === 'unsupported' || i.status === 'working') continue;
    i.target = allTarget.value;
    i.el.querySelector('.target').value = i.target;
    if (i.status === 'done' || i.status === 'error') setStatus(i, 'ready', '');
  }
});

$('#clear').addEventListener('click', () => {
  items.forEach((i) => i.el.remove());
  items = [];
  refresh();
});

// ---------- converting ----------

$('#convert').addEventListener('click', async () => {
  const todo = items.filter((i) => !i.combined && (i.status === 'ready' || i.status === 'error'));
  if (!todo.length) return;
  busy = true;
  todo.forEach((i) => setStatus(i, 'queued', ''));
  // One at a time: large Office files need most of the browser's memory.
  for (const item of todo) {
    if (!items.includes(item)) continue;
    const started = performance.now();
    setStatus(item, 'working', '');
    try {
      item.result = await convertOne(item, (d) => setStatus(item, 'working', d));
      const secs = ((performance.now() - started) / 1000).toFixed(1);
      setStatus(item, 'done', `Done in ${secs} s · ${size(item.result.blob.size)}`);
    } catch (e) {
      console.error(e);
      item.result = undefined;
      setStatus(item, 'error', e.message || String(e));
    }
  }
  busy = false;
  refresh();
});

async function convertOne(item, report) {
  const { file, target } = item;
  const kind = kindOf(file.name);
  const stem = file.name.replace(/\.[^.]+$/, '');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { imageToPdf, pdfToImages, pdfToText, splitPdf } = await loadPdf();
  const zipOf = async (files) => {
    report('Packing zip…');
    const JSZip = await loadZip();
    const zip = new JSZip();
    for (const [name, data] of files) zip.file(name, data);
    return zip.generateAsync({ type: 'blob', compression: 'STORE' });
  };
  const pad = (i, n) => String(i).padStart(String(n).length, '0');

  if (kind === 'image') {
    return { name: stem + '.pdf', blob: new Blob([await imageToPdf(file.name, bytes)], { type: MIME.pdf }) };
  }
  if (kind === 'pdf') {
    if (target === 'txt') {
      const txt = await pdfToText(bytes, (i, n) => report(`Reading page ${i} of ${n}`));
      return { name: stem + '.txt', blob: new Blob([txt], { type: MIME.txt }) };
    }
    if (target === 'split') {
      const pages = await splitPdf(bytes, (i, n) => report(`Page ${i} of ${n}`));
      return { name: stem + '-pages.zip', blob: await zipOf(pages.map((p, i) => [`${stem}-page-${pad(i + 1, pages.length)}.pdf`, p])) };
    }
    if (target === 'images') {
      const imgs = await pdfToImages(bytes, (i, n) => report(`Rendering page ${i} of ${n}`));
      return { name: stem + '-images.zip', blob: await zipOf(imgs.map((p, i) => [`${stem}-${pad(i + 1, imgs.length)}.png`, p])) };
    }
  }

  // Office documents go through LibreOffice.
  await ensureEngine();
  const { officeConvert } = await loadEngine();
  report('Converting…');
  if (target === 'images') {
    const pdf = await officeConvert(bytes, file.name, 'pdf');
    const imgs = await pdfToImages(pdf, (i, n) => report(`Rendering page ${i} of ${n}`));
    return { name: stem + '-images.zip', blob: await zipOf(imgs.map((p, i) => [`${stem}-${pad(i + 1, imgs.length)}.png`, p])) };
  }
  const out = await officeConvert(bytes, file.name, target);
  return { name: `${stem}.${target}`, blob: new Blob([out], { type: MIME[target] || 'application/octet-stream' }) };
}

$('#combine').addEventListener('click', async () => {
  const parts = items.filter((i) => !i.combined && /^(pdf|image)$/.test(kindOf(i.file.name) || ''));
  busy = true;
  refresh();
  const item = { id: nextId++, combined: true, file: new File([], 'combined.pdf'), target: '', status: 'working', detail: 'Combining…' };
  item.el = renderItem(item);
  item.el.querySelector('.meta').textContent = `${parts.length} files`;
  queueEl.append(item.el);
  items.push(item);
  try {
    const files = await Promise.all(parts.map(async (p) => ({ name: p.file.name, bytes: new Uint8Array(await p.file.arrayBuffer()) })));
    const { combineToPdf } = await loadPdf();
    const pdf = await combineToPdf(files, (i, n) => setStatus(item, 'working', `Adding file ${i} of ${n}`));
    item.result = { name: 'combined.pdf', blob: new Blob([pdf], { type: MIME.pdf }) };
    setStatus(item, 'done', `Done · ${size(pdf.length)}`);
  } catch (e) {
    setStatus(item, 'error', 'Could not combine: ' + (e.message || e));
  }
  busy = false;
  refresh();
});

$('#download-all').addEventListener('click', async () => {
  const done = items.filter((i) => i.result);
  const JSZip = await loadZip();
  const zip = new JSZip();
  const used = new Set();
  for (const i of done) {
    let name = i.result.name;
    for (let n = 2; used.has(name); n++) name = i.result.name.replace(/(\.[^.]+)?$/, `-${n}$1`);
    used.add(name);
    zip.file(name, i.result.blob);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'converted-files.zip' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
});

// Expose a tiny hook for automated tests.
window.__fc = { items: () => items, addFiles };
