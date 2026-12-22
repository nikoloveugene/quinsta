import { emailOwnerPriceBookUpdate } from "./email";
import { extractUploadText } from "./extract-upload-text";
import { fetchGoogleSource } from "./google-drive";
import { ingestPriceBookFile } from "./ingest";
import { PRICE_BOOK_ANALYZE_BUDGET_MS } from "./model-provider";
import {
  isModelReadFailureMessage,
  ownerPriceSources,
  ownerSourceNeedsModelRead,
} from "./owner-setup";
import { reanalyzeOwnerSources } from "./price-book-clarify";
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
  clarification?: StoreShape["priceBookClarification"];
  deadline?: number;
}): Promise<{
  source: PriceBookSource;
  warnings: string[];
  confident: boolean;
  questions: string[];
}> {
  const deadline = opts.deadline ?? Date.now() + PRICE_BOOK_ANALYZE_BUDGET_MS;
  const remaining = Math.max(1000, deadline - Date.now());
  const result = await withTimeout(
    ingestPriceBookFile({
      buffer: opts.buffer,
      fileName: opts.fileName,
      mimeType: opts.mimeType,
      clarification: opts.clarification,
      deadline,
    }),
    remaining,
    `${opts.fileName} took too long to read.`,
  );

  return {
    warnings: result.warnings,
    confident: result.confident,
    questions: result.questions,
    source: {
      id: opts.existingId || newSourceId(),
      name: result.source,
      kind: opts.kind,
      mimeType: opts.mimeType,
      url: opts.url,
      contentHash: hashContent(opts.buffer),
      extractedText: result.raw,
      items: result.confident ? result.items : [],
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

function pendingClarification(
  current: StoreShape,
  questions: string[],
  warnings: string[],
): Pick<StoreShape, "priceBookClarification" | "priceBookClarificationPending"> {
  const extra = (questions.length > 0 ? questions : warnings)
    .map((content) => content.trim())
    .filter((content) => content && !/timed out/i.test(content))
    .map((content) => ({ role: "assistant" as const, content }));
  return {
    priceBookClarification: [
      ...(current.priceBookClarification ?? []),
      ...extra,
    ].slice(-40),
    priceBookClarificationPending: extra.length > 0,
  };
}

function ownerSourcesConfident(sources: PriceBookSource[]): boolean {
  const ownerSources = ownerPriceSources(sources);
  return (
    ownerSources.length > 0 &&
    ownerSources.every((source) => source.items.length > 0)
  );
}

async function savedSourceFromUpload(file: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<{ source: PriceBookSource; warnings: string[] }> {
  let extractedText = "";
  const warnings: string[] = [];
  try {
    const extracted = await extractUploadText(file);
    extractedText = extracted.text;
    warnings.push(...extracted.warnings);
  } catch (err) {
    warnings.push(
      err instanceof Error
        ? err.message
        : `Could not read ${file.fileName}.`,
    );
  }

  return {
    warnings,
    source: {
      id: newSourceId(),
      name: file.fileName,
      kind: "upload",
      mimeType: file.mimeType,
      contentHash: hashContent(file.buffer),
      extractedText,
      items: [],
      updatedAt: new Date().toISOString(),
      lastCheckedAt: new Date().toISOString(),
      analysisPending: true,
    },
  };
}

export async function addUploadedFiles(
  files: { buffer: Buffer; fileName: string; mimeType: string }[],
): Promise<ApplyResult> {
  const warnings: string[] = [];
  const current = ensureSources(await readStore());
  const sources = [...current.priceBookSources];

  for (const file of files) {
    const saved = await savedSourceFromUpload(file);
    warnings.push(...saved.warnings);
    const existingIndex = sources.findIndex(
      (source) => source.kind !== "drive" && source.name === saved.source.name,
    );
    if (existingIndex >= 0) {
      sources[existingIndex] = {
        ...saved.source,
        id: sources[existingIndex].id,
      };
    } else {
      sources.push(saved.source);
    }
  }

  const store = await updateStore(() => ({
    ...current,
    priceBookSources: sources,
  }));

  return {
    store,
    warnings,
    changed: true,
    message:
      "The source file was saved. Quinsta will read the prices in the next step.",
  };
}

export async function analyzeSavedUploads(): Promise<ApplyResult> {
  const current = ensureSources(await readStore());
  const pending = ownerPriceSources(current.priceBookSources).filter((source) =>
    ownerSourceNeedsModelRead(source, current),
  );
  if (pending.length === 0) {
    return {
      store: current,
      warnings: [],
      changed: false,
      message: "Source files are already read.",
    };
  }

  const clarification = (current.priceBookClarification ?? []).filter(
    (message) =>
      message.role === "owner" || !isModelReadFailureMessage(message.content),
  );
  const analyzed = await reanalyzeOwnerSources(current, clarification);
  const sources = analyzed.sources;
  const stillPending = ownerPriceSources(sources).some(
    (source) => source.analysisPending,
  );
  const timedOut = analyzed.warnings.some((warning) => /timed out/i.test(warning));

  if (stillPending || timedOut) {
    const store = await updateStore(() => ({
      ...current,
      priceBookClarification: clarification,
      priceBookClarificationPending: clarification.some(
        (message) => message.role === "assistant",
      ),
      priceBookSources: sources.map((source) =>
        source.kind === "sample"
          ? source
          : { ...source, analysisPending: source.analysisPending || timedOut },
      ),
    }));
    return {
      store,
      warnings: analyzed.warnings.filter((warning) => !/timed out/i.test(warning)),
      changed: true,
      message:
        "The file was saved. AI is still reading the prices. Try again.",
    };
  }

  if (!analyzed.confident || !ownerSourcesConfident(sources)) {
    const store = await updateStore(() => ({
      ...current,
      priceBookSources: sources,
      ...pendingClarification(
        current,
        analyzed.questions,
        analyzed.warnings,
      ),
    }));
    return {
      store,
      warnings: analyzed.warnings,
      changed: true,
      message:
        "The source file was kept. Quinsta needs a clearer reading before it writes the price book.",
    };
  }

  const next = applyRebuild({
    ...current,
    priceBookSources: ownerPriceSources(sources),
    priceBookClarification: [],
    priceBookClarificationPending: false,
  });
  const store = await updateStore(() => next);
  await notifyOwner(
    store,
    `Read ${pending.length} saved file${pending.length === 1 ? "" : "s"} and rebuilt the price book.`,
  );
  return {
    store,
    warnings: analyzed.warnings,
    changed: true,
    message: `Price book updated from ${pending.length} file${pending.length === 1 ? "" : "s"}. Quinsta now understands ${store.priceBook.length} lines. Run an example quote with the new rules.`,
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
    clarification: current.priceBookClarification,
  });

  const sources = current.priceBookSources.filter(
    (source) => source.url !== fetched.sourceUrl,
  );
  sources.push(ingested.source);
  if (!ingested.confident) {
    const store = await updateStore(() => ({
      ...current,
      priceBookSources: sources,
      ...pendingClarification(
        current,
        ingested.questions,
        ingested.warnings,
      ),
    }));
    return {
      store,
      warnings: ingested.warnings,
      changed: true,
      message:
        "The source file was kept. Quinsta needs a clearer reading before it writes the price book.",
    };
  }
  const store = await updateStore(() =>
    applyRebuild({
      ...current,
      priceBookSources: ownerPriceSources(sources),
      priceBookClarification: [],
      priceBookClarificationPending: false,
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
  const questions: string[] = [];
  let changed = false;
  let allConfident = true;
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
        clarification: current.priceBookClarification,
      });
      warnings.push(...ingested.warnings);
      questions.push(...ingested.questions);
      sources.push(ingested.source);
      changed = true;
      if (!ingested.confident) allConfident = false;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not refresh that Google file.";
      warnings.push(`${source.name}: ${message}`);
      sources.push({
        ...source,
        lastCheckedAt: new Date().toISOString(),
        error: message,
      });
      allConfident = false;
    }
  }

  if (changed && !allConfident) {
    const store = await updateStore(() => ({
      ...current,
      priceBookSources: sources,
      ...pendingClarification(current, questions, warnings),
    }));
    return {
      store,
      warnings,
      changed: true,
      message:
        "A source file changed. Quinsta needs a clearer reading before it writes the price book.",
    };
  }

  const store = await updateStore(() =>
    changed
      ? applyRebuild({
          ...current,
          priceBookSources: sources,
          priceBookClarification: [],
          priceBookClarificationPending: false,
        })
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
