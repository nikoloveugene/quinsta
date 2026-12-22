export type PriceItem = {
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: number;
  keywords: string[];
  notes?: string;
};

export type BusinessSettings = {
  businessName: string;
  ownerEmail: string;
  fromEmail: string;
  disclaimer: string;
  instructions: string;
  quoteTemplate: string;
  quoteTemplateSource: string;
  siteKey: string;
  approvalMode: "owner-first" | "instant";
  ownerSetupComplete: boolean;
  instructionsReady: boolean;
  setupWelcomeSeen: boolean;
};

export type PriceBookSource = {
  id: string;
  name: string;
  kind: "upload" | "drive" | "sample";
  mimeType: string;
  url?: string;
  contentHash: string;
  extractedText: string;
  items: PriceItem[];
  updatedAt: string;
  lastCheckedAt?: string;
  error?: string;
  analysisPending?: boolean;
};

export type QuoteLineItem = {
  sku: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
};

export type ConversationMessage = {
  role: "assistant" | "customer";
  content: string;
};

export type PriceBookClarificationMessage = {
  role: "assistant" | "owner";
  content: string;
};

export type QuoteStatus = "pending_approval" | "approved" | "rejected" | "sent";

export type Quote = {
  id: string;
  createdAt: string;
  status: QuoteStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  jobDescription: string;
  lineItems: QuoteLineItem[];
  subtotal: number;
  total: number;
  assumptions: string[];
  exclusions: string[];
  generationMode: "mock" | "openai" | "anthropic" | "gemini";
  ownerNote?: string;
  conversation?: ConversationMessage[];
  quoteName?: string;
  pdfFileName?: string;
};

export type EmailRecord = {
  id: string;
  createdAt: string;
  to: string;
  subject: string;
  body: string;
  kind: "owner_draft" | "customer_estimate" | "owner_notice";
  quoteId?: string;
  provider: "resend" | "mock";
};

export type StoreShape = {
  /** Signed-in owner `sub`. Empty until the first owner visit claims it. */
  ownerSub: string;
  settings: BusinessSettings;
  priceBook: PriceItem[];
  priceBookRaw: string;
  priceBookSource: string;
  priceBookSources: PriceBookSource[];
  manualPriceItems: PriceItem[];
  removedPriceSkus: string[];
  priceBookClarification: PriceBookClarificationMessage[];
  priceBookClarificationPending: boolean;
  quotes: Quote[];
  emails: EmailRecord[];
};
