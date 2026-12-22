import { NextResponse } from "next/server";
import { ingestPriceBookFile } from "@/lib/ingest";
import { joinSources, mergePriceBookItems } from "@/lib/price-book-merge";
import { priceBookToCsv } from "@/lib/seed";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { readStore, updateStore } from "@/lib/store";
import type { PriceItem } from "@/lib/types";

export const runtime = "nodejs";

const MAX_BYTES = 12 * 1024 * 1024;

function collectFiles(form: FormData): File[] {
  return [...form.getAll("file"), ...form.getAll("files")].filter(
    (entry): entry is File => entry instanceof File && entry.size > 0,
  );
}

export async function POST(request: Request) {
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

    const current = await readStore();
    let items: PriceItem[] = current.priceBook;
    const rawParts = current.priceBookRaw ? [current.priceBookRaw] : [];
    const sources: string[] = [];
    const warnings: string[] = [];
    const methods: string[] = [];

    for (const file of files) {
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await ingestPriceBookFile({
        buffer,
        fileName: file.name || "upload",
        mimeType: file.type || "application/octet-stream",
      });
      methods.push(result.method);
      warnings.push(...result.warnings);
      if (result.items.length === 0) {
        warnings.push(
          `No priced items found in ${result.source}. The file was kept as a source, but no lines were added.`,
        );
      } else {
        items = mergePriceBookItems(items, result.items);
      }
      if (result.raw.trim()) rawParts.push(result.raw);
      sources.push(result.source);
    }

    if (items.length === 0) {
      return NextResponse.json(
        {
          error:
            warnings[0] ||
            "No priced items found in those files. Try CSV/Excel, or a clearer photo.",
          warnings,
          source: sources.join(", "),
        },
        { status: 422 },
      );
    }

    const store = await updateStore((storeNow) => ({
      ...storeNow,
      priceBook: items,
      priceBookRaw: rawParts.join("\n\n") || priceBookToCsv(items),
      priceBookSource: joinSources(storeNow.priceBookSource, sources),
    }));

    return NextResponse.json({
      items: store.priceBook,
      raw: store.priceBookRaw,
      source: store.priceBookSource,
      settings: store.settings,
      method: methods.join(", "),
      warnings,
      message: `Loaded ${files.length} file${files.length === 1 ? "" : "s"}. Price book now has ${store.priceBook.length} items.`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Upload failed. Try another file.",
      },
      { status: 500 },
    );
  }
}
