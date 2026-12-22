import {
  customerDoesNotKnow,
  extractWorkAreaSize,
  generateQuote,
  matchPriceBookItems,
  missingQuantities,
  needsWorkAreaSize,
  normalizeUnit,
  parseQuantityAnswer,
  resolveQuantitiesFromText,
  unitIsArea,
  type GroundedQuote,
} from "./quote-engine";
import type {
  BusinessSettings,
  ConversationMessage,
  PriceItem,
} from "./types";
import {
  generateGeminiText,
  isModelQuotaError,
  preferredModelProvider,
  throwIfModelFailed,
} from "./model-provider";
import { quoteRules } from "./quote-rules";

export const OPENING_MESSAGE =
  "What job do you need a price for? Describe the work in a sentence or two.";

export type ConversationStatus =
  | "ask"
  | "need_confirm"
  | "need_contact"
  | "quoted"
  | "cannot_price";

export type ConversationDecision = {
  status: ConversationStatus;
  reply: string;
  jobDescription: string;
  draft?: GroundedQuote;
};

type ModelTurn = {
  action?: "ask" | "ready" | "cannot_price";
  question?: string;
  reason?: string;
};

function customerText(messages: ConversationMessage[]): string {
  return messages
    .filter((message) => message.role === "customer")
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join("\n");
}

function conversationText(messages: ConversationMessage[]): string {
  const text = customerText(messages);
  if (extractWorkAreaSize(text)) return text;

  for (let index = 0; index < messages.length - 1; index++) {
    const message = messages[index];
    const next = messages[index + 1];
    if (
      message.role === "assistant" &&
      message.content.toLowerCase().includes("size of the work area") &&
      next?.role === "customer" &&
      /^\d+(?:\.\d+)?$/.test(next.content.trim())
    ) {
      return `${text}\n${next.content.trim()} sq ft`;
    }
  }
  return text;
}

function askedAlready(messages: ConversationMessage[], snippet: string): boolean {
  const needle = snippet.toLowerCase();
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      message.content.toLowerCase().includes(needle),
  );
}

function pluralUnit(unit: string): string {
  const trimmed = normalizeUnit(unit);
  if (!trimmed) return "units";
  if (/s$/i.test(trimmed) || /\b(ft|sq ft|sqft)\b/i.test(trimmed)) return trimmed;
  if (/[^aeiou]y$/i.test(trimmed)) return `${trimmed.slice(0, -1)}ies`;
  return `${trimmed}s`;
}

function quantityQuestion(item: PriceItem): string {
  const unit = normalizeUnit(item.unit);
  if (unitIsArea(unit)) {
    return "What is the approximate size of the work area?";
  }
  if (/hour/i.test(unit)) {
    return `How many hours of ${item.name} do you need?`;
  }
  if (/each|plant|shrub/i.test(unit)) {
    return `How many ${item.name} should I include?`;
  }
  return `How many ${pluralUnit(unit)} of ${item.name} do you need?`;
}

function customerConfirmed(text: string): boolean {
  return /^(yes|yep|yeah|correct|confirmed|looks good|that'?s right|ok|okay|please quote|go ahead)\b/i.test(
    text.trim(),
  );
}

function confirmationAsked(messages: ConversationMessage[]): boolean {
  return askedAlready(messages, "please confirm these job details");
}

function jobSummary(
  messages: ConversationMessage[],
  items: PriceItem[],
): string {
  const jobDescription = conversationText(messages);
  const quantities = resolveConversationQuantities(messages, items);
  const size = extractWorkAreaSize(jobDescription);
  const lines = items.map((item) => {
    const quantity = quantities[item.sku] ?? 1;
    const unit = normalizeUnit(item.unit);
    return `- ${item.name}: ${quantity} ${unit}`;
  });
  return [
    "Please confirm these job details:",
    jobDescription,
    size ? `Work area: ${size}` : "",
    ...lines,
    "Reply yes to confirm, or tell me what to change.",
  ]
    .filter(Boolean)
    .join("\n");
}

function brokenQuestion(question: string): boolean {
  return /how many\s+\$|how many\s+per\s*sq|\$\d+(?:\.\d+)?s\b/i.test(question);
}

function itemForQuestion(
  question: string,
  items: PriceItem[],
): PriceItem | undefined {
  const lower = question.toLowerCase();
  return items.find((item) => lower === quantityQuestion(item).toLowerCase());
}

