import type { PriceItem } from "./types";

const HEADER_FIELDS = {
  sku: ["sku", "id", "code", "item code", "item #", "item no"],
  name: [
    "name",
    "service name",
    "item name",
    "item",
    "service",
    "description",
    "product",
    "work",
  ],
  category: ["category", "service category", "group", "type", "class"],
  unit: ["unit", "uom", "per", "billing unit", "rate unit", "measure"],
  price: [
    "price",
    "unit price",
    "unit price (cad)",
    "unit price cad",
    "price (cad)",
    "price cad",
    "amount",
    "cost",
    "rate",
    "fee",
  ],
  keywords: ["keywords", "tags"],
  notes: ["notes", "note", "details"],
} as const;

const UNIT_WORDS =
  "visit|visits|job|jobs|hour|hours|hr|hrs|day|days|week|weeks|application|applications|package|packages|each|sq\\.?\\s*ft|square\\s*feet|sqft|per\\s*sq|linear\\s*f(?:oo)?t|linear\\s*feet|cu(?:bic)?\\s*yards?|yards?|yds?|acre|acres|ton|tons|plant|plants|shrub|shrubs";

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ");
}

function headerField(
  cell: string,
): keyof typeof HEADER_FIELDS | null {
  const normalized = normalizeHeader(cell);
  if (!normalized) return null;
  for (const [field, aliases] of Object.entries(HEADER_FIELDS)) {
    if (aliases.some((alias) => normalized === alias)) {
      return field as keyof typeof HEADER_FIELDS;
    }
  }
  if (/\bunit price\b/.test(normalized) || /\bprice\b/.test(normalized)) {
    return "price";
  }
  if (/\bservice name\b/.test(normalized) || /\bitem name\b/.test(normalized)) {
    return "name";
  }
  if (/\bcategory\b/.test(normalized)) return "category";
  return null;
}

export function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  result.push(current.trim());
  return repairSplitThousands(result);
}

function repairSplitThousands(cells: string[]): string[] {
  const repaired: string[] = [];
  for (let i = 0; i < cells.length; i++) {
    const current = cells[i] ?? "";
    const next = cells[i + 1] ?? "";
    if (/^\d{1,3}$/.test(current) && /^000\b/.test(next)) {
      repaired.push(`${current},${next}`);
      i += 1;
      continue;
    }
    repaired.push(current);
  }
  return repaired;
}

function looksLikeMoney(value: string): boolean {
  return /^\$?\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(value.trim()) ||
    /^\$\s*\d+(?:\.\d{1,2})?$/.test(value.trim());
}

function parseMoney(value: string): number {
  const cleaned = value.replace(/[$,\s]/g, "");
  const amount = Number(cleaned);
  return Number.isFinite(amount) ? amount : 0;
}

function looksLikeHeaderRow(cells: string[]): boolean {
  const fields = cells.map(headerField).filter(Boolean);
  return fields.includes("name") || fields.includes("price") || fields.length >= 2;
}

function isHeaderLabel(value: string): boolean {
  return headerField(value) !== null;
}

function isPageMarker(value: string): boolean {
  return /^--\s*\d+\s+of\s+\d+\s*--$/i.test(value.trim());
}

function isBrokenUnit(unit: string): boolean {
  const trimmed = unit.trim();
  if (!trimmed) return false;
  if (looksLikeMoney(trimmed)) return true;
  if (/^000\b/.test(trimmed)) return true;
  if (/^per\s*sqs?$/i.test(trimmed)) return false;
  return false;
}

function normalizeUnit(unit: string, fallback = "job"): string {
  const trimmed = unit.trim();
  if (!trimmed || looksLikeMoney(trimmed) || /^000\b/.test(trimmed)) {
    return fallback;
  }
  if (/^(per\s*)?sqs?$/i.test(trimmed) || /^per\s*sq\.?\s*ft$/i.test(trimmed)) {
    return "sq ft";
  }
  return trimmed.replace(/^per\s+/i, "");
}

function looksLikeUnitWord(value: string): boolean {
  const trimmed = value.trim();
  return (
    new RegExp(`^(?:${UNIT_WORDS})$`, "i").test(trimmed) ||
    new RegExp(
      `^(?:\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s+(?:${UNIT_WORDS})$`,
      "i",
    ).test(trimmed)
  );
}

function keywordsFrom(name: string, raw?: string): string[] {
  if (raw?.trim()) {
    return raw
      .split(/[|;]/)
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
  }
  return name
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part.length > 1);
}

