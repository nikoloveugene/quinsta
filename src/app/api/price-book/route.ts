import { NextResponse } from "next/server";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import {
  DEFAULT_SETTINGS,
  SAMPLE_PRICE_BOOK,
  parsePriceBookText,
  priceBookToCsv,
} from "@/lib/seed";
import {
  ensureSources,
  manualsFromSavedItems,
} from "@/lib/price-book-rebuild";
import { modelKeyAvailable } from "@/lib/model-provider";
import { ownerSetupState } from "@/lib/owner-setup";
import { clarificationState } from "@/lib/price-book-clarify";
import { refuseUnverified } from "@/lib/require-viewer";
import { SAMPLE_PRICE_BOOK_SOURCE, readStore, updateStore } from "@/lib/store";
import type { PriceItem } from "@/lib/types";

function normalizeItems(items: unknown): PriceItem[] | null {
  if (!Array.isArray(items)) return null;
  return items.map((entry, index) => {
    const item = (entry ?? {}) as Partial<PriceItem>;
    const price = Number(item.price);
    return {
      sku: String(item.sku ?? "").trim() || `ITEM-${index + 1}`,
      name: String(item.name ?? "").trim() || `Untitled item ${index + 1}`,
      category: String(item.category ?? "").trim() || "General",
      unit: String(item.unit ?? "").trim() || "each",
      price: Number.isFinite(price) ? price : 0,
      keywords: Array.isArray(item.keywords)
        ? item.keywords.map((keyword) => String(keyword))
        : [],
      notes: item.notes ? String(item.notes) : undefined,
    };
  });
}

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const store = await readStore();
  return NextResponse.json({
    items: store.priceBook,
    raw: store.priceBookRaw,
    source: store.priceBookSource,
    sources: store.priceBookSources,
    settings: store.settings,
    modelAvailable: modelKeyAvailable(),
    setup: ownerSetupState(store),
    clarification: clarificationState(store),
  });
}

export async function PUT(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const body = (await request.json()) as {
    raw?: string;
    items?: PriceItem[];
    instructions?: string;
    quoteTemplate?: string;
    businessName?: string;
    ownerEmail?: string;
    resetSample?: boolean;
  };

  const store = await updateStore((rawCurrent) => {
    const current = ensureSources(rawCurrent);
    if (body.resetSample) {
      return {
        ...current,
        priceBook: SAMPLE_PRICE_BOOK,
        priceBookRaw: priceBookToCsv(SAMPLE_PRICE_BOOK),
        priceBookSource: SAMPLE_PRICE_BOOK_SOURCE,
        priceBookSources: [],
        manualPriceItems: [],
        removedPriceSkus: [],
        priceBookClarification: [],
        priceBookClarificationPending: false,
        settings: {
          ...current.settings,
          instructions: DEFAULT_SETTINGS.instructions,
          quoteTemplate: DEFAULT_SETTINGS.quoteTemplate,
          quoteTemplateSource: DEFAULT_SETTINGS.quoteTemplateSource,
          ownerSetupComplete: false,
          instructionsReady: false,
          setupWelcomeSeen: false,
          businessName: body.businessName ?? current.settings.businessName,
          ownerEmail: body.ownerEmail ?? current.settings.ownerEmail,
        },
      };
    }

    const normalizedItems = normalizeItems(body.items);
    let priceBook = current.priceBook;
    let priceBookRaw = current.priceBookRaw;
    let priceBookSource = current.priceBookSource;
    let manualPriceItems = current.manualPriceItems;
    let removedPriceSkus = current.removedPriceSkus;

    if (normalizedItems) {
      priceBook = normalizedItems;
      priceBookRaw = priceBookToCsv(normalizedItems);
      priceBookSource =
        current.priceBookSource || "edited-price-book.csv";
      const manuals = manualsFromSavedItems(
        normalizedItems,
        current.priceBookSources,
      );
      manualPriceItems = manuals.manualPriceItems;
      removedPriceSkus = manuals.removedPriceSkus;
    } else if (typeof body.raw === "string") {
      priceBookRaw = body.raw;
      priceBook = parsePriceBookText(body.raw);
      priceBookSource =
        current.priceBookSource || "edited-price-book.csv";
    }

    return {
      ...current,
      priceBook,
      priceBookRaw,
      priceBookSource,
      manualPriceItems,
      removedPriceSkus,
      settings: {
        ...current.settings,
        instructions:
          typeof body.instructions === "string"
            ? body.instructions
            : current.settings.instructions,
        instructionsReady:
          typeof body.instructions === "string"
            ? Boolean(body.instructions.trim())
            : current.settings.instructionsReady,
        quoteTemplate:
          typeof body.quoteTemplate === "string"
            ? body.quoteTemplate
            : current.settings.quoteTemplate,
        businessName:
          typeof body.businessName === "string"
            ? body.businessName
            : current.settings.businessName,
        ownerEmail:
          typeof body.ownerEmail === "string"
            ? body.ownerEmail
            : current.settings.ownerEmail,
      },
    };
  });

  return NextResponse.json({
    items: store.priceBook,
    raw: store.priceBookRaw,
    source: store.priceBookSource,
    sources: store.priceBookSources,
    settings: store.settings,
    setup: ownerSetupState(store),
    clarification: clarificationState(store),
  });
}
