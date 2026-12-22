import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  modelKeyAvailable as providerKeyAvailable,
  throwIfModelFailed,
} from "./model-provider";
import { clipEmailJobText } from "./request-limits";
import type { BusinessSettings, Quote, QuoteLineItem } from "./types";

export type QuoteLayoutBlock =
  | { type: "static"; text: string }
  | { type: "customerName" }
  | { type: "job" }
  | { type: "quoteName" }
  | { type: "lineItems"; linePattern: string }
  | { type: "total"; label: string }
  | { type: "assumptions"; heading: string }
  | { type: "exclusions"; heading: string };

export type QuoteFormatProfile = {
  analyzed: boolean;
  sourceName: string;
  sampleText: string;
  blocks?: QuoteLayoutBlock[];
  limit?: string;
};

const NO_KEY_LIMIT =
  "No model key is set. The quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format.";

function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

export function modelKeyAvailable(): boolean {
  return providerKeyAvailable();
}

export function unanalyzedQuoteFormat(
  text: string,
  sourceName: string,
  limit = NO_KEY_LIMIT,
): QuoteFormatProfile {
  return {
    analyzed: false,
    sourceName,
    sampleText: text.trim(),
    limit,
  };
}

function isBlock(value: unknown): value is QuoteLayoutBlock {
  if (!value || typeof value !== "object") return false;
  const block = value as QuoteLayoutBlock;
  if (block.type === "static") return typeof block.text === "string";
  if (block.type === "lineItems") return typeof block.linePattern === "string";
  if (block.type === "total") return typeof block.label === "string";
  if (block.type === "assumptions" || block.type === "exclusions") {
    return typeof block.heading === "string";
  }
  return (
    block.type === "customerName" ||
    block.type === "job" ||
    block.type === "quoteName"
  );
}

function parseModelLayout(raw: string): QuoteLayoutBlock[] | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  const parsed = JSON.parse(match[0]) as { blocks?: unknown };
  if (!Array.isArray(parsed.blocks) || parsed.blocks.length === 0) return null;
  const blocks = parsed.blocks.filter(isBlock);
  if (!blocks.some((block) => block.type === "lineItems")) return null;
  return blocks.length > 0 ? blocks : null;
}

async function analyzeWithOpenAI(
  text: string,
  apiKey: string,
): Promise<QuoteLayoutBlock[] | null> {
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
        {
          role: "system",
          content:
            "You extract the formatting of a shop quote. Return JSON only: {\"blocks\":[...]}. Keep the sample's wording, order, labels, and line-item pattern. Replace customer-specific names, job text, priced lines, and the total with slots. Use blocks of type static, customerName, job, quoteName, lineItems, total, assumptions, exclusions. A static block keeps reusable original text. A lineItems block has linePattern using {name} {sku} {quantity} {unit} {unitPrice} {lineTotal} and must match one priced line from the sample. A total block has the sample's total label. Do not invent a new layout.",
        },
        {
          role: "user",
          content: text,
        },
      ],
    }),
  });
  await throwIfModelFailed(response, "OpenAI");
  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  return parseModelLayout(data.choices[0]?.message?.content ?? "");
}

async function analyzeWithGemini(text: string): Promise<QuoteLayoutBlock[] | null> {
  const raw = await generateGeminiText({
    json: true,
    prompt: `Extract the formatting of this shop quote. Return JSON only: {"blocks":[...]}. Keep the sample's wording, order, labels, and line-item pattern. Replace customer-specific names, job text, priced lines, and the total with slots. Use blocks of type static, customerName, job, quoteName, lineItems, total, assumptions, exclusions. A static block keeps reusable original text. A lineItems block has linePattern using {name} {sku} {quantity} {unit} {unitPrice} {lineTotal} and must match one priced line from the sample. A total block has the sample's total label. Do not invent a new layout.\n\n${text}`,
  });
  return parseModelLayout(raw);
}

async function analyzeWithAnthropic(
  text: string,
  apiKey: string,
): Promise<QuoteLayoutBlock[] | null> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL ?? "claude-3-5-haiku-latest",
      max_tokens: 2048,
      messages: [
        {
          role: "user",
          content: `Extract the formatting of this shop quote. Return JSON only: {"blocks":[...]}. Keep the sample's wording, order, labels, and line-item pattern. Replace customer-specific names, job text, priced lines, and the total with slots. Use blocks of type static, customerName, job, quoteName, lineItems, total, assumptions, exclusions. A static block keeps reusable original text. A lineItems block has linePattern using {name} {sku} {quantity} {unit} {unitPrice} {lineTotal} and must match one priced line from the sample. A total block has the sample's total label. Do not invent a new layout.\n\n${text}`,
        },
      ],
    }),
  });
  await throwIfModelFailed(response, "Anthropic");
  const data = (await response.json()) as {
    content: { type: string; text: string }[];
  };
  const raw = data.content.find((part) => part.type === "text")?.text ?? "";
  return parseModelLayout(raw);
}