function skuFrom(name: string, index: number, raw?: string): string {
  const given = raw?.trim();
  if (given && !isHeaderLabel(given)) return given;
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return slug || `ITEM-${index + 1}`;
}

export function isUsablePriceItem(item: PriceItem): boolean {
  if (!item.name.trim() || item.price <= 0) return false;
  if (isHeaderLabel(item.name) || isHeaderLabel(item.sku)) return false;
  if (isPageMarker(item.name) || isPageMarker(item.sku)) return false;
  if (isBrokenUnit(item.unit) && item.price <= 0) return false;
  if (/^000\b/.test(item.unit.trim())) return false;
  if (looksLikeMoney(item.unit)) return false;
  return true;
}

function repairItem(item: PriceItem, index: number): PriceItem {
  let price = item.price;
  let unit = item.unit;
  let category = item.category;
  if (price <= 0 && looksLikeMoney(unit)) {
    price = parseMoney(unit);
    unit = looksLikeMoney(category) ? "job" : normalizeUnit(category, "job");
    if (
      headerField(category) ||
      looksLikeMoney(category) ||
      looksLikeUnitWord(category)
    ) {
      category = "General";
    }
  }
  const skuLooksLikeCategory =
    item.sku.includes(" ") && !/^[A-Z0-9-]{2,}$/.test(item.sku.trim());
  return {
    ...item,
    sku: skuFrom(item.name, index, skuLooksLikeCategory ? "" : item.sku),
    unit: normalizeUnit(unit),
    category: category.trim() || "General",
    price,
    keywords: item.keywords.length > 0 ? item.keywords : keywordsFrom(item.name),
  };
}

function stripSharedNameSuffix(items: PriceItem[]): PriceItem[] {
  if (items.length < 2) return items;
  const split = items.map((item) => item.name.trim().split(/\s+/));
  let suffixLen = 0;
  while (true) {
    const offset = suffixLen + 1;
    const word = split[0]?.[split[0].length - offset];
    if (!word) break;
    const shared = split.every(
      (parts) =>
        parts.length > offset &&
        parts[parts.length - offset]?.toLowerCase() === word.toLowerCase(),
    );
    if (!shared) break;
    suffixLen = offset;
  }
  if (suffixLen < 2) return items;

  return items.map((item, index) => {
    const parts = split[index] ?? [];
    const suffix = parts.slice(parts.length - suffixLen).join(" ");
    const name = parts.slice(0, parts.length - suffixLen).join(" ").trim();
    if (!name) return item;
    return {
      ...item,
      name,
      sku: skuFrom(name, index),
      category:
        item.category === "General" || !item.category.trim()
          ? suffix
          : item.category,
      keywords: keywordsFrom(name),
    };
  });
}

function mapHeaderIndexes(cells: string[]): Partial<Record<keyof typeof HEADER_FIELDS, number>> {
  const indexes: Partial<Record<keyof typeof HEADER_FIELDS, number>> = {};
  cells.forEach((cell, index) => {
    const field = headerField(cell);
    if (field && indexes[field] == null) indexes[field] = index;
  });
  return indexes;
}

function itemFromCells(
  cells: string[],
  indexes: Partial<Record<keyof typeof HEADER_FIELDS, number>>,
  index: number,
): PriceItem | null {
  const name =
    (indexes.name != null ? cells[indexes.name] : "") ||
    cells.find((cell) => cell && !looksLikeMoney(cell) && !isHeaderLabel(cell)) ||
    "";
  if (!name || isHeaderLabel(name) || isPageMarker(name)) return null;

  const priceCell =
    (indexes.price != null ? cells[indexes.price] : "") ||
    [...cells].reverse().find((cell) => looksLikeMoney(cell)) ||
    "";
  const unitCell =
    (indexes.unit != null ? cells[indexes.unit] : "") ||
    cells.find((cell) => new RegExp(`^(?:${UNIT_WORDS})$`, "i").test(cell)) ||
    "";
  const category =
    (indexes.category != null ? cells[indexes.category] : "") || "General";
  const sku = indexes.sku != null ? cells[indexes.sku] : "";
  const keywords = indexes.keywords != null ? cells[indexes.keywords] : "";
  const notes = indexes.notes != null ? cells[indexes.notes] : "";

  return repairItem(
    {
      sku: sku || "",
      name,
      category,
      unit: unitCell || "job",
      price: parseMoney(priceCell),
      keywords: keywordsFrom(name, keywords),
      notes: notes || undefined,
    },
    index,
  );
}

