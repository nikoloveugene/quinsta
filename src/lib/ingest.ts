import { extractUploadText } from "./extract-upload-text";
import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  modelKeyAvailable,
  PRICE_BOOK_ANALYZE_GEMINI_TIMEOUT_MS,
  PRICE_BOOK_ROUTE_BUDGET_MS,
  throwIfModelFailed,
} from "./model-provider";
import { isUsablePriceItem } from "./price-book-parse";
import type { PriceBookClarificationMessage, PriceItem } from "./types";

export { classifyUpload, extractUploadText } from "./extract-upload-text";

export type IngestResult = {
  items: PriceItem[];
  raw: string;
  source: string;
  method: string;
  warnings: string[];
  confident: boolean;
  questions: string[];
};

export type PriceBookAnalysis = {
  items: PriceItem[];
  method: string;
  warnings: string[];
  confident: boolean;
  questions: string[];
};

const NO_MODEL_WARNING =
  "AI cannot read this source because no model key is set. The file was kept. The price book was not written from mapped file rows.";

const PRICE_BOOK_PROMPT = `You read a shop price source and decide whether you can build an accurate price book.

Return JSON:
{"confident":true,"questions":[],"items":[{"sku":"","name":"","category":"","unit":"","price":0,"keywords":[],"notes":""}]}

Rules:
- Set confident to true only when the source is clear and every price you return is accurate.
- If anything is unclear, ambiguous, missing a price, or could be read more than one way, set confident to false, return follow-up questions for the shop owner, and return an empty items array.
- Each question must name the exact item, price, unit, or quote the conflicting source lines.
- Do not ask a generic question such as which items and prices to use.
- Do not ask the owner to retype the whole price list.
- Do not guess.
- Only include items and prices that appear in the source or in the owner's answers.
- Do not invent a price.
- Skip headers, page markers, and lines with no price.`;

function priceAppearsInSource(price: number, source: string): boolean {
  const compact = source.replace(/,/g, "");
  const asFixed = price.toFixed(2);
  const asInt = Number.isInteger(price) ? String(price) : "";
  return (
    compact.includes(String(price)) ||
    compact.includes(asFixed) ||
    (asInt !== "" && compact.includes(asInt))
  );
}

function groundModelItems(items: unknown, source: string): PriceItem[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((entry, index) => {
    const item = (entry ?? {}) as Partial<PriceItem>;
    const price = Number(item.price);
    const name = String(item.name ?? "").trim();
    if (!name || !Number.isFinite(price) || price <= 0) return [];
    if (!priceAppearsInSource(price, source)) return [];
    const next: PriceItem = {
      sku: String(item.sku ?? "").trim() || `ITEM-${index + 1}`,
      name,
      category: String(item.category ?? "").trim() || "General",
      unit: String(item.unit ?? "").trim() || "each",
      price,
      keywords: Array.isArray(item.keywords)
        ? item.keywords.map((keyword) => String(keyword))
        : name.toLowerCase().split(/\s+/).filter(Boolean),
      notes: item.notes ? String(item.notes) : undefined,
    };
    return isUsablePriceItem(next) ? [next] : [];
  });
}

function cleanQuestions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((question) => String(question ?? "").trim())
    .filter(Boolean)
    .slice(0, 8);
}

function sourceLines(source: string): string[] {
  return source
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(
      (line) =>
        line &&
        !/^--\s*\d+\s+of\s+\d+\s*--$/i.test(line) &&
        !/^(sku|name|service|item|unit|price|category)(\s*,\s*(sku|name|service|item|unit|price|category))+$/i.test(
          line,
        ),
    );
}

function looksLikePriceRow(line: string): boolean {
  return (
    /[,|\t]/.test(line) ||
    /\$\s*\d/.test(line) ||
    /\b(hour|hr|yard|visit|job|each|sq|ft|week|month)\b/i.test(line)
  );
}

function compactPriceLine(line: string): string {
  return line.replace(/(\d),(\d{3})\b/g, "$1$2").replace(/,/g, " ");
}

function linePrice(line: string): string | null {
  const compact = compactPriceLine(line);
  const dollar = compact.match(/\$\s*\d+(?:\.\d{1,2})?/);
  if (dollar) return dollar[0].replace(/\s+/g, "");
  const decimal = compact.match(/\b\d+\.\d{2}\b/);
  if (decimal) return decimal[0];
  if (!looksLikePriceRow(line)) return null;
  const nums = [...compact.matchAll(/\b\d+(?:\.\d{1,2})?\b/g)];
  return nums.at(-1)?.[0] ?? null;
}

