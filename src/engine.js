// Loads LibreOffice (WebAssembly) on demand and runs Office conversions in a
// background worker so the page stays responsive.
import { WorkerBrowserConverter } from '@matbee/libreoffice-converter/browser';

const base = import.meta.env.BASE_URL + 'engine/';
let converter = null;
let starting = null;

export function engineReady() {
  return !!converter;
}

// Starts the engine (downloading it the first time). Rejects instead of
// hanging if the download fails or makes no progress for too long.
export async function startEngine({ stallMs = 60_000 } = {}) {
  if (converter) return converter;
  if (!starting) {
    const c = new WorkerBrowserConverter({
      sofficeJs: base + 'soffice.js',
      sofficeWasm: base + 'soffice.wasm',
      sofficeData: base + 'soffice.data',
      sofficeWorkerJs: base + 'soffice.worker.js',
      browserWorkerJs: base + 'browser.worker.js',
    });
    let lastActivity = Date.now();
    let fail;
    const failed = new Promise((_, reject) => (fail = reject));
    const onMessage = (e) => {
      if (e.data?.type === 'engine-progress') lastActivity = Date.now();
      if (e.data?.type === 'engine-error') fail(new Error('The converter engine could not be downloaded. Check your connection and try again.'));
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    const watchdog = setInterval(() => {
      if (Date.now() - lastActivity > stallMs) fail(new Error('The converter engine stopped downloading. Check your connection and try again.'));
    }, 2000);
    starting = Promise.race([c.initialize().then(() => c), failed])
      .then((ready) => {
        converter = ready;
        return ready;
      })
      .catch(async (e) => {
        try {
          await c.destroy();
        } catch {
          /* ignore */
        }
        throw e;
      })
      .finally(() => {
        clearInterval(watchdog);
        navigator.serviceWorker?.removeEventListener('message', onMessage);
        starting = null;
      });
  }
  return starting;
}

// After a failure the engine may be in a bad state, so throw it away; the
// next job starts a fresh one.
async function resetEngine() {
  const c = converter;
  converter = null;
  try {
    await c?.destroy();
  } catch {
    /* ignore */
  }
}

export async function officeConvert(bytes, filename, outputFormat) {
  const c = await startEngine();
  try {
    const result = await c.convert(bytes, { outputFormat }, filename);
    return result.data;
  } catch (e) {
    await resetEngine();
    throw new Error(friendlyError(e));
  }
}

function friendlyError(e) {
  const msg = String(e?.message || e);
  if (/password|encrypt/i.test(msg)) return 'This file is password protected.';
  if (/Failed to load|load document/i.test(msg)) return 'Could not open this file. It may be damaged or in an unsupported format.';
  if (/memory|OOM|allocation/i.test(msg)) return 'Ran out of memory. Try a smaller file or close other tabs.';
  return 'Conversion failed: ' + msg;
}
