import { NextResponse } from "next/server";
import { addUploadedFiles } from "@/lib/price-book-apply";
import { isModelQuotaError } from "@/lib/model-provider";
import { refuseUnverified } from "@/lib/require-viewer";
import { publicUploadError } from "@/lib/pdf-dom-polyfill";
import { refuseCrossSiteWrite } from "@/lib/request-guard";

export const runtime = "nodejs";

const MAX_BYTES = 12 * 1024 * 1024;

function collectFiles(form: FormData): File[] {
  return [...form.getAll("file"), ...form.getAll("files")].filter(
    (entry): entry is File => entry instanceof File && entry.size > 0,
  );
}

export async function POST(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  try {
    const form = await request.formData();
    const files = collectFiles(form);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "Choose one or more files to upload." },
        { status: 400 },
      );
    }

    const oversized = files.find((file) => file.size > MAX_BYTES);
    if (oversized) {
      return NextResponse.json(
        { error: `${oversized.name} is too large (max 12 MB).` },
        { status: 400 },
      );
    }

    const payload = await Promise.all(
      files.map(async (file) => ({
        buffer: Buffer.from(await file.arrayBuffer()),
        fileName: file.name || "upload",
        mimeType: file.type || "application/octet-stream",
      })),
    );

    const result = await addUploadedFiles(payload);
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
        error: publicUploadError(err),
      },
      { status: isModelQuotaError(err) ? 429 : 500 },
    );
  }
}
