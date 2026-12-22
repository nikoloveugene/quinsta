import { NextResponse } from "next/server";
import { ownerFilesReady, ownerSetupState } from "@/lib/owner-setup";
import { rebuildPriceBook } from "@/lib/price-book-rebuild";
import { resetOwnerSetup } from "@/lib/reset-owner-setup";
import { refuseUnverified } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { readStore, updateStore } from "@/lib/store";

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

    const store = await updateStore((raw) => {
      const sources = raw.priceBookSources.filter(
        (source) => source.kind !== "sample",
      );
      const rebuilt = rebuildPriceBook({
        ...raw,
        priceBookSources: sources,
      });
      return {
        ...raw,
        priceBookSources: sources,
        priceBook: rebuilt.items,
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