export async function analyzeQuoteFormatWithModel(
  text: string,
  sourceName: string,
): Promise<QuoteFormatProfile> {
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const geminiKey = geminiApiKey();

  if (!geminiKey && !openaiKey && !anthropicKey) {
    return unanalyzedQuoteFormat(text, sourceName);
  }

  const errors: string[] = [];
  if (geminiKey) {
    try {
      const blocks = await analyzeWithGemini(text);
      if (blocks) {
        return {
          analyzed: true,
          sourceName,
          sampleText: text.trim(),
          blocks,
        };
      }
      errors.push("Gemini did not return a usable quote format.");
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      errors.push(
        err instanceof Error ? err.message : "Gemini analysis failed.",
      );
    }
  }
  if (openaiKey) {
    try {
      const blocks = await analyzeWithOpenAI(text, openaiKey);
      if (blocks) {
        return {
          analyzed: true,
          sourceName,
          sampleText: text.trim(),
          blocks,
        };
      }
      errors.push("OpenAI did not return a usable quote format.");
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      errors.push(
        err instanceof Error ? err.message : "OpenAI analysis failed.",
      );
    }
  }
  if (anthropicKey) {
    try {
      const blocks = await analyzeWithAnthropic(text, anthropicKey);
      if (blocks) {
        return {
          analyzed: true,
          sourceName,
          sampleText: text.trim(),
          blocks,
        };
      }
      errors.push("Anthropic did not return a usable quote format.");
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      errors.push(
        err instanceof Error ? err.message : "Anthropic analysis failed.",
      );
    }
  }

  return unanalyzedQuoteFormat(
    text,
    sourceName,
    `${errors.join(" ")} The file was saved, and later quotes still use the default format.`.trim(),
  );
}

export function parseQuoteFormat(
  settings: BusinessSettings,
): QuoteFormatProfile | null {
  const raw = settings.quoteTemplate?.trim();
  if (!raw || raw.includes("{{quoteName}}")) return null;
  try {
    const parsed = JSON.parse(raw) as QuoteFormatProfile;
    if (parsed?.sourceName && parsed.sampleText) return parsed;
  } catch {
    return unanalyzedQuoteFormat(
      raw,
      settings.quoteTemplateSource || "quote",
    );
  }
  return null;
}

export function analyzedQuoteFormat(
  settings: BusinessSettings,
): QuoteFormatProfile | null {
  const profile = parseQuoteFormat(settings);
  if (!profile?.analyzed || !profile.blocks?.length) return null;
  return profile;
}

function fillLinePattern(pattern: string, item: QuoteLineItem): string {
  return pattern
    .replaceAll("{name}", item.name)
    .replaceAll("{sku}", item.sku)
    .replaceAll("{quantity}", String(item.quantity))
    .replaceAll("{unit}", item.unit)
    .replaceAll("{unitPrice}", money(item.unitPrice))
    .replaceAll("{lineTotal}", money(item.lineTotal));
}

export function formatQuoteWithProfile(
  quote: Quote,
  profile: QuoteFormatProfile,
): string {
  const blocks = profile.blocks ?? [];
  const rows: string[] = [];

  for (const block of blocks) {
    if (block.type === "static") {
      rows.push(block.text);
      continue;
    }
    if (block.type === "customerName") {
      rows.push(quote.customerName);
      continue;
    }
    if (block.type === "job") {
      rows.push(clipEmailJobText(quote.jobDescription));
      continue;
    }
    if (block.type === "quoteName") {
      rows.push(quote.quoteName || "Estimate");
      continue;
    }
    if (block.type === "lineItems") {
      rows.push(
        ...quote.lineItems.map((item) => fillLinePattern(block.linePattern, item)),
      );
      continue;
    }
    if (block.type === "total") {
      rows.push(`${block.label} ${money(quote.total)}`.trim());
      continue;
    }
    if (block.type === "assumptions") {
      rows.push(block.heading, ...quote.assumptions.map((item) => `- ${item}`));
      continue;
    }
    if (block.type === "exclusions") {
      rows.push(block.heading, ...quote.exclusions.map((item) => `- ${item}`));
    }
  }

  return rows.join("\n");
}
