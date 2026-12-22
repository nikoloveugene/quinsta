import { extractUploadText } from "./extract-upload-text";
import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  modelKeyAvailable,
  throwIfModelFailed,
} from "./model-provider";
import { isUsablePriceItem, parsePriceBookText } from "./price-book-parse";
import type { PriceItem } from "./types";

export { classifyUpload, extractUploadText } from "./extract-upload-text";

export type IngestResult = {
  items: PriceItem[];
  raw: string;
  source: string;
  method: string;
  warnings: string[];
};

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

async function analyzePriceBookWithGemini(text: string): Promise<PriceItem[]> {
  const raw = await generateGeminiText({
    json: true,
    prompt: `Read this shop price source and convert every priced service into a price-book item. Keep the source names, units, and prices. Skip header rows, page markers, and lines with no price. Return JSON {"items":[{"sku":"","name":"","category":"","unit":"","price":0,"keywords":[],"notes":""}]}. Only include items and prices that appear in the source. Do not invent a price.\n\n${text}`,
  });
  const match = raw.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(match?.[0] ?? "{}") as { items?: unknown };
  return groundModelItems(parsed.items, text);
}

async function analyzePriceBookWithOpenAI(text: string): Promise<PriceItem[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return [];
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
            "Read the shop price source and convert every priced service into a price-book item. Keep source names, units, and prices. Skip headers and unpriced lines. Return JSON {\"items\":[{sku,name,category,unit,price,keywords,notes}]}. Only include items and prices that appear in the source. Do not invent a price.",
        },
        { role: "user", content: text },
      ],
    }),
  });
  await throwIfModelFailed(response, "OpenAI");
  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  const parsed = JSON.parse(data.choices[0]?.message?.content ?? "{}") as {
    items?: unknown;
  };
  return groundModelItems(parsed.items, text);
}

export async function analyzePriceBookText(
  text: string,
  method = "text",
): Promise<{ items: PriceItem[]; method: string; warnings: string[] }> {
  const warnings: string[] = [];
  const parsed = parsePriceBookText(text).filter(isUsablePriceItem);
  let items = parsed;
  let nextMethod = method;

  if (text && modelKeyAvailable()) {
    try {
      const modeled = geminiApiKey()
        ? await analyzePriceBookWithGemini(text)
        : await analyzePriceBookWithOpenAI(text);
      if (modeled.length > 0) {
        items = modeled;
        nextMethod = `${method}+model`;
      } else if (parsed.length === 0) {
        warnings.push(
          "The model did not return priced items from that source.",
        );
        items = [];
      } else {
        warnings.push(
          "The model did not return priced items. Used the mapped source rows instead.",
        );
      }
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      if (parsed.length === 0) {
        warnings.push(
          "Price-book analysis could not use the model, and the source could not be mapped into priced items.",
        );
        items = [];
      } else {
        warnings.push(
          "Price-book analysis could not use the model. Mapped prices from the file text instead.",
        );
        items = parsed;
      }
    }
  }

  items = items.filter(isUsablePriceItem);
  if (items.length === 0 && text) {
    warnings.push(
      "Could not map rows to prices. Check the preview and edit, or upload a clearer file.",
    );
  }

  return { items, method: nextMethod, warnings };
}

export async function ingestPriceBookFile(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<IngestResult> {
  const extracted = await extractUploadText(opts);
  const analyzed = await analyzePriceBookText(extracted.text, extracted.method);

  return {
    items: analyzed.items,
    raw: extracted.text,
    source: opts.fileName,
    method: analyzed.method,
    warnings: [...extracted.warnings, ...analyzed.warnings],
  };
}
