import type { BusinessSettings, Quote, QuoteLineItem } from "./types";

export type QuoteFormatProfile = {
  sourceName: string;
  title: string;
  headings: string[];
  lineItemStyle: "bullets" | "table" | "lines";
  showSku: boolean;
  showUnitPrice: boolean;
  closingLines: string[];
  sampleText: string;
};

function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

function cleanLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function isHeading(line: string): boolean {
  if (line.length > 48) return false;
  if (/\$\s*\d/.test(line)) return false;
  if (/^(job|quote|estimate|scope|investment|total|terms|notes|assumptions|exclusions|not included)\b/i.test(line)) {
    return true;
  }
  return /^[A-Z][A-Za-z0-9 /&-]{2,}$/.test(line) && !/[.!?]$/.test(line);
}

export function analyzeQuoteFormat(
  text: string,
  sourceName: string,
): QuoteFormatProfile {
  const lines = cleanLines(text);
  const headings = lines.filter(isHeading).slice(0, 8);
  const priced = lines.filter((line) => /\$\s*\d/.test(line));
  const tableLike = priced.some(
    (line) => line.includes("|") || /\t/.test(line) || /\s{2,}/.test(line),
  );
  const bulletLike = priced.some((line) => /^[-*•]/.test(line));
  const totalIndex = lines.findIndex((line) => /^total\b/i.test(line));
  const closingLines =
    totalIndex >= 0
      ? lines.slice(totalIndex + 1).filter((line) => !/\$\s*\d/.test(line)).slice(0, 8)
      : lines.filter((line) =>
          /thank|terms|valid|visit|disclaimer|not included/i.test(line),
        ).slice(0, 6);

  return {
    sourceName,
    title: headings[0] || lines[0] || "Estimate",
    headings,
    lineItemStyle: tableLike ? "table" : bulletLike ? "bullets" : "lines",
    showSku: /\bsku\b/i.test(text),
    showUnitPrice: /unit price|each|per /i.test(text) || priced.length > 0,
    closingLines,
    sampleText: text.trim(),
  };
}

export function parseQuoteFormat(
  settings: BusinessSettings,
): QuoteFormatProfile | null {
  const raw = settings.quoteTemplate?.trim();
  if (!raw || raw.includes("{{quoteName}}")) return null;
  try {
    const parsed = JSON.parse(raw) as QuoteFormatProfile;
    if (parsed?.sampleText && parsed.sourceName) return parsed;
  } catch {
    return analyzeQuoteFormat(raw, settings.quoteTemplateSource || "quote");
  }
  return null;
}

function formatLineItem(
  item: QuoteLineItem,
  profile: QuoteFormatProfile,
): string {
  const sku = profile.showSku ? ` (${item.sku})` : "";
  const unitPrice = profile.showUnitPrice
    ? ` · ${money(item.unitPrice)} / ${item.unit}`
    : "";
  if (profile.lineItemStyle === "table") {
    return `${item.name}${sku} | ${item.quantity} ${item.unit}${unitPrice} | ${money(item.lineTotal)}`;
  }
  if (profile.lineItemStyle === "bullets") {
    return `- ${item.name}${sku}: ${item.quantity} ${item.unit}${unitPrice} = ${money(item.lineTotal)}`;
  }
  return `${item.name}${sku}: ${item.quantity} ${item.unit}${unitPrice} = ${money(item.lineTotal)}`;
}

export function formatQuoteWithProfile(
  quote: Quote,
  settings: BusinessSettings,
  profile: QuoteFormatProfile,
): string {
  const lineHeading =
    profile.headings.find((heading) =>
      /line|item|scope|work|service/i.test(heading),
    ) || "Line items";
  const rows = [
    profile.title,
    "",
    quote.quoteName ? `Quote: ${quote.quoteName}` : "",
    `Job: ${quote.jobDescription}`,
    "",
    lineHeading,
    ...quote.lineItems.map((item) => formatLineItem(item, profile)),
    "",
    `Total: ${money(quote.total)}`,
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "");

  if (quote.assumptions.length > 0) {
    rows.push("", "Assumptions:", ...quote.assumptions.map((item) => `- ${item}`));
  }
  if (quote.exclusions.length > 0) {
    rows.push("", "Not included:", ...quote.exclusions.map((item) => `- ${item}`));
  }
  if (profile.closingLines.length > 0) {
    rows.push("", ...profile.closingLines);
  } else {
    rows.push("", settings.disclaimer);
  }
  return rows.join("\n");
}