function parseCsvRows(lines: string[]): PriceItem[] {
  const rows = lines.map(splitCsvLine).filter((cells) => cells.some(Boolean));
  if (rows.length === 0) return [];

  let headerIndex = rows.findIndex((cells) => looksLikeHeaderRow(cells));
  if (headerIndex < 0 && rows[0].some((cell) => /,/.test(cell) === false) && rows.length > 1) {
    headerIndex = looksLikeHeaderRow(rows[0]) ? 0 : -1;
  }

  const indexes =
    headerIndex >= 0
      ? mapHeaderIndexes(rows[headerIndex])
      : inferIndexes(rows[0]);
  const dataRows = headerIndex >= 0 ? rows.slice(headerIndex + 1) : rows;

  return dataRows
    .map((cells, index) => itemFromCells(cells, indexes, index))
    .filter((item): item is PriceItem => Boolean(item));
}

function inferIndexes(cells: string[]): Partial<Record<keyof typeof HEADER_FIELDS, number>> {
  const priceIndex = cells.findIndex((cell) => looksLikeMoney(cell));
  const unitIndex = cells.findIndex((cell) =>
    new RegExp(`^(?:${UNIT_WORDS})$`, "i").test(cell),
  );
  if (cells.length >= 4 && priceIndex >= 0) {
    return {
      category: 0,
      name: 1,
      unit: unitIndex >= 0 ? unitIndex : 2,
      price: priceIndex,
    };
  }
  if (cells.length >= 3 && priceIndex >= 0) {
    return {
      name: 0,
      unit: unitIndex >= 0 ? unitIndex : 1,
      price: priceIndex,
    };
  }
  return { name: 0, price: priceIndex >= 0 ? priceIndex : cells.length - 1 };
}

function parsePlainLine(line: string, index: number): PriceItem | null {
  const trimmed = line.trim();
  if (!trimmed || isPageMarker(trimmed) || looksLikeHeaderRow(splitCsvLine(trimmed))) {
    return null;
  }

  const dashed = trimmed.match(/^(.+?)\s*[-–—:]\s*\$?\s*([\d,.]+)\s*(.*)$/);
  if (dashed) {
    return repairItem(
      {
        sku: "",
        name: dashed[1].trim(),
        category: "General",
        unit: dashed[3].trim() || "job",
        price: parseMoney(dashed[2]),
        keywords: keywordsFrom(dashed[1]),
      },
      index,
    );
  }

  const trailing = trimmed.match(
    new RegExp(
      `^(.+?)\\s+((?:\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s+)?(${UNIT_WORDS})\\s+\\$?([\\d,.]+)\\s*$`,
      "i",
    ),
  );
  if (trailing) {
    const name = trailing[1].trim();
    const unit = `${trailing[2] ?? ""}${trailing[3]}`.trim();
    return repairItem(
      {
        sku: "",
        name,
        category: "General",
        unit,
        price: parseMoney(trailing[4]),
        keywords: keywordsFrom(name),
      },
      index,
    );
  }

  const moneyAtEnd = trimmed.match(/^(.*?)\s+\$?\s*([\d,]+\.\d{2})\s*$/);
  if (moneyAtEnd && moneyAtEnd[1].trim()) {
    return repairItem(
      {
        sku: "",
        name: moneyAtEnd[1].trim(),
        category: "General",
        unit: "job",
        price: parseMoney(moneyAtEnd[2]),
        keywords: keywordsFrom(moneyAtEnd[1]),
      },
      index,
    );
  }

  return null;
}

function looksLikeCsv(lines: string[]): boolean {
  const sample = lines.slice(0, 6);
  const commaLines = sample.filter((line) => splitCsvLine(line).length >= 3);
  return commaLines.length >= 1 && commaLines.length >= Math.ceil(sample.length / 2);
}

export function parsePriceBookText(raw: string): PriceItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isPageMarker(line));
  if (lines.length === 0) return [];

  const parsed = looksLikeCsv(lines)
    ? parseCsvRows(lines)
    : lines
        .map((line, index) => parsePlainLine(line, index))
        .filter((item): item is PriceItem => Boolean(item));

  const usable = stripSharedNameSuffix(
    parsed.map((item, index) => repairItem(item, index)),
  ).filter(isUsablePriceItem);

  const seen = new Set<string>();
  return usable.filter((item) => {
    const key = `${item.name.toLowerCase()}|${item.price}|${item.unit.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
