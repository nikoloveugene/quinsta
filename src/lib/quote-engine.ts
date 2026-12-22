import {
  generateGeminiText,
  isModelQuotaError,
  preferredModelProvider,
  throwIfModelFailed,
} from "./model-provider";
import type { PriceItem, Quote, QuoteLineItem } from "./types";

export type QuoteRequestInput = {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  jobDescription: string;
  resolvedQuantities?: Record<string, number>;
};

export type GroundedQuote = Omit<Quote, "id" | "createdAt" | "status">;

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const WHOLE_JOB_UNITS = new Set([
  "job",
  "visit",
  "application",
  "package",
  "service",
  "session",
  "appointment",
  "flat",
  "project",
  "trip",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

export function normalizeUnit(unit: string): string {
  const trimmed = unit.trim();
  if (!trimmed) return "job";
  if (/^\$?\s*\d/.test(trimmed)) return "each";
  if (/^(per\s*)?sqs?$/i.test(trimmed) || /^per\s*sq\.?\s*ft$/i.test(trimmed)) {
    return "sq ft";
  }
  if (/^000\b/.test(trimmed)) return "sq ft";
  return trimmed.replace(/^per\s+/i, "");
}

export function unitNeedsQuantity(unit: string): boolean {
  const normalized = normalizeUnit(unit).toLowerCase();
  if (!normalized) return false;
  return !WHOLE_JOB_UNITS.has(normalized);
}

export function unitIsArea(unit: string): boolean {
  return /(sq\.?\s*ft|square\s*feet|sqft|per\s*sq|^sqs?$)/i.test(
    normalizeUnit(unit),
  );
}

function unitPatterns(unit: string): RegExp[] {
  const normalized = unit.trim().toLowerCase();
  const patterns: RegExp[] = [];

  if (/(cubic\s*)?yards?/.test(normalized) || normalized === "yd") {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*(?:cubic\s*)?(?:yards?|yds?)\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:cubic\s*)?(?:yards?|yds?)\b/,
    );
  }
  if (/hours?/.test(normalized) || normalized === "hr") {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:hours?|hrs?)\b/,
    );
  }
  if (/(linear\s*)?(feet|foot|ft)/.test(normalized)) {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*(?:linear\s*)?(?:feet|foot|ft)\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:linear\s*)?(?:feet|foot|ft)\b/,
    );
  }
  if (/(sq\.?\s*ft|square\s*feet|sqft)/.test(normalized)) {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*(?:sq\.?\s*ft|square\s*feet|sqft)\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:sq\.?\s*ft|square\s*feet|sqft)\b/,
    );
  }
  if (/weeks?/.test(normalized)) {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*weeks?\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*weeks?\b/,
    );
  }
  if (/days?/.test(normalized)) {
    patterns.push(
      /(\d+(?:\.\d+)?)\s*days?\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*days?\b/,
    );
  }

  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (escaped) {
    patterns.push(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${escaped}s?\\b`));
  }

  return patterns;
}

export const MAX_QUANTITY = 100_000;
export const MAX_HOUR_QUANTITY = 10_000;
export const MAX_AREA_SQ_FT = 1_000_000;

export function maxQuantityForUnit(unit: string): number {
  if (unitIsArea(unit)) return MAX_AREA_SQ_FT;
  if (/hours?|\bhrs?\b/i.test(normalizeUnit(unit))) return MAX_HOUR_QUANTITY;
  return MAX_QUANTITY;
}

export function boundedQuantity(
  value: number | null,
  unit = "",
): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (value > maxQuantityForUnit(unit)) return null;
  return value;
}

function parseNumberToken(raw: string): number | null {
  const asWord = WORD_NUMBERS[raw.toLowerCase()];
  if (asWord) return asWord;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parseQuantityAnswer(text: string, unit: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const withUnit = extractQuantity(unit, trimmed);
  if (withUnit) return withUnit;

  const bare = trimmed.match(
    /^(?:about|around|approx(?:imately)?\s*)?(\d+(?:\.\d+)?)$/i,
  );
  if (bare?.[1]) return boundedQuantity(parseNumberToken(bare[1]), unit);

  return boundedQuantity(parseNumberToken(trimmed), unit);
}

function textClauses(text: string): string[] {
  return text
    .split(/[\n.;]+|,|\band\b/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

function itemMentioned(item: PriceItem, text: string): boolean {
  const lower = text.toLowerCase();
  if (
    item.keywords.some(
      (keyword) =>
        lower.includes(keyword) ||
        lower.includes(`${keyword}s`) ||
        (keyword.endsWith("s") && lower.includes(keyword.slice(0, -1))),
    )
  ) {
    return true;
  }
  const textTokens = new Set(tokenize(text));
  return tokenize(item.name).some((token) => tokenMatches(textTokens, token));
}

export function quantityFromWorkArea(
  item: PriceItem,
  text: string,
): number | null {
  const area = workAreaSquareFeet(text);
  if (!area) return null;
  if (unitIsArea(item.unit)) return area;
  const haystack = `${item.name} ${item.notes ?? ""} ${item.unit}`.toLowerCase();
  if (/\b(sod|gravel|seed|overseed|sq\.?\s*ft|square)\b/.test(haystack)) {
    return area;
  }
  return null;
}

export function extractQuantityForItem(
  item: PriceItem,
  text: string,
  itemsSharingUnit: PriceItem[],
): number | null {
  if (!unitNeedsQuantity(item.unit)) return 1;
  const fromArea = quantityFromWorkArea(item, text);
  if (fromArea) return fromArea;

  for (const clause of textClauses(text)) {
    if (!itemMentioned(item, clause)) continue;
    const quantity = extractQuantity(normalizeUnit(item.unit), clause);
    if (quantity) return quantity;
  }

  if (itemsSharingUnit.length === 1) {
    return extractQuantity(normalizeUnit(item.unit), text);
  }

  return null;
}

export function extractQuantity(unit: string, text: string): number | null {
  const lower = text.toLowerCase();
  for (const pattern of unitPatterns(unit)) {
    const match = lower.match(pattern);
    if (match?.[1]) {
      const value = boundedQuantity(parseNumberToken(match[1]), unit);
      if (value) return value;
    }
  }
  return null;
}

export function extractWorkAreaSize(text: string): string | null {
  const match = text.match(
    /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:sq\.?\s*ft|square\s*feet|sqft|acres?)/i,
  );
  return match ? match[0] : null;
}

export function workAreaSquareFeet(text: string): number | null {
  const match = text.match(
    /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(sq\.?\s*ft|square\s*feet|sqft|acres?)/i,
  );
  if (!match?.[1] || !match[2]) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const squareFeet = /acre/i.test(match[2])
    ? Math.round(amount * 43560)
    : amount;
  return boundedQuantity(squareFeet, "sq ft");
}

export function customerDoesNotKnow(text: string): boolean {
  return /\b(i don'?t know|not sure|no idea|unknown|can'?t say|cannot say)\b/i.test(
    text,
  );
}

function tokenMatches(tokens: Set<string>, keyword: string): boolean {
  if (tokens.has(keyword)) return true;
  if (tokens.has(`${keyword}s`)) return true;
  if (keyword.endsWith("s") && tokens.has(keyword.slice(0, -1))) return true;
  return false;
}

function scoreItem(item: PriceItem, tokens: Set<string>, text: string): number {
  let score = 0;
  for (const keyword of item.keywords) {
    if (keyword.includes(" ")) {
      if (text.includes(keyword)) score += 4;
    } else if (tokenMatches(tokens, keyword)) {
      score += 2;
    }
  }
  const nameTokens = tokenize(item.name);
  for (const token of nameTokens) {
    if (tokenMatches(tokens, token)) score += 1;
  }
  return score;
}

export function matchPriceBookItems(
  jobDescription: string,
  priceBook: PriceItem[],
): PriceItem[] {
  const text = jobDescription.toLowerCase();
  const tokens = new Set(tokenize(jobDescription));

  const wantsMow =
    /\b(mow|mowing|cut the grass|weekly|biweekly|lawn care)\b/.test(text);
  const wantsFertilizer = /\b(fertiliz\w*|feed the lawn)\b/.test(text);

  const ranked = priceBook
    .map((item) => {
      let score = scoreItem(item, tokens, text);
      if (
        item.category === "Lawn care" &&
        !wantsMow &&
        (tokens.has("lawn") || text.includes("lawn"))
      ) {
        score = Math.max(0, score - 3);
      }
      if (
        wantsFertilizer &&
        item.keywords.some((keyword) => keyword.startsWith("fertil"))
      ) {
        score += 5;
      }
      return { item, score };
    })
    .filter((row) => row.score >= 3)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return [];

  const top = ranked[0].score;
  const generic = new Set(["lawn", "yard", "beds", "care", "job", "the", "and"]);
  let selected = ranked
    .filter((row) => {
      if (row.score < 3) return false;
      if (row.score >= Math.max(3, top - 3)) return true;
      const distinctiveKeyword = row.item.keywords.some((keyword) => {
        if (generic.has(keyword) || keyword.length < 3) return false;
        return text.includes(keyword) || text.includes(`${keyword}s`);
      });
      const distinctiveName = tokenize(row.item.name).some(
        (token) =>
          token.length > 3 && !generic.has(token) && tokenMatches(tokens, token),
      );
      return distinctiveKeyword || distinctiveName;
    })
    .slice(0, 8)
    .map((row) => row.item);

  const lawnItems = selected.filter((item) => item.category === "Lawn care");
  if (lawnItems.length > 1) {
    const bestLawn = ranked.find((row) => row.item.category === "Lawn care")
      ?.item;
    selected = selected.filter(
      (item) => item.category !== "Lawn care" || item.sku === bestLawn?.sku,
    );
  }

  return selected;
}

export function itemsSharingUnit(
  items: PriceItem[],
  unit: string,
): PriceItem[] {
  const normalized = unit.trim().toLowerCase();
  return items.filter(
    (item) =>
      unitNeedsQuantity(item.unit) &&
      normalizeUnit(item.unit).toLowerCase() === normalizeUnit(normalized).toLowerCase(),
  );
}

export function missingQuantities(
  items: PriceItem[],
  jobDescription: string,
  resolvedQuantities: Record<string, number> = {},
): PriceItem[] {
  return items.filter((item) => {
    if (!unitNeedsQuantity(item.unit)) return false;
    if (boundedQuantity(resolvedQuantities[item.sku] ?? null, item.unit)) {
      return false;
    }
    return (
      extractQuantityForItem(
        item,
        jobDescription,
        itemsSharingUnit(items, item.unit),
      ) == null
    );
  });
}

export function resolveQuantitiesFromText(
  items: PriceItem[],
  jobDescription: string,
  resolvedQuantities: Record<string, number> = {},
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const item of items) {
    const resolved = boundedQuantity(resolvedQuantities[item.sku] ?? null, item.unit);
    if (resolved) next[item.sku] = resolved;
  }
  for (const item of items) {
    if (next[item.sku]) continue;
    if (!unitNeedsQuantity(item.unit)) {
      next[item.sku] = 1;
      continue;
    }
    const quantity = extractQuantityForItem(
      item,
      jobDescription,
      itemsSharingUnit(items, item.unit),
    );
    if (quantity) next[item.sku] = quantity;
  }
  return next;
}

export function needsWorkAreaSize(
  items: PriceItem[],
  jobDescription: string,
): boolean {
  if (extractWorkAreaSize(jobDescription)) return false;
  return items.some((item) => {
    if (
      unitIsArea(item.unit) ||
      /\b(sod|gravel|seed|overseed)\b/.test(
        `${item.name} ${item.notes ?? ""} ${item.unit}`.toLowerCase(),
      )
    ) {
      return true;
    }
    const notes = `${item.notes ?? ""} ${item.name} ${item.category}`.toLowerCase();
    return (
      !unitNeedsQuantity(item.unit) &&
      (/(lot|sq\.?\s*ft|square|size|suburban|lawn)/.test(notes) ||
        item.keywords.some((keyword) =>
          /\b(mow|lawn|yard)\b/.test(keyword),
        ))
    );
  });
}

export function groundLineItems(
  rawItems: Array<Partial<QuoteLineItem> & { sku?: string; quantity?: number }>,
  priceBook: PriceItem[],
): QuoteLineItem[] {
  const bySku = new Map(priceBook.map((item) => [item.sku, item]));
  const grounded: QuoteLineItem[] = [];

  for (const raw of rawItems) {
    const sku = String(raw.sku ?? "").trim();
    const bookItem = bySku.get(sku);
    if (!bookItem) continue;

    const quantity = boundedQuantity(Number(raw.quantity), bookItem.unit);
    if (quantity == null) continue;

    const unitPrice = bookItem.price;
    grounded.push({
      sku: bookItem.sku,
      name: bookItem.name,
      quantity,
      unit: normalizeUnit(bookItem.unit),
      unitPrice,
      lineTotal: Math.round(quantity * unitPrice * 100) / 100,
    });
  }

  return grounded;
}

export function buildGroundedQuote(
  input: QuoteRequestInput,
  lineItems: QuoteLineItem[],
  extras: {
    assumptions: string[];
    exclusions: string[];
    generationMode: GroundedQuote["generationMode"];
  },
): GroundedQuote | null {
  if (lineItems.length === 0) return null;

  const subtotal =
    Math.round(lineItems.reduce((sum, line) => sum + line.lineTotal, 0) * 100) /
    100;

  return {
    customerName: input.customerName.trim(),
    customerEmail: input.customerEmail.trim(),
    customerPhone: input.customerPhone.trim(),
    jobDescription: input.jobDescription.trim(),
    lineItems,
    subtotal,
    total: subtotal,
    assumptions: extras.assumptions,
    exclusions: extras.exclusions,
    generationMode: extras.generationMode,
  };
}

export function generateMockQuote(
  input: QuoteRequestInput,
  priceBook: PriceItem[],
): GroundedQuote | null {
  const selected = matchPriceBookItems(input.jobDescription, priceBook);
  if (selected.length === 0) return null;

  const quantities = resolveQuantitiesFromText(
    selected,
    input.jobDescription,
    input.resolvedQuantities,
  );
  if (missingQuantities(selected, input.jobDescription, quantities).length > 0) {
    return null;
  }

  const lineItems: QuoteLineItem[] = selected.map((item) => {
    const quantity = quantities[item.sku] ?? 1;
    return {
      sku: item.sku,
      name: item.name,
      quantity,
      unit: normalizeUnit(item.unit),
      unitPrice: item.price,
      lineTotal: Math.round(quantity * item.price * 100) / 100,
    };
  });

  const assumptions: string[] = [];
  const size = extractWorkAreaSize(input.jobDescription);
  if (size) {
    assumptions.push(`Work area size given by the customer: ${size}.`);
  } else if (needsWorkAreaSize(selected, input.jobDescription)) {
    assumptions.push(
      "Work area size was not given. Package price is the listed price-book amount.",
    );
  }
  assumptions.push("Priced only from items on the shop price book.");

  return buildGroundedQuote(input, lineItems, {
    assumptions,
    exclusions: [
      "Work that is not listed on the price book",
      "Final price may change after the shop reviews the job",
    ],
    generationMode: "mock",
  });
}

export async function generateQuote(
  input: QuoteRequestInput,
  priceBook: PriceItem[],
  instructions: string,
): Promise<GroundedQuote | null> {
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const preferred = preferredModelProvider();

  if (preferred === "gemini") {
    try {
      const drafted = await generateWithGemini(input, priceBook, instructions);
      if (drafted) return drafted;
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
    }
  }

  if (openaiKey) {
    try {
      const drafted = await generateWithOpenAI(
        input,
        priceBook,
        instructions,
        openaiKey,
      );
      if (drafted) return drafted;
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
    }
  }

  if (anthropicKey) {
    try {
      const drafted = await generateWithAnthropic(
        input,
        priceBook,
        instructions,
        anthropicKey,
      );
      if (drafted) return drafted;
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
    }
  }

  return generateMockQuote(input, priceBook);
}

function catalogForModel(priceBook: PriceItem[]) {
  return priceBook.map((item) => ({
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    price: item.price,
    category: item.category,
    notes: item.notes ?? "",
  }));
}

export function jobForModel(input: QuoteRequestInput) {
  return {
    jobDescription: input.jobDescription,
    resolvedQuantities: input.resolvedQuantities ?? {},
  };
}

function parseModelQuote(
  parsed: {
    lineItems?: Array<Partial<QuoteLineItem>>;
    assumptions?: string[];
    exclusions?: string[];
    cannotPrice?: boolean;
  },
  input: QuoteRequestInput,
  priceBook: PriceItem[],
  generationMode: GroundedQuote["generationMode"],
): GroundedQuote | null {
  if (parsed.cannotPrice) return null;
  const lineItems = groundLineItems(parsed.lineItems ?? [], priceBook);
  return buildGroundedQuote(input, lineItems, {
    assumptions: parsed.assumptions ?? [
      "Priced only from items on the shop price book.",
    ],
    exclusions: parsed.exclusions ?? [
      "Work that is not listed on the price book",
    ],
    generationMode,
  });
}

async function generateWithGemini(
  input: QuoteRequestInput,
  priceBook: PriceItem[],
  instructions: string,
): Promise<GroundedQuote | null> {
  const raw = await generateGeminiText({
    json: true,
    prompt: `Create a service estimate JSON only. Use only these SKUs and their listed prices. If the job is not on the price book or a needed quantity is missing, return {"cannotPrice":true}. Never invent a price. Instructions: ${instructions}\nPrice book: ${JSON.stringify(catalogForModel(priceBook))}\nJob: ${JSON.stringify(jobForModel(input))}\nReturn JSON with cannotPrice, lineItems, assumptions, exclusions.`,
  });
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch?.[0] ?? "{}") as {
    lineItems?: Array<Partial<QuoteLineItem>>;
    assumptions?: string[];
    exclusions?: string[];
    cannotPrice?: boolean;
  };
  return parseModelQuote(parsed, input, priceBook, "gemini");
}

async function generateWithOpenAI(
  input: QuoteRequestInput,
  priceBook: PriceItem[],
  instructions: string,
  apiKey: string,
): Promise<GroundedQuote | null> {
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
            "You create service estimates from a shop price book. Only use SKUs from the provided price book. Use the listed price for each SKU. If the job is not on the price book, or a needed quantity is missing, return {\"cannotPrice\":true}. Never invent a price or SKU. Return JSON with cannotPrice, lineItems[{sku,name,quantity,unit,unitPrice,lineTotal}], assumptions[], exclusions[].",
        },
        {
          role: "user",
          content: JSON.stringify({
            instructions,
            priceBook: catalogForModel(priceBook),
            job: jobForModel(input),
          }),
        },
      ],
    }),
  });

  await throwIfModelFailed(response, "OpenAI");

  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  const parsed = JSON.parse(data.choices[0].message.content) as {
    lineItems?: Array<Partial<QuoteLineItem>>;
    assumptions?: string[];
    exclusions?: string[];
    cannotPrice?: boolean;
  };

  return parseModelQuote(parsed, input, priceBook, "openai");
}

async function generateWithAnthropic(
  input: QuoteRequestInput,
  priceBook: PriceItem[],
  instructions: string,
  apiKey: string,
): Promise<GroundedQuote | null> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL ?? "claude-3-5-haiku-latest",
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: `Create a service estimate JSON only. Use only these SKUs and their listed prices. If the job is not on the price book or a needed quantity is missing, return {"cannotPrice":true}. Never invent a price. Instructions: ${instructions}\nPrice book: ${JSON.stringify(catalogForModel(priceBook))}\nJob: ${JSON.stringify(jobForModel(input))}\nReturn JSON with cannotPrice, lineItems, assumptions, exclusions.`,
        },
      ],
    }),
  });

  await throwIfModelFailed(response, "Anthropic");

  const data = (await response.json()) as {
    content: { type: string; text: string }[];
  };
  const text = data.content.find((c) => c.type === "text")?.text ?? "{}";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch?.[0] ?? "{}") as {
    lineItems?: Array<Partial<QuoteLineItem>>;
    assumptions?: string[];
    exclusions?: string[];
    cannotPrice?: boolean;
  };

  return parseModelQuote(parsed, input, priceBook, "anthropic");
}
