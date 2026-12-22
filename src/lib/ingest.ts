import { extractUploadText } from "./extract-upload-text";
import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  modelKeyAvailable,
  throwIfModelFailed,
} from "./model-provider";
import { parsePriceBookText, priceBookToCsv } from "./seed";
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
    return [
      {
        sku: String(item.sku ?? "").trim() || `ITEM-${index + 1}`,
        name,
        category: String(item.category ?? "").trim() || "General",
        unit: String(item.unit ?? "").trim() || "each",
        price,
        keywords: Array.isArray(item.keywords)
          ? item.keywords.map((keyword) => String(keyword))
          : name.toLowerCase().split(/\s+/).filter(Boolean),
        notes: item.notes ? String(item.notes) : undefined,
      },
    ];
  });
}

async function analyzePriceBookWithGemini(text: string): Promise<PriceItem[]> {
  const raw = await generateGeminiText({
    json: true,
    prompt: `Extract priced items from this shop price list. Return JSON {"items":[{"sku":"","name":"","category":"","unit":"","price":0,"keywords":[],"notes":""}]}. Only include items and prices that appear in the source. Do not invent a price.\n\n${text}`,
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
            "Extract priced items from a shop price list. Return JSON {\"items\":[{sku,name,category,unit,price,keywords,notes}]}. Only include items and prices that appear in the source. Do not invent a price.",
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

export async function ingestPriceBookFile(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<IngestResult> {
  const extracted = await extractUploadText(opts);
  const warnings = [...extracted.warnings];
  const text = extracted.text;
  let method = extracted.method;
  let items = parsePriceBookText(text);

  if (text && modelKeyAvailable()) {
    try {
      const modeled = geminiApiKey()
        ? await analyzePriceBookWithGemini(text)
        : await analyzePriceBookWithOpenAI(text);
      if (modeled.length > 0) {
        items = modeled;
        method = `${method}+model`;
      }
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      warnings.push(
        "Price-book analysis could not use the model. Mapped prices from the file text instead.",
      );
    }
  }

  if (items.length === 0 && text) {
    warnings.push(
      "Could not map rows to prices. Check the preview and edit, or upload a clearer file.",
    );
  }

  const raw = items.length > 0 ? priceBookToCsv(items) : text;

  return {
    items,
    raw,
    source: opts.fileName,
    method,
    warnings,
  };
}
