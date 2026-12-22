import type { QuoteLineItem } from "./types";

export function buildQuoteName(lineItems: QuoteLineItem[]): string {
  const names = lineItems.map((item) => item.name.trim()).filter(Boolean);
  if (names.length === 0) return "Estimate";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export function buildPdfFileName(quoteName: string): string {
  const slug = quoteName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || "estimate"}.pdf`;
}
