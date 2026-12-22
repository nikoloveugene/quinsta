import { NextResponse } from "next/server";
import { fetchGoogleSource } from "@/lib/google-drive";
import { extractUploadText } from "@/lib/extract-upload-text";
import {
  analyzeQuoteFormatWithModel,
  unanalyzedQuoteFormat,
  type QuoteFormatProfile,
} from "@/lib/quote-format";
import { isModelQuotaError } from "@/lib/model-provider";
import { requireViewer } from "@/lib/require-viewer";
import { publicUploadError } from "@/lib/pdf-dom-polyfill";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";
import { updateStore } from "@/lib/store";
import { withTimeout } from "@/lib/with-timeout";

export const runtime = "nodejs";

const MAX_BYTES = 12 * 1024 * 1024;

async function saveTemplate(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}) {
  const extracted = await withTimeout(
    extractUploadText(opts),
    20000,
    `${opts.fileName} took too long to read.`,
  );
  if (!extracted.text.trim()) {
    throw new Error(
      extracted.warnings[0] ||
        "Could not read that quote file. Try a PDF, Word, or Google Doc.",
    );
  }

  let profile: QuoteFormatProfile;
  try {
    profile = await withTimeout(
      analyzeQuoteFormatWithModel(extracted.text, opts.fileName),
      25000,
      "Quote format analysis took too long.",
    );
  } catch (err) {
    if (isModelQuotaError(err)) {
      profile = unanalyzedQuoteFormat(extracted.text, opts.fileName, err.message);
      const store = await updateStore((current) => ({
        ...current,
        settings: {
          ...current.settings,
          quoteTemplate: JSON.stringify(profile),
          quoteTemplateSource: opts.fileName,
        },
      }));
      throw Object.assign(err, {
        saved: {
          settings: store.settings,
          source: store.settings.quoteTemplateSource,
          analyzed: false,
          limit: err.message,
        },
      });
    }
    profile = unanalyzedQuoteFormat(
      extracted.text,
      opts.fileName,
      err instanceof Error
        ? `${err.message} The file was saved, and later quotes still use the default format.`
        : "Quote format analysis failed. The file was saved, and later quotes still use the default format.",
    );
  }
  const store = await updateStore((current) => ({
    ...current,
    settings: {
      ...current.settings,
      quoteTemplate: JSON.stringify(profile),
      quoteTemplateSource: opts.fileName,
    },
  }));

  return {
    settings: store.settings,
    warnings: [
      ...extracted.warnings,
      ...(profile.analyzed ? [] : [profile.limit || "AI did not analyze this quote file."]),
    ],
    source: store.settings.quoteTemplateSource,
    analyzed: profile.analyzed,
    limit: profile.limit || null,
  };
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "quote-template", 10);
  if (limited) return limited;

  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as { url?: string };
      const url = body.url?.trim() ?? "";
      if (!url) {
        return NextResponse.json(
          { error: "Paste a Google Doc, PDF, or Drive link." },
          { status: 400 },
        );
      }
      const fetched = await fetchGoogleSource(url);
      const result = await saveTemplate({
        buffer: fetched.buffer,
        fileName: fetched.fileName,
        mimeType: fetched.mimeType,
      });
      return NextResponse.json(result);
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!file || !(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Choose the quote file you use today." },
        { status: 400 },
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: `${file.name} is too large (max 12 MB).` },
        { status: 400 },
      );
    }

    const result = await saveTemplate({
      buffer: Buffer.from(await file.arrayBuffer()),
      fileName: file.name || "quote",
      mimeType: file.type || "application/octet-stream",
    });
    return NextResponse.json(result);
  } catch (err) {
    if (isModelQuotaError(err)) {
      const saved = (err as { saved?: Record<string, unknown> }).saved;
      return NextResponse.json(
        {
          error: err.message,
          ...(saved ?? {}),
        },
        { status: 429 },
      );
    }
    return NextResponse.json(
      {
        error: publicUploadError(err, "Could not read that quote file."),
      },
      { status: 422 },
    );
  }
}
