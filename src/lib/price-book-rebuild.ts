import { createHash } from "crypto";
import { mergePriceBookItems } from "./price-book-merge";
import { isUsablePriceItem } from "./price-book-parse";
import { priceBookToCsv } from "./seed";
import type { PriceBookSource, PriceItem, StoreShape } from "./types";

export function hashContent(buffer: Buffer | string): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function sourceNames(sources: PriceBookSource[]): string {
  return sources.map((source) => source.name).filter(Boolean).join(", ");
}

export function rebuildPriceBook(store: StoreShape): {
  items: PriceItem[];
  raw: string;
  source: string;
} {
  const removed = new Set(store.removedPriceSkus);
  let items: PriceItem[] = [];

  for (const source of store.priceBookSources) {
    const usable = source.items.filter(
      (item) => !removed.has(item.sku) && isUsablePriceItem(item),
    );
    items = mergePriceBookItems(items, usable);
  }

  const sourceSkus = new Set(items.map((item) => item.sku));
  const manuals = store.manualPriceItems.filter(
    (item) => !removed.has(item.sku) && !sourceSkus.has(item.sku),
  );
  items = [...manuals, ...items.filter((item) => !removed.has(item.sku))];

  return {
    items,
    raw: priceBookToCsv(items),
    source: sourceNames(store.priceBookSources) || store.priceBookSource,
  };
}

export function manualsFromSavedItems(
  saved: PriceItem[],
  sources: PriceBookSource[],
): { manualPriceItems: PriceItem[]; removedPriceSkus: string[] } {
  const sourceSkus = new Set(
    sources.flatMap((source) => source.items.map((item) => item.sku)),
  );
  const savedSkus = new Set(saved.map((item) => item.sku));
  return {
    manualPriceItems: saved.filter((item) => !sourceSkus.has(item.sku)),
    removedPriceSkus: [...sourceSkus].filter((sku) => !savedSkus.has(sku)),
  };
}

export function ensureSources(store: StoreShape): StoreShape {
  if (store.priceBookSources.length > 0) return store;
  if (!store.priceBook.length) {
    return {
      ...store,
      priceBookSources: [],
      manualPriceItems: store.manualPriceItems ?? [],
      removedPriceSkus: store.removedPriceSkus ?? [],
    };
  }

  return {
    ...store,
    priceBookSources: [
      {
        id: "src_existing",
        name: store.priceBookSource || "price-book",
        kind: store.priceBookSource.includes("sample") ? "sample" : "upload",
        mimeType: "text/csv",
        contentHash: hashContent(store.priceBookRaw || priceBookToCsv(store.priceBook)),
        extractedText: store.priceBookRaw || priceBookToCsv(store.priceBook),
        items: store.priceBook,
        updatedAt: new Date().toISOString(),
      },
    ],
    manualPriceItems: store.manualPriceItems ?? [],
    removedPriceSkus: store.removedPriceSkus ?? [],
  };
}
