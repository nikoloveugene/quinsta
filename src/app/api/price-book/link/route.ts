import { NextResponse } from "next/server";
import { addDriveLink } from "@/lib/price-book-apply";
import { isModelQuotaError } from "@/lib/model-provider";
import { requireViewer } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-link", 8);
  if (limited) return limited;

  try {
    const body = (await request.json()) as { url?: string };
    const url = body.url?.trim() ?? "";
    if (!url) {
      return NextResponse.json(
        { error: "Paste a Google Doc, Google Sheet, or Google Drive link." },
        { status: 400 },
      );
    }

    const result = await addDriveLink(url);
    return NextResponse.json({
      items: result.store.priceBook,
      raw: result.store.priceBookRaw,
      source: result.store.priceBookSource,
      sources: result.store.priceBookSources,
      settings: result.store.settings,
      warnings: result.warnings,
      message: result.message,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not read that Google link.",
      },
      { status: isModelQuotaError(err) ? 429 : 422 },
    );
  }
}
