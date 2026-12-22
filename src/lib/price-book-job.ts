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
  return Promise.race([
    job.then((result) => ({ pending: false as const, result })),
    new Promise<{ pending: true; job: Promise<ApplyResult> }>((resolve) => {
      setTimeout(
        () => resolve({ pending: true, job }),
        PRICE_BOOK_HOST_RESPONSE_MS,
      );
    }),
  ]);
}
