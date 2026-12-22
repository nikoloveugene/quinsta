import { NextResponse } from "next/server";
import { clarificationState } from "@/lib/price-book-clarify";
import { keepBackgroundWork } from "@/lib/keep-background-work";
import { isModelQuotaError } from "@/lib/model-provider";
import { ownerSetupState } from "@/lib/owner-setup";
import {
  readPriceBookBeforeHostTimeout,
  startPriceBookRead,
  streamPriceBookRead,
} from "@/lib/price-book-job";
import { requireOwner } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";
import { readStore } from "@/lib/store";
import type { ApplyResult } from "@/lib/price-book-apply";

export const runtime = "nodejs";
export const maxDuration = 60;

function analyzePayload(
  store: Awaited<ReturnType<typeof readStore>>,
  extra: {
    warnings?: string[];
    message: string;
    analysisPending: boolean;
  },
) {
  return {
    items: store.priceBook,
    raw: store.priceBookRaw,
    source: store.priceBookSource,
    sources: store.priceBookSources,
    settings: store.settings,
    warnings: extra.warnings ?? [],
    message: extra.message,
    clarification: clarificationState(store),
    setup: ownerSetupState(store),
    analysisPending: extra.analysisPending,
    confident: !extra.analysisPending,
  };
}

function analyzeJson(
  store: Awaited<ReturnType<typeof readStore>>,
  extra: {
    warnings?: string[];
    message: string;
    analysisPending: boolean;
  },
) {
  return NextResponse.json(analyzePayload(store, extra));
}

function resultPayload(result: ApplyResult) {
  return analyzePayload(result.store, {
    warnings: result.warnings,
    message: result.message,
    analysisPending: ownerSetupState(result.store).analysisPending,
  });
}

function readErrorPayload(err: unknown) {
  return {
    error:
      err instanceof Error
        ? err.message
        : "Could not read the saved price file.",
  };
}

export async function POST(request: Request) {
  const viewer = await requireOwner(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-analyze", 40);
  if (limited) return limited;

  const continueRead =
    new URL(request.url).searchParams.get("continue") === "1";

  try {
    const job = startPriceBookRead();
    keepBackgroundWork(job);

    if (continueRead) {
      return streamPriceBookRead(job, resultPayload, readErrorPayload);
    }

    const outcome = await readPriceBookBeforeHostTimeout();
    if (outcome.pending) {
      keepBackgroundWork(outcome.job);
      const store = await readStore();
      return analyzeJson(store, {
        message: "Reading the saved price file…",
        analysisPending: true,
      });
    }
    const result = outcome.result;
    return analyzeJson(result.store, {
      warnings: result.warnings,
      message: result.message,
      analysisPending: ownerSetupState(result.store).analysisPending,
    });
  } catch (err) {
    if (isModelQuotaError(err)) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    return NextResponse.json(readErrorPayload(err), { status: 500 });
  }
}
