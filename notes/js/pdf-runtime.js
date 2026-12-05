import { attachmentBlob } from './cloud.js';

const resources = document.documentElement.dataset.bundled === 'true'
  ? new URL('./vendor/pdfjs/', document.baseURI).href
  : 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
export const pdfBase = resources + 'legacy/build/';
let modulePromise;

export async function pdfDocument(blob) {
  modulePromise ??= import(pdfBase + 'pdf.mjs').catch(error => { modulePromise = null; throw error; });
  const pdf = await modulePromise;
  pdf.GlobalWorkerOptions.workerSrc = pdfBase + 'pdf.worker.mjs';
  return pdf.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false,
    cMapUrl: resources + 'cmaps/', cMapPacked: true, standardFontDataUrl: resources + 'standard_fonts/',
    wasmUrl: resources + 'wasm/',
  });
}

export function rasterViewport(page, desiredWidth) {
  const { width, height } = page.getViewport({ scale: 1 });
  // Apply the memory and texture caps after the requested density. This also
  // bounds very tall receipts and panoramic figures that exceed the usual aspect ratios.
  const scale = Math.min(desiredWidth / width, 8192 / width, 8192 / height, Math.sqrt(8000000 / (width * height)));
  return page.getViewport({ scale });
}

export function pageText(items) {
  let text = '', previous;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    if (previous) {
      const sameRow = item.transform && previous.transform &&
        Math.abs(item.transform[5] - previous.transform[5]) < Math.max(1, (item.height || 10) * .25);
      const gap = sameRow ? item.transform[4] - (previous.transform[4] + previous.width) : Infinity;
      if (previous.hasEOL) text += '\n';
      else if (gap > Math.max(.5, (item.height || 10) * .12)) text += ' ';
    }
    text += item.str;
    previous = item;
  }
  return text.replace(/\u00ad\s*/gu, '').replace(/(\p{L})-\s*\n\s*(?=\p{Ll})/gu, '$1').trim();
}

const completed = new Map(), reading = new Map();
const maxCharacters = 4_000_000;
let characters = 0;

function remember(key, pages) {
  const weight = pages.reduce((count, value) => count + value.length + 1, 0);
  if (weight > maxCharacters) return;
  while (completed.size >= 24 || characters + weight > maxCharacters) {
    const oldest = completed.keys().next().value;
    characters -= completed.get(oldest).weight;
    completed.delete(oldest);
  }
  completed.set(key, { pages, weight });
  characters += weight;
}

async function readPages(library, id, file, signal) {
  const blob = await attachmentBlob(library, id, file);
  signal.throwIfAborted();
  const task = await pdfDocument(blob);
  let destroyed;
  const close = () => destroyed ??= task.destroy().catch(() => {});
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    const pdf = await task.promise, pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(i);
      try { pages.push(pageText((await page.getTextContent()).items)); }
      finally { page.cleanup(); }
    }
    signal.throwIfAborted();
    return pages;
  } finally {
    signal.removeEventListener('abort', close);
    await close();
  }
}

export function pdfSearchPages(library, id, { signal, file } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([library, id]);
  const cached = completed.get(key);
  if (cached) {
    completed.delete(key);
    completed.set(key, cached);
    return Promise.resolve(cached.pages);
  }
  let job = reading.get(key);
  if (!job) {
    const controller = new AbortController();
    job = { controller, users: 0 };
    reading.set(key, job);
    job.promise = readPages(library, id, file, controller.signal).then(pages => {
      if (!controller.signal.aborted) remember(key, pages);
      return pages;
    }).finally(() => { if (reading.get(key) === job) reading.delete(key); });
  }
  job.users++;
  return new Promise((resolve, reject) => {
    function cancel() {
      if (--job.users === 0) {
        reading.delete(key);
        job.controller.abort();
      }
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
    job.promise.then(resolve, reject).finally(() => {
      if (!signal?.aborted) job.users--;
      signal?.removeEventListener('abort', cancel);
    });
  });
}
