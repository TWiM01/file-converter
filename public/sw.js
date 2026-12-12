// Service worker with two jobs:
// 1. Serve the big engine files (soffice.wasm, soffice.data) by downloading
//    their gzipped chunks, joining and unzipping them, and caching the result
//    so later visits start instantly and work offline.
// 2. Add the cross-origin isolation headers the engine needs, for hosts that
//    cannot set response headers themselves.

const ENGINE_CACHE_PREFIX = 'engine-';
const ENGINE_FILES = ['soffice.wasm', 'soffice.data'];
const TYPES = { 'soffice.wasm': 'application/wasm', 'soffice.data': 'application/octet-stream' };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

let manifestPromise = null;
function getManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch(new URL('engine/manifest.json', self.registration.scope), { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error('manifest ' + r.status);
        return r.json();
      })
      .catch((e) => {
        manifestPromise = null;
        throw e;
      });
  }
  return manifestPromise;
}

async function broadcast(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'all' });
  for (const c of clients) c.postMessage(msg);
}

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function withIsolation(response) {
  if (response.status === 0) return response; // opaque, can't touch
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(isolationHeaders)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function serveEngineFile(name) {
  const manifest = await getManifest();
  const cacheName = ENGINE_CACHE_PREFIX + manifest.version;
  const cache = await caches.open(cacheName);
  const key = new URL('engine/' + name, self.registration.scope).href;
  const cached = await cache.match(key);
  if (cached) return cached;

  // Clean up engines from older versions.
  for (const k of await caches.keys()) if (k.startsWith(ENGINE_CACHE_PREFIX) && k !== cacheName) await caches.delete(k);

  const info = manifest.files[name];
  const totalGz = ENGINE_FILES.reduce((s, f) => s + manifest.files[f].gzSize, 0);
  let loaded = 0;

  // Start every chunk download at once (parallel is much faster on slow or
  // high-latency connections), then hand them to the unzipper in order.
  const downloads = info.chunks.map((chunk, i) => downloadChunk(chunk, info.chunkSizes?.[i], (n) => {
    loaded += n;
    progress[name] = loaded;
    reportProgress(totalGz);
  }));
  downloads.forEach((d) => d.catch(() => {})); // errors are handled below, in order

  const joined = new ReadableStream({
    async start(controller) {
      try {
        for (const d of downloads) controller.enqueue(await d);
        controller.close();
      } catch (e) {
        broadcast({ type: 'engine-error', message: String(e?.message || e) });
        controller.error(e);
      }
    },
  });

  const unzipped = joined.pipeThrough(new DecompressionStream('gzip')).getReader();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await unzipped.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        broadcast({ type: 'engine-error', message: 'unzip failed: ' + (e?.message || e) });
        controller.error(e);
      }
    },
  });
  const [forPage, forCache] = body.tee();
  const headers = { 'Content-Type': TYPES[name], 'Content-Length': String(info.size), ...isolationHeaders };
  cache.put(key, new Response(forCache, { headers })).catch(() => {});
  return new Response(forPage, { headers });
}

// Download one chunk fully, retrying network failures a few times.
async function downloadChunk(chunk, expectedSize, onBytes) {
  const url = new URL('engine/' + chunk, self.registration.scope);
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    let got = 0;
    try {
      const res = await fetch(url, { cache: attempt > 1 ? 'reload' : 'default' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        onBytes(value.length);
      }
      if (expectedSize && got !== expectedSize) throw new Error(`got ${got} bytes, expected ${expectedSize}`);
      const out = new Uint8Array(got);
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return out;
    } catch (e) {
      lastError = e;
      onBytes(-got); // take back partial progress before retrying
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw new Error(`Could not download ${chunk}: ${lastError?.message || lastError}`);
}

const progress = {};
let lastReport = 0;
function reportProgress(total) {
  const now = Date.now();
  const loaded = Object.values(progress).reduce((a, b) => a + b, 0);
  if (now - lastReport < 200 && loaded < total) return;
  lastReport = now;
  broadcast({ type: 'engine-progress', loaded, total });
}

self.addEventListener('message', async (event) => {
  if (event.data?.type === 'engine-cached?') {
    try {
      const manifest = await getManifest();
      const cache = await caches.open(ENGINE_CACHE_PREFIX + manifest.version);
      const keys = await Promise.all(
        ENGINE_FILES.map((f) => cache.match(new URL('engine/' + f, self.registration.scope).href)),
      );
      const total = ENGINE_FILES.reduce((s, f) => s + manifest.files[f].gzSize, 0);
      event.source.postMessage({ type: 'engine-cached', cached: keys.every(Boolean), total });
    } catch {
      event.source.postMessage({ type: 'engine-cached', cached: false, total: 0 });
    }
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname;
  const rel = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : null;
  const engineFile = ENGINE_FILES.find((f) => rel === 'engine/' + f);
  if (engineFile) {
    event.respondWith(serveEngineFile(engineFile));
    return;
  }
  if (event.request.cache === 'only-if-cached' && event.request.mode !== 'same-origin') return;
  event.respondWith(fetch(event.request).then(withIsolation));
});
