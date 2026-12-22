import { ensurePdfDomPolyfills } from "./pdf-dom-polyfill";

type PdfWorkerGlobal = {
  pdfjsWorker?: { WorkerMessageHandler?: unknown };
};

/**
 * Load the PDF.js worker onto the main thread before parsing.
 * Next.js production traces omit the worker file unless this import is a
 * literal path, and PDF.js otherwise looks for `./pdf.worker.mjs`.
 */
export async function ensurePdfWorker(): Promise<void> {
  ensurePdfDomPolyfills();
  const global = globalThis as PdfWorkerGlobal;
  if (global.pdfjsWorker?.WorkerMessageHandler) return;

  const worker = (await import(
    "pdfjs-dist/legacy/build/pdf.worker.mjs"
  )) as { WorkerMessageHandler?: unknown };
  global.pdfjsWorker = {
    WorkerMessageHandler: worker.WorkerMessageHandler,
  };
}
