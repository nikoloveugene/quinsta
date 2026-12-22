import { NextResponse } from "next/server";
import { addUploadedFiles } from "@/lib/price-book-apply";
import { clarificationState } from "@/lib/price-book-clarify";
import { ownerSetupState } from "@/lib/owner-setup";
import { isModelQuotaError } from "@/lib/model-provider";
import { requireOwner } from "@/lib/require-viewer";
import { publicUploadError } from "@/lib/pdf-dom-polyfill";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit, uploadLimitError } from "@/lib/request-limits";

export const runtime = "nodejs";
export const maxDuration = 120;

function collectFiles(form: FormData): File[] {
  return [...form.getAll("file"), ...form.getAll("files")].filter(
    (entry): entry is File => entry instanceof File && entry.size > 0,
  );
}

export async function POST(request: Request) {
  try {
    return await handleUpload(request);
  } catch (err) {
    return NextResponse.json(
      {
        error: publicUploadError(err),
      },
      { status: isModelQuotaError(err) ? 429 : 500 },
    );
  }
}

async function handleUpload(request: Request) {
  const viewer = await requireOwner(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "price-book-upload", 12);
  if (limited) return limited;

  try {
    const form = await request.formData();
    const files = collectFiles(form);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "Choose one or more files to upload." },
        { status: 400 },
      );
    }

    const limitError = uploadLimitError(files);
    if (limitError) {
      return NextResponse.json({ error: limitError }, { status: 400 });
    }

    const payload = await Promise.all(
      files.map(async (file) => ({
        buffer: Buffer.from(await file.arrayBuffer()),
        fileName: file.name || "upload",
        mimeType: file.type || "application/octet-stream",
      })),
    );

    const result = await addUploadedFiles(payload);
    const setup = ownerSetupState(result.store);
    return NextResponse.json({
      items: result.store.priceBook,
      raw: result.store.priceBookRaw,
      source: result.store.priceBookSource,
      sources: result.store.priceBookSources,
      settings: result.store.settings,
      warnings: result.warnings,
      message: result.message,
      clarification: clarificationState(result.store),
      setup,
      analysisPending: setup.analysisPending,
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