function lineName(line: string): string {
  return compactPriceLine(line)
    .replace(/\$?\d+(?:\.\d{1,2})?/g, " ")
    .replace(/[,|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGenericQuestion(question: string): boolean {
  const text = question.toLowerCase();
  return (
    text.includes("which items and prices") ||
    text.includes("retype") ||
    text.includes("whole price list") ||
    text.includes("type the items and prices") ||
    text.includes("some prices or services") ||
    text.includes("could not finish reading")
  );
}

function questionIsSpecific(question: string, source: string): boolean {
  if (!question || isGenericQuestion(question)) return false;
  const lower = question.toLowerCase();
  const lines = sourceLines(source);
  if (lines.some((line) => line.length >= 8 && lower.includes(line.toLowerCase()))) {
    return true;
  }
  if (
    lines.some((line) => {
      const name = lineName(line).toLowerCase();
      return name.length >= 4 && lower.includes(name);
    })
  ) {
    return true;
  }
  return /\$?\d+(?:\.\d{1,2})?/.test(question) && /(price|unit|hour|yard|visit|job|item|line)/i.test(question);
}

export function specificAmbiguityQuestions(
  source: string,
  modelQuestions: string[] = [],
): string[] {
  const specific = modelQuestions.filter((question) =>
    questionIsSpecific(question, source),
  );
  if (specific.length > 0) return specific.slice(0, 8);

  const lines = sourceLines(source);
  const questions: string[] = [];
  const byName = new Map<string, string[]>();

  for (const line of lines) {
    const name = lineName(line);
    const price = linePrice(line);
    if (name) {
      const key = name.toLowerCase();
      byName.set(key, [...(byName.get(key) ?? []), line]);
    }
    if (name && !price && looksLikePriceRow(line)) {
      questions.push(
        `The source line "${line}" has an item name but no price. What price should I use for ${name}?`,
      );
    } else if (
      price &&
      name &&
      !/\b(hour|hr|yard|visit|job|each|sq|ft|week|month)\b/i.test(line)
    ) {
      questions.push(
        `The source line "${line}" has a price but no clear unit. Is ${name} priced per hour, visit, yard, or job?`,
      );
    }
  }

  for (const group of byName.values()) {
    const prices = [...new Set(group.map(linePrice).filter(Boolean))];
    if (group.length > 1 && prices.length > 1) {
      questions.push(
        `These source lines conflict: ${group.map((line) => `"${line}"`).join(" and ")}. Which item name, price, or unit should I use?`,
      );
    }
  }

  if (questions.length > 0) return [...new Set(questions)].slice(0, 8);

  const sample = (lines.filter(looksLikePriceRow).length > 0
    ? lines.filter(looksLikePriceRow)
    : lines
  ).slice(0, 4);
  if (sample.length === 0) {
    return [
      "The source text has no readable price lines. Upload a clearer file that shows each item name, unit, and price.",
    ];
  }
  return [
    `I could not confirm these source lines: ${sample.map((line) => `"${line}"`).join("; ")}. Which of those lines has the wrong item name, price, or unit?`,
  ];
}

function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

function isHighDemandError(err: unknown): boolean {
  if (!(err instanceof Error) || isModelQuotaError(err)) return false;
  const text = err.message.toLowerCase();
  return (
    text.includes("gemini error 503") ||
    text.includes("high demand") ||
    text.includes("unavailable")
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function modelFailureMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "The model call failed.";
  const detail = isTimeoutError(err)
    ? "The Gemini call timed out before the price read finished."
    : raw;
  return `AI could not read this source. ${detail} The file was kept, and the price book was not updated.`;
}

function routeDeadline(startedAt = Date.now()): number {
  return startedAt + PRICE_BOOK_ROUTE_BUDGET_MS;
}

function timeoutError(): Error {
  const err = new Error("The Gemini call timed out before the price read finished.");
  err.name = "TimeoutError";
  return err;
}

function attemptTimeoutMs(deadline: number): number {
  const remaining = deadline - Date.now() - 1500;
  if (remaining < 3000) throw timeoutError();
  return Math.min(PRICE_BOOK_ANALYZE_GEMINI_TIMEOUT_MS, remaining);
}

function emptyModelReplyMessage(): string {
  return "AI could not read this source. The model returned an empty reply. The file was kept, and the price book was not updated.";
}

function invalidModelReplyMessage(): string {
  return "AI could not read this source. The model reply was not valid JSON. The file was kept, and the price book was not updated.";
}

function parseModelJson(raw: string): {
  confident?: unknown;
  questions?: unknown;
  items?: unknown;
} | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as {
      confident?: unknown;
      questions?: unknown;
      items?: unknown;
    };
  } catch {
    return null;
  }
}

export function clarificationContext(
  text: string,
  clarification: PriceBookClarificationMessage[] = [],
): string {
  const answers = clarification
    .filter((message) => message.role === "owner")
    .map((message) => message.content.trim())
    .filter(Boolean);
  if (answers.length === 0) return text;
  return `${text}\n\nOwner answers:\n${answers.join("\n")}`;
}

export function interpretPriceBookModelReply(
  raw: string,
  source: string,
): PriceBookAnalysis {
  const parsed = parseModelJson(raw);
  if (!parsed) {
    return {
      items: [],
      method: "model",
      warnings: [invalidModelReplyMessage()],
      confident: false,
      questions: [],
    };
  }

  const questions = cleanQuestions(parsed.questions);
  const grounded = groundModelItems(parsed.items, source);
  const confident = parsed.confident === true && questions.length === 0;

  if (!confident || grounded.length === 0) {
    return {
      items: [],
      method: "model",
      warnings: [
        "AI is not confident the source prices are clear. The price book was not written.",
      ],
      confident: false,
      questions: specificAmbiguityQuestions(source, questions),
    };
  }

  return {
    items: grounded,
    method: "model",
    warnings: [],
    confident: true,
    questions: [],
  };
}

function analysisPrompt(
  text: string,
  clarification: PriceBookClarificationMessage[],
): string {
  const history = clarification
    .map((message) =>
      message.role === "owner"
        ? `Owner: ${message.content}`
        : `Quinsta: ${message.content}`,
    )
    .join("\n");
  return `${PRICE_BOOK_PROMPT}\n\nSource:\n${text}${
    history ? `\n\nOwner setup chat:\n${history}` : ""
  }`;
}

async function analyzePriceBookWithGemini(
  text: string,
  clarification: PriceBookClarificationMessage[],
  timeoutMs: number,
): Promise<string> {
  return generateGeminiText({
    json: true,
    prompt: analysisPrompt(text, clarification),
    timeoutMs,
  });
}

const HIGH_DEMAND_RETRIES = 3;
const HIGH_DEMAND_WAIT_MS = 1500;

async function readPriceBookWithModel(
  text: string,
  clarification: PriceBookClarificationMessage[],
  deadline: number,
): Promise<string> {
  const read = () => {
    const timeoutMs = attemptTimeoutMs(deadline);
    return geminiApiKey()
      ? analyzePriceBookWithGemini(text, clarification, timeoutMs)
      : analyzePriceBookWithOpenAI(text, clarification, timeoutMs);
  };

  let timeoutRetried = false;
  let highDemandRetries = 0;

  while (true) {
    try {
      return await read();
    } catch (err) {
      if (isModelQuotaError(err)) throw err;

      if (isTimeoutError(err) && !timeoutRetried && deadline - Date.now() >= 10000) {
        timeoutRetried = true;
        continue;
      }

      if (
        isHighDemandError(err) &&
        highDemandRetries < HIGH_DEMAND_RETRIES &&
        deadline - Date.now() > HIGH_DEMAND_WAIT_MS + 3000
      ) {
        highDemandRetries += 1;
        await wait(HIGH_DEMAND_WAIT_MS);
        continue;
      }

      throw err;
    }
  }
}

async function analyzePriceBookWithOpenAI(
  text: string,
  clarification: PriceBookClarificationMessage[],
  timeoutMs: number,
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return "";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: PRICE_BOOK_PROMPT },
        {
          role: "user",
          content: analysisPrompt(text, clarification),
        },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  await throwIfModelFailed(response, "OpenAI");
  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  return data.choices[0]?.message?.content ?? "";
}

export async function analyzePriceBookText(
  text: string,
  method = "text",
  clarification: PriceBookClarificationMessage[] = [],
  deadline = routeDeadline(),
): Promise<PriceBookAnalysis> {
  if (!text.trim()) {
    return {
      items: [],
      method,
      warnings: [
        "Could not read text from that source. The file was kept. The price book was not written.",
      ],
      confident: false,
      questions: [],
    };
  }

  if (!modelKeyAvailable()) {
    return {
      items: [],
      method,
      warnings: [NO_MODEL_WARNING],
      confident: false,
      questions: [],
    };
  }

  const groundedSource = clarificationContext(text, clarification);

  try {
    const raw = await readPriceBookWithModel(text, clarification, deadline);
    if (!raw.trim()) {
      return {
        items: [],
        method,
        warnings: [emptyModelReplyMessage()],
        confident: false,
        questions: [],
      };
    }
    if (!parseModelJson(raw)) {
      return {
        items: [],
        method,
        warnings: [invalidModelReplyMessage()],
        confident: false,
        questions: [],
      };
    }
    const interpreted = interpretPriceBookModelReply(raw, groundedSource);
    return {
      ...interpreted,
      method: interpreted.confident ? `${method}+model` : method,
    };
  } catch (err) {
    if (isModelQuotaError(err)) throw err;
    return {
      items: [],
      method,
      warnings: [modelFailureMessage(err)],
      confident: false,
      questions: [],
    };
  }
}

export async function ingestPriceBookFile(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  clarification?: PriceBookClarificationMessage[];
  deadline?: number;
}): Promise<IngestResult> {
  const deadline = opts.deadline ?? routeDeadline();
  const extracted = await extractUploadText(opts);
  const analyzed = await analyzePriceBookText(
    extracted.text,
    extracted.method,
    opts.clarification ?? [],
    deadline,
  );

  return {
    items: analyzed.confident ? analyzed.items : [],
    raw: extracted.text,
    source: opts.fileName,
    method: analyzed.method,
    warnings: [...extracted.warnings, ...analyzed.warnings],
    confident: analyzed.confident,
    questions: analyzed.questions,
  };
}

export { NO_MODEL_WARNING };
