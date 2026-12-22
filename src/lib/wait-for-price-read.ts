import { readApiJson } from "./read-api-json";
import type { OwnerSetupState } from "./owner-setup";
import { sameOriginWriteHeaders } from "./same-origin-write";
import type {
  PriceBookClarificationMessage,
  PriceBookSource,
  PriceItem,
} from "./types";

type PriceBookClarificationState = {
  pending: boolean;
  messages: PriceBookClarificationMessage[];
  modelAvailable: boolean;
};

const POLL_MS = 1500;
const POLL_LIMIT_MS = 90000;

export type PriceReadState = {
  items?: PriceItem[];
  source?: string;
  sources?: PriceBookSource[];
  setup?: OwnerSetupState;
  clarification?: PriceBookClarificationState;
  analysisPending?: boolean;
  message?: string;
  error?: string;
};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function waitForPriceRead(
  initial: PriceReadState,
): Promise<PriceReadState> {
  if (!initial.analysisPending && !initial.setup?.analysisPending) {
    return initial;
  }

  const started = Date.now();
  let lastRetry = started;
  while (Date.now() - started < POLL_LIMIT_MS) {
    await wait(POLL_MS);
    if (Date.now() - lastRetry >= 10000) {
      lastRetry = Date.now();
      await fetch("/api/price-book/analyze", {
        method: "POST",
        headers: sameOriginWriteHeaders(),
        credentials: "same-origin",
      }).catch(() => undefined);
    }
    const response = await fetch("/api/price-book", {
      cache: "no-store",
      credentials: "same-origin",
    });
    const data = await readApiJson<PriceReadState>(
      response,
      "Could not check the price read.",
    );
    if (!response.ok) {
      throw new Error(data.error || "Could not check the price read.");
    }
    if (!data.setup?.analysisPending) {
      return data;
    }
  }

  throw new Error("The file was saved. AI is still reading the prices. Try again.");
}
