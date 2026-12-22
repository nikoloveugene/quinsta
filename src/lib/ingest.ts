import { extractUploadText } from "./extract-upload-text";
import { parsePriceBookText, priceBookToCsv } from "./seed";
import type { PriceItem } from "./types";

export { classifyUpload, extractUploadText } from "./extract-upload-text";

export type IngestResult = {
  items: PriceItem[];
  raw: string;
  source: string;
  method: string;
  warnings: string[];
};

export async function ingestPriceBookFile(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<IngestResult> {
  const extracted = await extractUploadText(opts);
  const warnings = [...extracted.warnings];
  const text = extracted.text;
  const method = extracted.method;
  const items = parsePriceBookText(text);

  if (items.length === 0 && text) {
    warnings.push(
      "Could not map rows to prices. Check the preview and edit, or upload a clearer file.",
    );
  }

  const raw = items.length > 0 ? priceBookToCsv(items) : text;

  return {
    items,
    raw,
    source: opts.fileName,
    method,
    warnings,
  };
}
