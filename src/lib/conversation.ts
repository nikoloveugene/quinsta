import {
  customerDoesNotKnow,
  extractQuantity,
  generateQuote,
  matchPriceBookItems,
  missingQuantities,
  needsWorkAreaSize,
  unitNeedsQuantity,
  type GroundedQuote,
} from "./quote-engine";
import type {
  BusinessSettings,
  ConversationMessage,
  PriceItem,
} from "./types";

export const OPENING_MESSAGE =
  "What job do you need a price for? Describe the work in a sentence or two.";

export type ConversationStatus =
  | "ask"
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

function askedAlready(messages: ConversationMessage[], snippet: string): boolean {
  const needle = snippet.toLowerCase();
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      message.content.toLowerCase().includes(needle),
  );
}

function pluralUnit(unit: string): string {
  const trimmed = unit.trim();
  if (!trimmed) return "units";
  if (/s$/i.test(trimmed) || /\b(ft|sq ft|sqft)\b/i.test(trimmed)) return trimmed;
  if (/[^aeiou]y$/i.test(trimmed)) return `${trimmed.slice(0, -1)}ies`;
  return `${trimmed}s`;
}

function quantityQuestion(item: PriceItem): string {
  return `How many ${pluralUnit(item.unit)} of ${item.name} do you need?`;
}

function decideWithMock(
  messages: ConversationMessage[],
  priceBook: PriceItem[],
): ConversationDecision {
  const jobDescription = customerText(messages);
  const lastCustomer =
    [...messages].reverse().find((message) => message.role === "customer")
      ?.content ?? "";

  if (!jobDescription) {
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

  const missing = missingQuantities(matched, jobDescription);
  if (missing.length > 0) {
    const item = missing[0];
    if (
      customerDoesNotKnow(lastCustomer) &&
      askedAlready(messages, `how many ${item.unit.toLowerCase()}`)
    ) {
      return {
        status: "cannot_price",
        reply: `The price list charges ${item.name} by the ${item.unit}. Without that amount I cannot write a number. Leave your name and email if you want the shop to follow up.`,
        jobDescription,
      };
    }
    return {
      status: "ask",
      reply: quantityQuestion(item),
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

  if (
    needsWorkAreaSize(matched, jobDescription) &&
    askedAlready(messages, "size of the work area") &&
    customerDoesNotKnow(lastCustomer)
  ) {
    // Continue with the listed package price. Do not invent a different number.
  }

  for (const item of matched) {
    if (
      unitNeedsQuantity(item.unit) &&
      extractQuantity(item.unit, jobDescription) == null
    ) {
      return {
        status: "ask",
        reply: quantityQuestion(item),
        jobDescription,
      };
    }
  }

  return {
    status: "need_contact",
    reply:
      "I have enough to price this from the price list. What name and email should I send the estimate to?",
    jobDescription,
  };
}

async function decideWithModel(
  messages: ConversationMessage[],
  priceBook: PriceItem[],
  instructions: string,
  provider: "openai" | "anthropic",
): Promise<ConversationDecision | null> {
  const jobDescription = customerText(messages);
  const catalog = priceBook.map((item) => ({
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    price: item.price,
    notes: item.notes ?? "",
  }));

  const system = [
    "You help a shop quote jobs from its price book.",
    "Ask one short question at a time when a needed quantity, size, or service detail is missing.",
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
    conversation: messages,
  };

  let raw = "";
  if (provider === "openai") {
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
    if (!response.ok) return null;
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
    if (!response.ok) return null;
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
    if (!question) return null;
    return {
      status: "ask",
      reply: question,
      jobDescription,
    };
  }

  if (parsed.action === "ready") {
    const mockCheck = decideWithMock(messages, priceBook);
    if (mockCheck.status === "ask" || mockCheck.status === "cannot_price") {
      return mockCheck;
    }
    return {
      status: "need_contact",
      reply:
        "I have enough to price this from the price list. What name and email should I send the estimate to?",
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
  if (process.env.OPENAI_API_KEY) {
    try {
      const modeled = await decideWithModel(
        messages,
        priceBook,
        settings.instructions,
        "openai",
      );
      if (modeled) return modeled;
    } catch {
      // fall through to mock
    }
  }

  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const modeled = await decideWithModel(
        messages,
        priceBook,
        settings.instructions,
        "anthropic",
      );
      if (modeled) return modeled;
    } catch {
      // fall through to mock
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
): Promise<GroundedQuote | null> {
  return generateQuote(input, priceBook, instructions);
}
