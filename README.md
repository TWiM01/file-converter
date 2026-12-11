# File Converter

A private document converter that runs entirely in the browser. Files never leave the user's device.

- **Office files** (Word, Excel, PowerPoint, OpenDocument, RTF, CSV): converted with LibreOffice compiled to WebAssembly ([@matbee/libreoffice-converter](https://www.npmjs.com/package/@matbee/libreoffice-converter), MPL-2.0).
- **PDF tools**: PDF to images, split into pages, extract text, combine PDFs and images into one PDF (pdf.js and pdf-lib).
- Batch conversion, one file at a time to keep memory use low, with "Download all" as a zip.

## Develop

```bash
npm install
npm run build     # packages the engine into public/engine/ and builds dist/
npm run preview   # http://localhost:4173
npm test -- path/to/file.docx=pdf path/to/file.pdf=images   # end-to-end test in Chrome
```

`npm run dev` works too after `npm run prepare` has packaged the engine once.

## How the engine is loaded

The LibreOffice engine is about 250 MB raw (80 MB gzipped). Free static hosts cap file sizes (Cloudflare Pages: 25 MiB), so `scripts/prepare-engine.mjs` gzips `soffice.wasm` and `soffice.data` and splits them into 20 MiB chunks. The service worker (`public/sw.js`) answers requests for those two files by downloading the chunks, unzipping them on the fly, and caching the result, so the engine downloads only once per browser. It also reports download progress to the page.

The engine needs `SharedArrayBuffer`, which requires cross-origin isolation headers. `public/_headers` sets them on Cloudflare Pages; on hosts that can't set headers the service worker adds them and the page reloads once.

The packaging script also raises the engine's pre-started thread pool from 4 to 16. Without that, image-heavy PowerPoint files freeze while loading.

## Deploy (Cloudflare Workers or Pages)

Workers: build command `npm run build`, deploy command `npx wrangler deploy` (uses `wrangler.jsonc`). Pages: build command `npm run build`, output directory `dist`.
