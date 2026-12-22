import { PRICE_BOOK_HOST_RESPONSE_MS } from "./model-provider";
import {
  analyzeSavedUploads,
  type ApplyResult,
} from "./price-book-apply";

let inFlight: Promise<ApplyResult> | null = null;

export function startPriceBookRead(): Promise<ApplyResult> {
  if (!inFlight) {
    inFlight = analyzeSavedUploads().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

export async function readPriceBookBeforeHostTimeout(): Promise<
  | { pending: false; result: ApplyResult }
  | { pending: true; job: Promise<ApplyResult> }
> {
  const job = startPriceBookRead();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      job.then((result) => ({ pending: false as const, result })),
      new Promise<{ pending: true; job: Promise<ApplyResult> }>((resolve) => {
        timer = setTimeout(
          () => resolve({ pending: true, job }),
          PRICE_BOOK_HOST_RESPONSE_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function streamPriceBookRead(
  job: Promise<ApplyResult>,
  toJson: (result: ApplyResult) => unknown,
  toError: (err: unknown) => unknown,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(" "));
        } catch {
          clearInterval(ping);
        }
      }, 1000);
      try {
        const result = await job;
        controller.enqueue(encoder.encode(JSON.stringify(toJson(result))));
      } catch (err) {
        controller.enqueue(encoder.encode(JSON.stringify(toError(err))));
      } finally {
        clearInterval(ping);
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
