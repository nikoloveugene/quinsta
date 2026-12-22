export type ModelProvider = "gemini" | "openai" | "anthropic";

export class ModelQuotaError extends Error {
  retryAt: Date | null;

  constructor(message: string, retryAt: Date | null) {
    super(message);
    this.name = "ModelQuotaError";
    this.retryAt = retryAt;
  }
}

export function geminiApiKey(): string | undefined {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    undefined
  );
}

export const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function preferredModelProvider(): ModelProvider | null {
  if (geminiApiKey()) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export function modelKeyAvailable(): boolean {
  return preferredModelProvider() !== null;
}

export function isModelQuotaError(error: unknown): error is ModelQuotaError {
  return error instanceof ModelQuotaError;
}

function parseRetryDelay(value: string | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  const seconds = trimmed.match(/^(\d+(?:\.\d+)?)s$/i);
  if (seconds) return Number(seconds[1]) * 1000;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return numeric > 1_000_000 ? numeric : numeric * 1000;
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}

function retryAtFromUnknown(payload: unknown, headers: Headers): Date | null {
  const retryAfter = headers.get("retry-after");
  const headerDelay = parseRetryDelay(retryAfter ?? undefined);
  if (headerDelay != null) return new Date(Date.now() + headerDelay);

  const text = JSON.stringify(payload ?? {});
  const delayMatch =
    text.match(/"retryDelay"\s*:\s*"([^"]+)"/i) ||
    text.match(/retry(?:Delay| in)?[:\s]+(\d+(?:\.\d+)?)\s*s/i);
  if (delayMatch) {
    const delay = parseRetryDelay(
      delayMatch[1].endsWith("s") ? delayMatch[1] : `${delayMatch[1]}s`,
    );
    if (delay != null) return new Date(Date.now() + delay);
  }

  const stampMatch =
    text.match(/"quotaResetTimeStamp"\s*:\s*"([^"]+)"/i) ||
    text.match(/"retryAt"\s*:\s*"([^"]+)"/i);
  if (stampMatch) {
    const stamp = Date.parse(stampMatch[1]);
    if (!Number.isNaN(stamp)) return new Date(stamp);
  }

  return null;
}

function formatRetryWhen(retryAt: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(retryAt);
}

export function quotaMessage(retryAt: Date | null): string {
  if (retryAt) {
    return `The AI token quota has been reached. Try again after ${formatRetryWhen(retryAt)}.`;
  }
  return "The AI token quota has been reached. Wait until the quota resets, then try again.";
}

function looksLikeQuota(status: number, payload: unknown): boolean {
  if (status === 429) return true;
  const text = JSON.stringify(payload ?? {}).toLowerCase();
  return (
    text.includes("resource_exhausted") ||
    text.includes("quota") ||
    text.includes("rate limit") ||
    text.includes("rate_limit") ||
    text.includes("too many requests")
  );
}

function modelErrorText(payload: unknown): string {
  return JSON.stringify(payload ?? {}).toLowerCase();
}

function looksLikeUnknownOrShutdownModel(
  status: number,
  payload: unknown,
): boolean {
  if (status === 404) return true;
  const text = modelErrorText(payload);
  return (
    text.includes("not found") ||
    text.includes("not_found") ||
    text.includes("is not supported") ||
    text.includes("unknown model") ||
    text.includes("shut down") ||
    text.includes("shutdown") ||
    text.includes("no longer available") ||
    text.includes("deprecated")
  );
}

export async function throwIfModelFailed(
  response: Response,
  provider: string,
): Promise<void> {
  if (response.ok) return;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (looksLikeQuota(response.status, payload)) {
    const retryAt = retryAtFromUnknown(payload, response.headers);
    throw new ModelQuotaError(quotaMessage(retryAt), retryAt);
  }
  throw new Error(`${provider} error ${response.status}`);
}

async function throwIfGeminiFailed(
  response: Response,
  model: string,
): Promise<void> {
  if (response.ok) return;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (looksLikeQuota(response.status, payload)) {
    const retryAt = retryAtFromUnknown(payload, response.headers);
    throw new ModelQuotaError(quotaMessage(retryAt), retryAt);
  }
  if (looksLikeUnknownOrShutdownModel(response.status, payload)) {
    throw new Error(
      `Gemini model ${model} is shut down or unknown. Set GEMINI_MODEL to a current model.`,
    );
  }
  const detail = geminiErrorDetail(payload);
  throw new Error(
    detail
      ? `Gemini error ${response.status} for model ${model}: ${detail}`
      : `Gemini error ${response.status} for model ${model}`,
  );
}

function geminiErrorDetail(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const error = (payload as { error?: { message?: unknown; status?: unknown } })
    .error;
  const message =
    typeof error?.message === "string"
      ? error.message
      : typeof error?.status === "string"
        ? error.status
        : "";
  return message
    .replace(/AIza[0-9A-Za-z_-]+/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export const DEFAULT_GEMINI_TIMEOUT_MS = 25000;
export const PRICE_BOOK_GEMINI_TIMEOUT_MS = 45000;
export const PRICE_BOOK_ROUTE_BUDGET_MS = 50000;
/** Follow-up model read after the file is already saved. */
export const PRICE_BOOK_ANALYZE_BUDGET_MS = 50000;
export const PRICE_BOOK_ANALYZE_GEMINI_TIMEOUT_MS = 45000;
/** Return JSON before the published host gateway gives up on the request. */
export const PRICE_BOOK_HOST_RESPONSE_MS = 8000;

export async function generateGeminiText(opts: {
  prompt: string;
  json?: boolean;
  image?: { mimeType: string; base64: string };
  timeoutMs?: number;
}): Promise<string> {
  const apiKey = geminiApiKey();
  if (!apiKey) throw new Error("Gemini key is not set.");

  const model = geminiModel();
  const parts: Array<Record<string, unknown>> = [{ text: opts.prompt }];
  if (opts.image) {
    parts.push({
      inlineData: {
        mimeType: opts.image.mimeType,
        data: opts.image.base64,
      },
    });
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: opts.json
          ? { responseMimeType: "application/json" }
          : undefined,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS),
    },
  );
  await throwIfGeminiFailed(response, model);
  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  return (
    data.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("") ?? ""
  );
}