export function resolveConversationQuantities(
  messages: ConversationMessage[],
  items: PriceItem[],
): Record<string, number> {
  const quantities = resolveQuantitiesFromText(items, conversationText(messages));
  let pending: PriceItem | undefined;

  for (const message of messages) {
    if (message.role === "assistant") {
      pending = itemForQuestion(message.content, items);
      continue;
    }
    if (!pending) continue;
    const answered = parseQuantityAnswer(
      message.content,
      normalizeUnit(pending.unit),
    );
    if (answered) quantities[pending.sku] = answered;
    pending = undefined;
  }

  return quantities;
}

function decideWithMock(
  messages: ConversationMessage[],
  priceBook: PriceItem[],
): ConversationDecision {
  const jobDescription = conversationText(messages);
  const lastCustomer =
    [...messages].reverse().find((message) => message.role === "customer")
      ?.content ?? "";

  if (!customerText(messages)) {
    return {
      status: "ask",
      reply: OPENING_MESSAGE,
      jobDescription,
    };
  }

  const matched = matchPriceBookItems(jobDescription, priceBook);
  const customerTurns = messages.filter((m) => m.role === "customer").length;

  if (matched.length === 0) {
    if (customerTurns < 2 && !askedAlready(messages, "which service")) {
      return {
        status: "ask",
        reply:
          "I could not match that to the price list yet. Which service do you need, and what should be included?",
        jobDescription,
      };
    }
    return {
      status: "cannot_price",
      reply:
        "This job is not on the price list, so I cannot give a number. Leave your name and email if you want the shop to follow up.",
      jobDescription,
    };
  }

  if (
    needsWorkAreaSize(matched, jobDescription) &&
    !askedAlready(messages, "size of the work area")
  ) {
    return {
      status: "ask",
      reply:
        "What is the approximate size of the work area? Square feet or acres is enough. If you do not know, say so.",
      jobDescription,
    };
  }

  const quantities = resolveConversationQuantities(messages, matched);
  const missing = missingQuantities(matched, jobDescription, quantities).filter(
    (item) => !unitIsArea(item.unit),
  );
  if (missing.length > 0) {
    const item = missing[0];
    const question = quantityQuestion(item);
    const alreadyAsked = askedAlready(messages, question);
    if (alreadyAsked && customerDoesNotKnow(lastCustomer)) {
      return {
        status: "cannot_price",
        reply: `The price list charges ${item.name} by the ${item.unit}. Without that amount I cannot write a number. Leave your name and email if you want the shop to follow up.`,
        jobDescription,
      };
    }
    if (alreadyAsked && parseQuantityAnswer(lastCustomer, normalizeUnit(item.unit))) {
      quantities[item.sku] = parseQuantityAnswer(
        lastCustomer,
        normalizeUnit(item.unit),
      ) as number;
    } else if (alreadyAsked) {
      return {
        status: "cannot_price",
        reply: `I still do not have a ${item.unit} amount for ${item.name}, so I cannot write a number. Leave your name and email if you want the shop to follow up.`,
        jobDescription,
      };
    } else {
      return {
        status: "ask",
        reply: question,
        jobDescription,
      };
    }
  }

  if (
    needsWorkAreaSize(matched, jobDescription) &&
    askedAlready(messages, "size of the work area") &&
    customerDoesNotKnow(lastCustomer)
  ) {
    // Continue with the listed package price. Do not invent a different number.
  }

  const stillMissing = missingQuantities(
    matched,
    jobDescription,
    resolveConversationQuantities(messages, matched),
  ).filter((item) => !unitIsArea(item.unit) || !extractWorkAreaSize(jobDescription));
  if (stillMissing.length > 0) {
    return {
      status: "cannot_price",
      reply:
        "I still do not have every amount needed to price this from the price list, so I cannot write a number. Leave your name and email if you want the shop to follow up.",
      jobDescription,
    };
  }

  if (!confirmationAsked(messages)) {
    return {
      status: "need_confirm",
      reply: jobSummary(messages, matched),
      jobDescription,
    };
  }

  if (!customerConfirmed(lastCustomer)) {
    return {
      status: "need_confirm",
      reply: jobSummary(messages, matched),
      jobDescription,
    };
  }

  return {
    status: "need_contact",
    reply: "",
    jobDescription,
  };
}

