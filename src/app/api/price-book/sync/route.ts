import { NextResponse } from "next/server";
import { syncDriveSources } from "@/lib/price-book-apply";
import { clarificationState } from "@/lib/price-book-clarify";
import { refuseUnverified } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";

export const runtime = "nodejs";

function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  if (!cronAuthorized(request)) {
    return NextResponse.json(
      { error: "Use POST to refresh source files." },
      { status: 405, headers: { Allow: "POST" } },
    );
  }
  return runSync();
}

export async function POST(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;
  return runSync();
}

async function runSync() {
  try {
    const result = await syncDriveSources();
    return NextResponse.json({
      items: result.store.priceBook,
      raw: result.store.priceBookRaw,
      source: result.store.priceBookSource,
      sources: result.store.priceBookSources,
      settings: result.store.settings,
      warnings: result.warnings,
      changed: result.changed,
      message: result.message,
      clarification: clarificationState(result.store),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Could not refresh source files.",
      },
      { status: 500 },
    );
  }
}
