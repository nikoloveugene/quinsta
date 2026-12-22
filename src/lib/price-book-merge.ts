import type { PriceItem } from "./types";

export function mergePriceBookItems(
  existing: PriceItem[],
  incoming: PriceItem[],
): PriceItem[] {
  const next = existing.map((item) => ({ ...item }));
  const newcomers: PriceItem[] = [];
  const indexBySku = new Map(next.map((item, index) => [item.sku, index]));

  function remember(item: PriceItem) {
    newcomers.push(item);
    indexBySku.set(item.sku, -1);
  }

  for (const item of incoming) {
    const currentIndex = indexBySku.get(item.sku);
    if (currentIndex == null) {
      remember(item);
      continue;
    }

    if (currentIndex >= 0) {
      const current = next[currentIndex];
      if (current.name.trim().toLowerCase() === item.name.trim().toLowerCase()) {
        next[currentIndex] = item;
        continue;
      }
    }

    let suffix = 2;
    let sku = `${item.sku}-${suffix}`;
    while (indexBySku.has(sku)) {
      suffix += 1;
      sku = `${item.sku}-${suffix}`;
    }
    remember({ ...item, sku });
  }

  return [...newcomers, ...next];
}

export function joinSources(existing: string, added: string[]): string {
  const names = [
    ...existing
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
    ...added.map((name) => name.trim()).filter(Boolean),
  ];
  return [...new Set(names)].join(", ");
}
