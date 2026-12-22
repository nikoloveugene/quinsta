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
const CONTINUE_MS = 55000;
const READ_LIMIT_MS = 180000;

export const PRICE_READ_STATUS = "Reading the saved price file…";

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

function stillPending(data: PriceReadState): boolean {
  return Boolean(data.analysisPending || data.setup?.analysisPending);
}

async function continuePriceRead(): Promise<PriceReadState | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CONTINUE_MS);
  try {
    const response = await fetch("/api/price-book/analyze?continue=1", {
      method: "POST",
      headers: sameOriginWriteHeaders(),
      credentials: "same-origin",
      signal: controller.signal,
    });
    const data = await readApiJson<PriceReadState>(
      response,
      "Could not read the saved price file.",
    );
    if (!response.ok) {
      throw new Error(data.error || "Could not read the saved price file.");
    }
    if (data.error && !data.setup && !data.items) {
      throw new Error(data.error);
    }
    return data;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return null;
    if (
      err instanceof Error &&
      (/timed out/i.test(err.message) ||
        /returned a page/i.test(err.message) ||
        /Could not read the saved price file/i.test(err.message))
    ) {
      return null;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function pollPriceRead(): Promise<PriceReadState> {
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
  return data;
}

export async function waitForPriceRead(
  initial: PriceReadState,
  onStatus?: (status: string) => void,
): Promise<PriceReadState> {
  if (!stillPending(initial)) {
    return initial;
  }

  onStatus?.(PRICE_READ_STATUS);
  const started = Date.now();
  let latest = initial;

  while (Date.now() - started < READ_LIMIT_MS) {
    onStatus?.(PRICE_READ_STATUS);
    const continued = await continuePriceRead();
    if (continued) {
      latest = continued;
      if (!stillPending(continued)) return continued;
    }

    const polled = await pollPriceRead();
    latest = polled;
    if (!stillPending(polled)) return polled;
    await wait(POLL_MS);
  }

  if (!stillPending(latest)) return latest;
  throw new Error(
    "Quinsta could not finish reading the saved file. Try again.",
  );
}
