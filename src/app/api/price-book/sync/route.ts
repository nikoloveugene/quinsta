import { NextResponse } from "next/server";
import { syncDriveSources } from "@/lib/price-book-apply";
import { refuseUnverified } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";

export const runtime = "nodejs";

function authorizeCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const header = request.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  if (!authorizeCron(request)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 401 });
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
