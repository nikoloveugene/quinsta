import { NextResponse } from "next/server";
import { keepBackgroundWork } from "@/lib/keep-background-work";
import {
  isModelQuotaError,
  PRICE_BOOK_HOST_RESPONSE_MS,
} from "@/lib/model-provider";
import { ownerFilesReady, ownerSetupState } from "@/lib/owner-setup";
import {
  clarificationState,
  generatePriceBookFromSources,
} from "@/lib/price-book-clarify";
import { resetOwnerSetup } from "@/lib/reset-owner-setup";
import { refuseNonOwner, requireOwner } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";
import { readStore, updateStore } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  const denied = await refuseNonOwner(request);
  if (denied) return denied;

  try {
    const store = await readStore();
    return NextResponse.json({
      setup: ownerSetupState(store),
      items: store.priceBook,
      settings: store.settings,
      clarification: clarificationState(store),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Could not load setup.",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const viewer = await requireOwner(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  try {
    return await handleSetupPost(request, viewer.sub);
  } catch (err) {
    if (isModelQuotaError(err)) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not save that setup step.",
      },
      { status: 500 },
    );
  }
}

async function handleSetupPost(request: Request, viewerSub: string) {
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
    const limited = refuseUserRateLimit(viewerSub, "price-book-generate", 10);
    if (limited) return limited;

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

    try {
      const job = generatePriceBookFromSources();
      keepBackgroundWork(job);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        job.then((result) => ({ pending: false as const, result })),
        new Promise<{ pending: true }>((resolve) => {
          timer = setTimeout(
            () => resolve({ pending: true }),
            PRICE_BOOK_HOST_RESPONSE_MS,
          );
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (outcome.pending) {
        keepBackgroundWork(job);
        const store = await readStore();
        const setupAfter = ownerSetupState(store);
        return NextResponse.json({
          setup: setupAfter,
          items: store.priceBook,
          source: store.priceBookSource,
          sources: store.priceBookSources,
          settings: store.settings,
          warnings: [],
          confident: false,
          questions: [],
          clarification: clarificationState(store),
          analysisPending: true,
          message: "Reading the saved price file…",
        });
      }
      const result = outcome.result;
      const store = result.store;
      const setupAfter = ownerSetupState(store);
      return NextResponse.json({
        setup: setupAfter,
        items: store.priceBook,
        source: store.priceBookSource,
        sources: store.priceBookSources,
        settings: store.settings,
        warnings: result.warnings,
        confident: result.confident,
        questions: result.questions,
        clarification: clarificationState(store),
        analysisPending: setupAfter.analysisPending,
        message: setupAfter.analysisPending
          ? "Reading the saved price file…"
          : undefined,
      });
    } catch (err) {
      if (isModelQuotaError(err)) {
        return NextResponse.json({ error: err.message }, { status: 429 });
      }
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Could not generate the price book.",
        },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ error: "Unknown setup action." }, { status: 400 });
}
