import type { BusinessSettings, PriceItem } from "./types";

export const DEFAULT_SETTINGS: BusinessSettings = {
  businessName: "GreenPath Landscaping",
  ownerEmail: "owner@greenpath.example",
  fromEmail: "quotes@quinsta.local",
  disclaimer:
    "This is a non-binding estimate. Final price may change after a site visit.",
  instructions:
    "Prefer package SKUs when the job matches weekly or seasonal work. Add mulch and cleanup as line items when mentioned. Do not invent prices. If a quantity or size needed to price the job is missing, ask for it while the customer is still on the page. If the job is not on the price book, do not quote a number. Never discount labor. Exclude tree removal and hardscape unless listed in the price book.",
  quoteTemplate: "",
  quoteTemplateSource: "",
  siteKey: "qs_demo_quinsta",
  approvalMode: "instant",
  ownerSetupComplete: false,
  instructionsReady: false,
  setupWelcomeSeen: false,
};

export const SAMPLE_PRICE_BOOK: PriceItem[] = [
  {
    sku: "LC-WEEKLY",
    name: "Weekly lawn care package",
    category: "Lawn care",
    unit: "visit",
    price: 55,
    keywords: ["weekly", "mow", "lawn care", "grass", "cut"],
    notes: "Mow, edge, and blow. Standard suburban lot.",
  },
  {
    sku: "LC-BIWEEKLY",
    name: "Biweekly lawn care package",
    category: "Lawn care",
    unit: "visit",
    price: 65,
    keywords: ["biweekly", "every other week", "lawn", "mow"],
  },
  {
    sku: "LC-ONETIME",
    name: "One-time mow and edge",
    category: "Lawn care",
    unit: "job",
    price: 85,
    keywords: ["one time", "one-time", "single mow", "overgrown"],
  },
  {
    sku: "SP-SPRING",
    name: "Spring cleanup package",
    category: "Seasonal",
    unit: "job",
    price: 275,
    keywords: ["spring", "cleanup", "debris", "beds", "winter debris"],
  },
  {
    sku: "SP-FALL",
    name: "Fall leaf removal package",
    category: "Seasonal",
    unit: "job",
    price: 320,
    keywords: ["fall", "leaves", "leaf", "autumn", "rake"],
  },
  {
    sku: "SP-WINTER",
    name: "Winter prep package",
    category: "Seasonal",
    unit: "job",
    price: 240,
    keywords: ["winter", "prep", "protect", "wrap"],
  },
  {
    sku: "MU-YARD",
    name: "Mulch install",
    category: "Mulch / beds",
    unit: "cubic yard",
    price: 65,
    keywords: ["mulch", "bark", "beds"],
  },
  {
    sku: "MU-WEED",
    name: "Bed weeding",
    category: "Mulch / beds",
    unit: "hour",
    price: 55,
    keywords: ["weed", "weeding", "beds", "garden"],
  },
  {
    sku: "MU-EDGE",
    name: "Bed edging",
    category: "Mulch / beds",
    unit: "linear foot",
    price: 2.5,
    keywords: ["edge", "edging", "border"],
  },
  {
    sku: "AD-FERT",
    name: "Fertilizer application",
    category: "Add-ons",
    unit: "application",
    price: 75,
    keywords: ["fertilizer", "fertilize", "feed", "nutrient"],
  },
  {
    sku: "AD-AERATE",
    name: "Core aeration",
    category: "Add-ons",
    unit: "job",
    price: 145,
    keywords: ["aerate", "aeration", "core"],
  },
  {
    sku: "AD-SHRUB",
    name: "Shrub trim",
    category: "Add-ons",
    unit: "hour",
    price: 65,
    keywords: ["shrub", "bush", "trim", "hedge", "prune"],
  },
  {
    sku: "AD-SOD",
    name: "Sod repair patch",
    category: "Add-ons",
    unit: "sq ft",
    price: 4.5,
    keywords: ["sod", "patch", "bare spot", "dead grass"],
  },
];

export function priceBookToCsv(items: PriceItem[]): string {
  const header = "sku,name,category,unit,price,keywords,notes";
  const rows = items.map((item) => {
    const cells = [
      item.sku,
      item.name,
      item.category,
      item.unit,
      String(item.price),
      item.keywords.join("|"),
      item.notes ?? "",
    ];
    return cells.map(escapeCsv).join(",");
  });
  return [header, ...rows].join("\n");
}

function escapeCsv(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export { parsePriceBookText } from "./price-book-parse";