async function decideWithModel(
  messages: ConversationMessage[],
  priceBook: PriceItem[],
  instructions: string,
  provider: "gemini" | "openai" | "anthropic",
): Promise<ConversationDecision | null> {
  const jobDescription = conversationText(messages);
  const catalog = priceBook.map((item) => ({
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    price: item.price,
    notes: item.notes ?? "",
  }));

  const system = [
    "You help a shop quote jobs from its price book.",
    "Ask only for details the customer must supply, such as the approximate size of the work area.",
    "Do not ask the customer to convert units or to repeat a quantity you can calculate from the work area.",
    "Do not ask questions that use a price or a broken unit as the quantity.",
    "Calculate square feet of sod, gravel, and similar area work from the work area size.",
    "Do not show the full price list.",
    "Do not invent a price, SKU, or quantity.",
    "If the job is not on the price book, set action to cannot_price.",
    "When the price book can price the job, set action to ready.",
    "Follow the owner instructions.",
    'Return JSON only: {"action":"ask"|"ready"|"cannot_price","question":"...","reason":"..."}',
  ].join(" ");

  const payload = {
    instructions,
    priceBook: catalog,
    conversation: messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  };

  let raw = "";
  if (provider === "gemini") {
    raw = await generateGeminiText({
      prompt: `${system}\n${JSON.stringify(payload)}`,
      json: true,
    });
  } else if (provider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return null;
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
          { role: "system", content: system },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
    });
    await throwIfModelFailed(response, "OpenAI");
    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    raw = data.choices[0]?.message?.content ?? "";
  } else {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return null;
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL ?? "claude-3-5-haiku-latest",
        max_tokens: 400,
        messages: [
          {
            role: "user",
            content: `${system}\n${JSON.stringify(payload)}`,
          },
        ],
      }),
    });
    await throwIfModelFailed(response, "Anthropic");
    const data = (await response.json()) as {
      content: { type: string; text: string }[];
    };
    raw = data.content.find((part) => part.type === "text")?.text ?? "";
  }

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  const parsed = JSON.parse(jsonMatch[0]) as ModelTurn;

  if (parsed.action === "cannot_price") {
    return {
      status: "cannot_price",
      reply:
        parsed.reason?.trim() ||
        "This job is not on the price list, so I cannot give a number. Leave your name and email if you want the shop to follow up.",
      jobDescription,
    };
  }

  if (parsed.action === "ask") {
    const question = parsed.question?.trim();
    if (!question || brokenQuestion(question)) {
      return decideWithMock(messages, priceBook);
    }
    const mockCheck = decideWithMock(messages, priceBook);
    if (mockCheck.status === "need_confirm" || mockCheck.status === "need_contact") {
      return mockCheck;
    }
    return {
      status: "ask",
      reply: question,
      jobDescription,
    };
  }

  if (parsed.action === "ready") {
    const mockCheck = decideWithMock(messages, priceBook);
    if (
      mockCheck.status === "ask" ||
      mockCheck.status === "cannot_price" ||
      mockCheck.status === "need_confirm"
    ) {
      return mockCheck;
    }
    return {
      status: "need_contact",
      reply: "",
      jobDescription,
    };
  }

  return null;
}

export async function decideConversationTurn(
  messages: ConversationMessage[],
  priceBook: PriceItem[],
  settings: BusinessSettings,
): Promise<ConversationDecision> {
  const preferred = preferredModelProvider();
  const providers: Array<"gemini" | "openai" | "anthropic"> = [];
  if (preferred) providers.push(preferred);
  if (preferred !== "openai" && process.env.OPENAI_API_KEY) providers.push("openai");
  if (preferred !== "anthropic" && process.env.ANTHROPIC_API_KEY) {
    providers.push("anthropic");
  }

  for (const provider of providers) {
    try {
      const modeled = await decideWithModel(
        messages,
        priceBook,
        quoteRules(settings),
        provider,
      );
      if (modeled) return modeled;
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
    }
  }

  return decideWithMock(messages, priceBook);
}

export async function writeQuoteFromConversation(
  input: {
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    jobDescription: string;
  },
  priceBook: PriceItem[],
  instructions: string,
  messages: ConversationMessage[] = [],
): Promise<GroundedQuote | null> {
  const jobDescription = conversationText(messages) || input.jobDescription;
  const matched = matchPriceBookItems(jobDescription, priceBook);
  const resolvedQuantities = resolveConversationQuantities(messages, matched);
  return generateQuote(
    { ...input, jobDescription, resolvedQuantities },
    priceBook,
    instructions,
  );
}
