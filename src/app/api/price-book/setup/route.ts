import { NextResponse } from "next/server";
import { analyzePriceBookText } from "@/lib/ingest";
import { ownerFilesReady, ownerSetupState } from "@/lib/owner-setup";
import { isUsablePriceItem } from "@/lib/price-book-parse";
import { rebuildPriceBook } from "@/lib/price-book-rebuild";
import { resetOwnerSetup } from "@/lib/reset-owner-setup";
import { refuseUnverified } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { readStore, updateStore } from "@/lib/store";
import type { PriceBookSource } from "@/lib/types";

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const store = await readStore();
  return NextResponse.json({
    setup: ownerSetupState(store),
    items: store.priceBook,
    settings: store.settings,
  });
}

export async function POST(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    instructions?: string;
  };

  if (body.action === "reset") {
    const store = await updateStore((current) => resetOwnerSetup(current));
    return NextResponse.json({
      setup: ownerSetupState(store),
      settings: store.settings,
    });
  }

  if (body.action === "welcome") {
    const store = await updateStore((current) => ({
      ...current,
      settings: {
        ...current.settings,
        setupWelcomeSeen: true,
      },
    }));
    return NextResponse.json({ setup: ownerSetupState(store) });
  }

  if (body.action === "instructions") {
    const instructions = body.instructions?.trim() ?? "";
    if (!instructions) {
      return NextResponse.json(
        { error: "Write how Quinsta should build your quotes." },
        { status: 400 },
      );
    }
    const store = await updateStore((current) => ({
      ...current,
      settings: {
        ...current.settings,
        instructions,
        instructionsReady: true,
        setupWelcomeSeen: true,
      },
    }));
    return NextResponse.json({
      setup: ownerSetupState(store),
      settings: store.settings,
    });
  }

  if (body.action === "generate") {
    const current = await readStore();
    const setup = ownerSetupState(current);
    if (!setup.instructionsReady || !setup.quoteReady || !ownerFilesReady(current)) {
      return NextResponse.json(
        {
          error:
            "Add pricing source files, a quote template, and owner instructions first.",
          setup,
        },
        { status: 400 },
      );
    }

    const sources = current.priceBookSources.filter(
      (source) => source.kind !== "sample",
    );
    const analyzedSources: PriceBookSource[] = [];
    for (const source of sources) {
      const analyzed = await analyzePriceBookText(
        source.extractedText,
        source.mimeType || "text",
      );
      analyzedSources.push({
        ...source,
        items: analyzed.items.filter(isUsablePriceItem),
      });
    }

    const store = await updateStore((raw) => {
      const rebuilt = rebuildPriceBook({
        ...raw,
        priceBookSources: analyzedSources,
      });
      return {
        ...raw,
        priceBookSources: analyzedSources,
        priceBook: rebuilt.items.filter(isUsablePriceItem),
        priceBookRaw: rebuilt.raw,
        priceBookSource: rebuilt.source,
        settings: {
          ...raw.settings,
          ownerSetupComplete: true,
          instructionsReady: true,
          setupWelcomeSeen: true,
        },
      };
    });

    return NextResponse.json({
      setup: ownerSetupState(store),
      items: store.priceBook,
      source: store.priceBookSource,
      sources: store.priceBookSources,
      settings: store.settings,
    });
  }

  return NextResponse.json({ error: "Unknown setup action." }, { status: 400 });
}
