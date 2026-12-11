// Loads LibreOffice (WebAssembly) on demand and runs Office conversions in a
// background worker so the page stays responsive.
import { WorkerBrowserConverter } from '@matbee/libreoffice-converter/browser';

const base = import.meta.env.BASE_URL + 'engine/';
let converter = null;
let starting = null;

export function engineReady() {
  return !!converter;
}

export async function startEngine() {
  if (converter) return converter;
  if (!starting) {
    starting = (async () => {
      const c = new WorkerBrowserConverter({
        sofficeJs: base + 'soffice.js',
        sofficeWasm: base + 'soffice.wasm',
        sofficeData: base + 'soffice.data',
        sofficeWorkerJs: base + 'soffice.worker.js',
        browserWorkerJs: base + 'browser.worker.js',
      });
      await c.initialize();
      converter = c;
      return c;
    })().finally(() => {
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
