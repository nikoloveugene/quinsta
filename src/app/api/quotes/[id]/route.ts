import { NextResponse } from "next/server";
import { refuseUnverified } from "@/lib/require-viewer";
import { readStore } from "@/lib/store";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const { id } = await context.params;
  const store = await readStore();
  const quote = store.quotes.find((q) => q.id === id);
  if (!quote) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }
  return NextResponse.json({ quote, settings: store.settings });
}
