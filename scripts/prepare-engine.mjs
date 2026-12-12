// Copies the LibreOffice WebAssembly engine into public/engine/, applies the
// thread pool fix, and gzips + splits the two big files into chunks small
// enough for free static hosts (Cloudflare Pages caps files at 25 MiB).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const pkg = path.resolve('node_modules/@matbee/libreoffice-converter');
const out = path.resolve('public/engine');
const CHUNK = 20 * 1024 * 1024;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// Small files are copied as-is.
// The worker turns on every LibreOffice debug log, which floods the browser
// console with thousands of lines and can stall the engine start for over a
// minute. Switch that logging off.
let worker = fs.readFileSync(path.join(pkg, 'dist/browser.worker.global.js'), 'utf8');
if (!worker.includes('a.ENV.SAL_LOG="+ALL"')) throw new Error('browser.worker.js changed: logging patch no longer applies');
worker = worker.replace('a.ENV.SAL_LOG="+ALL"', 'a.ENV.SAL_LOG="-ALL"');
fs.writeFileSync(path.join(out, 'browser.worker.js'), worker);
fs.copyFileSync(path.join(pkg, 'wasm/soffice.worker.js'), path.join(out, 'soffice.worker.js'));

// Without a larger pre-spawned thread pool, image-heavy PowerPoint files
// deadlock while loading (all threads wait for a worker that never starts).
let loader = fs.readFileSync(path.join(pkg, 'wasm/soffice.js'), 'utf8');
if (!loader.includes('pthreadPoolSize=4')) throw new Error('soffice.js changed: thread pool patch no longer applies');
loader = loader.replace('pthreadPoolSize=4', 'pthreadPoolSize=16');
fs.writeFileSync(path.join(out, 'soffice.js'), loader);

const version = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
const manifest = { version, files: {} };
for (const name of ['soffice.wasm', 'soffice.data']) {
  const raw = fs.readFileSync(path.join(pkg, 'wasm', name));
  const gz = zlib.gzipSync(raw, { level: 9 });
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
  const chunks = [];
  const chunkSizes = [];
  for (let i = 0, n = 0; i < gz.length; i += CHUNK, n++) {
    const chunkName = `${name}.${hash}.${n}.gz.bin`;
    fs.writeFileSync(path.join(out, chunkName), gz.subarray(i, i + CHUNK));
    chunks.push(chunkName);
    chunkSizes.push(Math.min(CHUNK, gz.length - i));
  }
  manifest.files[name] = { size: raw.length, gzSize: gz.length, chunks, chunkSizes, hash };
  console.log(`${name}: ${(raw.length / 1e6).toFixed(0)} MB -> ${(gz.length / 1e6).toFixed(0)} MB gzipped in ${chunks.length} chunks`);
}
manifest.version += '-' + manifest.files['soffice.wasm'].hash + manifest.files['soffice.data'].hash;
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
