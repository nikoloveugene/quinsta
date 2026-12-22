import { NextResponse } from "next/server";
import { isModelQuotaError } from "@/lib/model-provider";
import { ownerSetupState } from "@/lib/owner-setup";
import {
  answerPriceBookClarification,
  clarificationState,
} from "@/lib/price-book-clarify";
import { refuseUnverified, requireViewer } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import {
  MAX_MESSAGE_LENGTH,
  refuseUserRateLimit,
  textTooLong,
} from "@/lib/request-limits";
import { readStore } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const store = await readStore();
  return NextResponse.json({
    clarification: clarificationState(store),
    setup: ownerSetupState(store),
    items: store.priceBook,
  });
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-clarify", 20);
  if (limited) return limited;

  const body = (await request.json().catch(() => ({}))) as {
    message?: string;
  };
  const message = body.message?.trim() ?? "";
  if (!message) {
    return NextResponse.json(
      { error: "Answer the question so Quinsta can finish the price book." },
      { status: 400 },
    );
  }
  if (textTooLong(message, MAX_MESSAGE_LENGTH)) {
    return NextResponse.json(
      { error: "That answer is too long." },
      { status: 400 },
    );
  }

  try {
    const result = await answerPriceBookClarification(message);
    return NextResponse.json({
      items: result.store.priceBook,
      raw: result.store.priceBookRaw,
      source: result.store.priceBookSource,
      sources: result.store.priceBookSources,
      settings: result.store.settings,
      setup: ownerSetupState(result.store),
      warnings: result.warnings,
      confident: result.confident,
      questions: result.questions,
      clarification: clarificationState(result.store),
      message: result.confident
        ? `Price book updated. Quinsta now understands ${result.store.priceBook.length} lines.`
        : "Quinsta still needs a clearer answer before it writes the price book.",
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
            : "Could not continue the price book questions.",
      },
      { status: 500 },
    );
  }
}
