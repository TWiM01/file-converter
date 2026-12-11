// PDF and image tools that don't need the big Office engine.
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_IMAGE_WIDTH = 2000;

// Render every page to a PNG. onPage(i, total) reports progress.
export async function pdfToImages(bytes, onPage) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const images = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onPage?.(i, doc.numPages);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, MAX_IMAGE_WIDTH / base.width);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      images.push(new Uint8Array(await blob.arrayBuffer()));
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
  } finally {
    await task.destroy();
  }
  return images;
}

export async function pdfToText(bytes, onPage) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const parts = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onPage?.(i, doc.numPages);
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const item of content.items) {
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      if (line) lines.push(line);
      parts.push(lines.join('\n'));
    }
  } finally {
    await task.destroy();
  }
  return new TextEncoder().encode(parts.join('\n\n\f'));
}

export async function splitPdf(bytes, onPage) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = [];
  const n = src.getPageCount();
  for (let i = 0; i < n; i++) {
    onPage?.(i + 1, n);
    const doc = await PDFDocument.create();
    const [page] = await doc.copyPages(src, [i]);
    doc.addPage(page);
    out.push(await doc.save());
  }
  return out;
}

// Combine PDFs and images (in the given order) into one PDF.
export async function combineToPdf(files, onFile) {
  const out = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const { name, bytes } = files[i];
    onFile?.(i + 1, files.length);
    if (/\.pdf$/i.test(name)) {
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    } else {
      await addImagePage(out, name, bytes);
    }
  }
  return out.save();
}

export async function imageToPdf(name, bytes) {
  const out = await PDFDocument.create();
  await addImagePage(out, name, bytes);
  return out.save();
}

async function addImagePage(doc, name, bytes) {
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  const img = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const page = doc.addPage([img.width, img.height]);
  page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
}
