import { emailOwnerPriceBookUpdate } from "./email";
import { fetchGoogleSource } from "./google-drive";
import { ingestPriceBookFile } from "./ingest";
import {
  ensureSources,
  hashContent,
  rebuildPriceBook,
} from "./price-book-rebuild";
import { readStore, updateStore } from "./store";
import type { PriceBookSource, StoreShape } from "./types";
import { withTimeout } from "./with-timeout";

export type ApplyResult = {
  store: StoreShape;
  warnings: string[];
  changed: boolean;
  message: string;
};

function newSourceId(): string {
  return `src_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function sourceFromBuffer(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  kind: PriceBookSource["kind"];
  url?: string;
  existingId?: string;
}): Promise<{ source: PriceBookSource; warnings: string[] }> {
  const result = await withTimeout(
    ingestPriceBookFile({
      buffer: opts.buffer,
      fileName: opts.fileName,
      mimeType: opts.mimeType,
    }),
    20000,
    `${opts.fileName} took too long to read.`,
  );

  return {
    warnings: result.warnings,
    source: {
      id: opts.existingId || newSourceId(),
      name: result.source,
      kind: opts.kind,
      mimeType: opts.mimeType,
      url: opts.url,
      contentHash: hashContent(opts.buffer),
      extractedText: result.raw,
      items: result.items,
      updatedAt: new Date().toISOString(),
      lastCheckedAt: new Date().toISOString(),
    },
  };
}

function applyRebuild(store: StoreShape): StoreShape {
  const rebuilt = rebuildPriceBook(store);
  return {
    ...store,
    priceBook: rebuilt.items,
    priceBookRaw: rebuilt.raw,
    priceBookSource: rebuilt.source,
  };
}

async function notifyOwner(
  store: StoreShape,
  reason: string,
): Promise<void> {
  await emailOwnerPriceBookUpdate({
    settings: store.settings,
    sourceNames: store.priceBookSources.map((source) => source.name),
    itemCount: store.priceBook.length,
    reason,
  });
}

export async function addUploadedFiles(
  files: { buffer: Buffer; fileName: string; mimeType: string }[],
): Promise<ApplyResult> {
  const warnings: string[] = [];
  const current = ensureSources(await readStore());
  const sources = [...current.priceBookSources];

  for (const file of files) {
    try {
      const ingested = await sourceFromBuffer({
        ...file,
        kind: "upload",
      });
      warnings.push(...ingested.warnings);
      if (ingested.source.items.length === 0) {
        warnings.push(
          `No priced items found in ${file.fileName}. The file was kept as a source.`,
        );
      }
      const existingIndex = sources.findIndex(
        (source) =>
          source.kind !== "drive" && source.name === ingested.source.name,
      );
      if (existingIndex >= 0) {
        sources[existingIndex] = {
          ...ingested.source,
          id: sources[existingIndex].id,
        };
      } else {
        sources.push(ingested.source);
      }
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? err.message
          : `Could not read ${file.fileName}.`,
      );
    }
  }

  const next = applyRebuild({
    ...current,
    priceBookSources: sources,
  });

  if (next.priceBook.length === 0) {
    throw new Error(
      warnings[0] ||
        "No priced items found in those files. Try Excel, CSV, PDF, or a clearer photo.",
    );
  }

  const store = await updateStore(() => next);
  await notifyOwner(
    store,
    `Loaded ${files.length} file${files.length === 1 ? "" : "s"} and rebuilt the price book.`,
  );

  return {
    store,
    warnings,
    changed: true,
    message: `Price book updated from ${files.length} file${files.length === 1 ? "" : "s"}. Quinsta now understands ${store.priceBook.length} lines. Run an example quote with the new rules.`,
  };
}

export async function addDriveLink(url: string): Promise<ApplyResult> {
  const fetched = await fetchGoogleSource(url);
  const current = ensureSources(await readStore());
  const ingested = await sourceFromBuffer({
    buffer: fetched.buffer,
    fileName: fetched.fileName,
    mimeType: fetched.mimeType,
    kind: "drive",
    url: fetched.sourceUrl,
  });

  const sources = current.priceBookSources.filter(
    (source) => source.url !== fetched.sourceUrl,
  );
  sources.push(ingested.source);
  const store = await updateStore(() =>
    applyRebuild({
      ...current,
      priceBookSources: sources,
    }),
  );
  await notifyOwner(
    store,
    `Loaded Google file ${fetched.fileName} and rebuilt the price book.`,
  );

  return {
    store,
    warnings: ingested.warnings,
    changed: true,
    message: `Price book updated from ${fetched.fileName}. Quinsta now understands ${store.priceBook.length} lines. Run an example quote with the new rules.`,
  };
}

export async function syncDriveSources(): Promise<ApplyResult> {
  const current = ensureSources(await readStore());
  const warnings: string[] = [];
  let changed = false;
  const sources: PriceBookSource[] = [];

  for (const source of current.priceBookSources) {
    if (source.kind !== "drive" || !source.url) {
      sources.push(source);
      continue;
    }

    try {
      const fetched = await fetchGoogleSource(source.url);
      const hash = hashContent(fetched.buffer);
      if (hash === source.contentHash) {
        sources.push({
          ...source,
          lastCheckedAt: new Date().toISOString(),
          error: undefined,
        });
        continue;
      }

      const ingested = await sourceFromBuffer({
        buffer: fetched.buffer,
        fileName: fetched.fileName,
        mimeType: fetched.mimeType,
        kind: "drive",
        url: source.url,
        existingId: source.id,
      });
      warnings.push(...ingested.warnings);
      sources.push(ingested.source);
      changed = true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not refresh that Google file.";
      warnings.push(`${source.name}: ${message}`);
      sources.push({
        ...source,
        lastCheckedAt: new Date().toISOString(),
        error: message,
      });
    }
  }

  const store = await updateStore(() =>
    changed
      ? applyRebuild({ ...current, priceBookSources: sources })
      : { ...current, priceBookSources: sources },
  );

  if (changed) {
    await notifyOwner(
      store,
      "A Google source file changed. The price book was rebuilt from the latest files.",
    );
  }

  return {
    store,
    warnings,
    changed,
    message: changed
      ? `A source file changed. Quinsta now understands ${store.priceBook.length} lines. Run an example quote with the new rules.`
      : "Source files are unchanged.",
  };
}
