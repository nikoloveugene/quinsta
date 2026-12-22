import { after, NextResponse } from "next/server";
import { clarificationState } from "@/lib/price-book-clarify";
import { isModelQuotaError } from "@/lib/model-provider";
import { ownerSetupState } from "@/lib/owner-setup";
import { readPriceBookBeforeHostTimeout } from "@/lib/price-book-job";
import { requireOwner } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";
import { readStore } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 60;

function analyzeJson(
  store: Awaited<ReturnType<typeof readStore>>,
  extra: {
    warnings?: string[];
    message: string;
    analysisPending: boolean;
  },
) {
  return NextResponse.json({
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
  });
}

export async function POST(request: Request) {
  const viewer = await requireOwner(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-analyze", 20);
  if (limited) return limited;

  try {
    const outcome = await readPriceBookBeforeHostTimeout();
    if (outcome.pending) {
      after(() => outcome.job.then(() => undefined).catch(() => undefined));
      const store = await readStore();
      return analyzeJson(store, {
        message: "The file was saved. AI is still reading the prices.",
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
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not read the saved price file.",
      },
      { status: 500 },
    );
  }
}
