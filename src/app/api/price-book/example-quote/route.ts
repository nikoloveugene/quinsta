import { NextResponse } from "next/server";
import { generateQuote } from "@/lib/quote-engine";
import { buildPdfFileName, buildQuoteName } from "@/lib/quote-name";
import { buildQuotePdf } from "@/lib/quote-pdf";
import { quoteRules } from "@/lib/quote-rules";
import { isModelQuotaError } from "@/lib/model-provider";
import { requireViewer } from "@/lib/require-viewer";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { refuseUserRateLimit } from "@/lib/request-limits";
import { readStore } from "@/lib/store";
import type { Quote } from "@/lib/types";

export const runtime = "nodejs";

const EXAMPLE_JOB =
  "Spring cleanup for front and back yard, 3 yards of mulch in the front beds, 6 hours shrub trim along the driveway, and fertilize the lawn.";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseUserRateLimit(viewer.sub, "example-quote", 8);
  if (limited) return limited;

  try {
    const store = await readStore();
    const draft = await generateQuote(
      {
        customerName: "Example customer",
        customerEmail: "example@quinsta.local",
        customerPhone: "",
        jobDescription: EXAMPLE_JOB,
      },
      store.priceBook,
      quoteRules(store.settings),
    );

    if (!draft) {
      return NextResponse.json(
        {
          error:
            "The current price book cannot price the example job. Add the missing lines, then try again.",
        },
        { status: 422 },
      );
    }

    const quoteName = buildQuoteName(draft.lineItems);
    const pdfFileName = buildPdfFileName(quoteName);
    const quote: Quote = {
      ...draft,
      id: `example_${Date.now()}`,
      createdAt: new Date().toISOString(),
      status: "sent",
      quoteName,
      pdfFileName,
    };
    const pdf = buildQuotePdf(quote, store.settings);

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${pdfFileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not generate the example quote.",
      },
      { status: isModelQuotaError(err) ? 429 : 500 },
    );
  }
}
