import { extractUploadText } from "./extract-upload-text";
import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  modelKeyAvailable,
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

const MODEL_FAILED_QUESTION =
  "AI could not finish reading this source. The file was kept, and the price book was not updated. Which items and prices should I use?";

const UNCLEAR_QUESTION =
  "Some prices or services in this file are unclear. Which items and prices should go in the price book?";

const PRICE_BOOK_PROMPT = `You read a shop price source and decide whether you can build an accurate price book.

Return JSON:
{"confident":true,"questions":[],"items":[{"sku":"","name":"","category":"","unit":"","price":0,"keywords":[],"notes":""}]}

Rules:
- Set confident to true only when the source is clear and every price you return is accurate.
- If anything is unclear, ambiguous, missing a price, or could be read more than one way, set confident to false, return follow-up questions for the shop owner, and return an empty items array.
- Ask specific questions. Do not guess.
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
  const match = raw.match(/\{[\s\S]*\}/);
  let parsed: {
    confident?: unknown;
    questions?: unknown;
    items?: unknown;
  } = {};
  try {
    parsed = JSON.parse(match?.[0] ?? "{}") as typeof parsed;
  } catch {
    parsed = {};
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
      questions: questions.length > 0 ? questions : [UNCLEAR_QUESTION],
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
): Promise<string> {
  return generateGeminiText({
    json: true,
    prompt: analysisPrompt(text, clarification),
  });
}

async function analyzePriceBookWithOpenAI(
  text: string,
  clarification: PriceBookClarificationMessage[],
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
    signal: AbortSignal.timeout(25000),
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
): Promise<PriceBookAnalysis> {
  if (!text.trim()) {
    return {
      items: [],
      method,
      warnings: [
        "Could not read text from that source. The file was kept. The price book was not written.",
      ],
      confident: false,
      questions: [
        "I could not read text from that file. Can you upload a clearer file, or type the items and prices?",
      ],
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
    const raw = geminiApiKey()
      ? await analyzePriceBookWithGemini(text, clarification)
      : await analyzePriceBookWithOpenAI(text, clarification);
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
      warnings: [
        "Price-book analysis could not use the model. The price book was not written from mapped file rows.",
      ],
      confident: false,
      questions: [MODEL_FAILED_QUESTION],
    };
  }
}

export async function ingestPriceBookFile(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  clarification?: PriceBookClarificationMessage[];
}): Promise<IngestResult> {
  const extracted = await extractUploadText(opts);
  const analyzed = await analyzePriceBookText(
    extracted.text,
    extracted.method,
    opts.clarification ?? [],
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
