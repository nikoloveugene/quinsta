import { promises as fs } from "fs";
import path from "path";
import { get, put } from "@vercel/blob";
import { sql } from "./db";
import {
  DEFAULT_SETTINGS,
  SAMPLE_PRICE_BOOK,
  priceBookToCsv,
} from "./seed";
import { ensureSources } from "./price-book-rebuild";
import type { StoreShape } from "./types";

const STORE_ID = "default";

const BLOB_PATH = "quinsta/store.json";

const globalForStore = globalThis as unknown as {
  __quinstaStore?: StoreShape;
};

function dataDir(): string {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join("/tmp", "quinsta-data");
  }
  return path.join(process.cwd(), "data");
}

function storePath(): string {
  return path.join(dataDir(), "store.json");
}

function blobConfigured(): boolean {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN) ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL),
  );
}

export const SAMPLE_PRICE_BOOK_SOURCE = "sample-landscaping-price-book.csv";

function defaultStore(): StoreShape {
  return {
    ownerSub: "",
    settings: DEFAULT_SETTINGS,
    priceBook: SAMPLE_PRICE_BOOK,
    priceBookRaw: priceBookToCsv(SAMPLE_PRICE_BOOK),
    priceBookSource: SAMPLE_PRICE_BOOK_SOURCE,
    priceBookSources: [],
    manualPriceItems: [],
    removedPriceSkus: [],
    priceBookClarification: [],
    priceBookClarificationPending: false,
    quotes: [],
    emails: [],
  };
}

function mergeStore(parsed: Partial<StoreShape>): StoreShape {
  const defaults = defaultStore();
  const mergedSettings = {
    ...DEFAULT_SETTINGS,
    ...parsed.settings,
    ownerSetupComplete: Boolean(parsed.settings?.ownerSetupComplete),
    instructionsReady: Boolean(parsed.settings?.instructionsReady),
    setupWelcomeSeen: Boolean(parsed.settings?.setupWelcomeSeen),
  };
  if (mergedSettings.quoteTemplate.includes("{{quoteName}}")) {
    mergedSettings.quoteTemplate = "";
    mergedSettings.quoteTemplateSource = "";
  } else if (mergedSettings.quoteTemplate.trim()) {
    try {
      const parsed = JSON.parse(mergedSettings.quoteTemplate) as {
        analyzed?: boolean;
        sourceName?: string;
        sampleText?: string;
        limit?: string;
      };
      if (parsed?.sampleText && parsed.sourceName && parsed.analyzed !== true) {
        mergedSettings.quoteTemplate = JSON.stringify({
          analyzed: false,
          sourceName: parsed.sourceName,
          sampleText: parsed.sampleText,
          limit:
            parsed.limit ||
            "This quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format.",
        });
      }
    } catch {
      mergedSettings.quoteTemplate = JSON.stringify({
        analyzed: false,
        sourceName: mergedSettings.quoteTemplateSource || "quote",
        sampleText: mergedSettings.quoteTemplate,
        limit:
          "This quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format.",
      });
    }
  }
  if (mergedSettings.siteKey === "qs_demo_landscaping") {
    mergedSettings.siteKey = DEFAULT_SETTINGS.siteKey;
  }
  return {
    ...defaults,
    ...parsed,
    ownerSub:
      typeof parsed.ownerSub === "string" ? parsed.ownerSub.trim() : "",
    settings: mergedSettings,
    priceBookSource:
      parsed.priceBookSource ||
      (parsed.priceBook?.length
        ? SAMPLE_PRICE_BOOK_SOURCE
        : defaults.priceBookSource),
    priceBookSources: parsed.priceBookSources ?? defaults.priceBookSources,
    manualPriceItems: parsed.manualPriceItems ?? defaults.manualPriceItems,
    removedPriceSkus: parsed.removedPriceSkus ?? defaults.removedPriceSkus,
    priceBookClarification:
      parsed.priceBookClarification ?? defaults.priceBookClarification,
    priceBookClarificationPending: Boolean(
      parsed.priceBookClarificationPending,
    ),
    quotes: parsed.quotes ?? defaults.quotes,
    emails: parsed.emails ?? defaults.emails,
  };
}

async function streamToText(
  stream: ReadableStream<Uint8Array>,
): Promise<string> {
  return new Response(stream).text();
}

async function readFromBlob(): Promise<StoreShape | null> {
  try {
    const result = await get(BLOB_PATH, {
      access: "private",
      // Always read origin — admin must see quotes/emails written moments ago.
      useCache: false,
    });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    const raw = await streamToText(result.stream);
    const parsed = JSON.parse(raw) as Partial<StoreShape>;
    return mergeStore(parsed);
  } catch {
    return null;
  }
}

async function writeToBlob(store: StoreShape): Promise<void> {
  await put(BLOB_PATH, JSON.stringify(store, null, 2), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
    // Mutable app state — keep CDN cache as short as Blob allows.
    cacheControlMaxAge: 60,
  });
}

async function readFromDisk(): Promise<StoreShape | null> {
  try {
    const raw = await fs.readFile(storePath(), "utf8");
    return mergeStore(JSON.parse(raw) as Partial<StoreShape>);
  } catch {
    return null;
  }
}

async function readFromDatabase(): Promise<StoreShape | null> {
  const rows = await sql<{ payload: StoreShape | string }>(
    "select payload from quinsta_store where id = $1",
    [STORE_ID],
  );
  const payload = rows[0]?.payload;
  if (!payload) return null;
  const parsed =
    typeof payload === "string"
      ? (JSON.parse(payload) as Partial<StoreShape>)
      : (payload as Partial<StoreShape>);
  return mergeStore(parsed);
}

async function writeToDatabase(store: StoreShape): Promise<void> {
  await sql(
    `insert into quinsta_store (id, payload, updated_at)
     values ($1, $2::jsonb, now())
     on conflict (id) do update
     set payload = excluded.payload, updated_at = now()`,
    [STORE_ID, JSON.stringify(store)],
  );
}

async function loadStore(): Promise<StoreShape> {
  if (blobConfigured()) {
    const fromBlob = await readFromBlob();
    if (fromBlob) {
      globalForStore.__quinstaStore = fromBlob;
      return fromBlob;
    }
    const seeded = defaultStore();
    globalForStore.__quinstaStore = seeded;
    try {
      await writeToBlob(seeded);
    } catch {
      // Keep memory copy if the first blob write fails; next write retries.
    }
    return seeded;
  }

  const fromDatabase = await readFromDatabase();
  if (fromDatabase) {
    globalForStore.__quinstaStore = fromDatabase;
    return fromDatabase;
  }

  const fromDisk = await readFromDisk();
  const store = fromDisk ?? defaultStore();
  globalForStore.__quinstaStore = store;
  await writeToDatabase(store);
  return store;
}

export async function readStore(): Promise<StoreShape> {
  // Blob-backed hosts re-read every time inside loadStore so every
  // serverless instance sees the same quotes/emails.
  return ensureSources(await loadStore());
}

export async function writeStore(store: StoreShape): Promise<void> {
  globalForStore.__quinstaStore = store;
  if (blobConfigured()) {
    await writeToBlob(store);
    return;
  }
  await writeToDatabase(store);
}

export async function updateStore(
  updater: (store: StoreShape) => StoreShape | Promise<StoreShape>,
): Promise<StoreShape> {
  // Always load the latest durable copy before mutating.
  const current = await loadStore();
  const next = await updater(current);
  await writeStore(next);
  return next;
}
