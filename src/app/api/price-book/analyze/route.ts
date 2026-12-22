import { NextResponse } from "next/server";
import { analyzeSavedUploads } from "@/lib/price-book-apply";
import { clarificationState } from "@/lib/price-book-clarify";
import { isModelQuotaError } from "@/lib/model-provider";
import { ownerSetupState } from "@/lib/owner-setup";
import { requireOwner } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const viewer = await requireOwner(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-analyze", 20);
  if (limited) return limited;

  try {
    const result = await analyzeSavedUploads();
    return NextResponse.json({
      items: result.store.priceBook,
      raw: result.store.priceBookRaw,
      source: result.store.priceBookSource,
      sources: result.store.priceBookSources,
      settings: result.store.settings,
      warnings: result.warnings,
      message: result.message,
      clarification: clarificationState(result.store),
      setup: ownerSetupState(result.store),
      analysisPending: ownerSetupState(result.store).analysisPending,
      confident: !ownerSetupState(result.store).analysisPending,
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
