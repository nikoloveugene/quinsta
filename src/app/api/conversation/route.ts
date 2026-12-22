import { NextResponse } from "next/server";
import {
  OPENING_MESSAGE,
  decideConversationTurn,
  writeQuoteFromConversation,
} from "@/lib/conversation";
import { sendQuoteEmails, sendUnpricedFollowUp } from "@/lib/email";
import { buildPdfFileName, buildQuoteName } from "@/lib/quote-name";
import { refuseCrossSiteWrite } from "@/lib/request-guard";
import { isAllowedSiteKey } from "@/lib/site-key";
import { isModelQuotaError } from "@/lib/model-provider";
import { quoteRules } from "@/lib/quote-rules";
import { refuseUnverified, requireViewer } from "@/lib/require-viewer";
import {
  MAX_CONVERSATION_MESSAGES,
  MAX_MESSAGE_LENGTH,
  contactFieldError,
  refuseRateLimit,
  textTooLong,
} from "@/lib/request-limits";
import { readStore, updateStore } from "@/lib/store";
import type { ConversationMessage, Quote } from "@/lib/types";

export async function GET(request: Request) {
  const denied = await refuseUnverified(request);
  if (denied) return denied;

  return NextResponse.json({
    status: "ask",
    reply: OPENING_MESSAGE,
  });
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;

  const blocked = refuseCrossSiteWrite(request);
  if (blocked) return blocked;

  const limited = refuseRateLimit(
    `conversation:${viewer.sub}`,
    30,
    10 * 60 * 1000,
    "Too many quote requests. Wait a few minutes and try again.",
  );
  if (limited) return limited;

  try {
    return await handleConversation(request, viewer.sub);
  } catch (err) {
    if (isModelQuotaError(err)) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not continue the conversation.",
      },
      { status: 500 },
    );
  }
}

async function handleConversation(request: Request, viewerSub: string) {
  const body = (await request.json()) as {
    siteKey?: string;
    messages?: ConversationMessage[];
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    followUp?: boolean;
  };

  const store = await readStore();
  if (!isAllowedSiteKey(body.siteKey, store.settings)) {
    return NextResponse.json({ error: "Invalid site key." }, { status: 403 });
  }

  const messages = Array.isArray(body.messages)
    ? body.messages
        .filter(
          (message) =>
            message &&
            (message.role === "assistant" || message.role === "customer") &&
            typeof message.content === "string",
        )
        .map((message) => ({
          role: message.role,
          content: message.content.trim(),
        }))
        .filter((message) => message.content.length > 0)
    : [];

  if (messages.length > MAX_CONVERSATION_MESSAGES) {
    return NextResponse.json(
      { error: "That conversation is too long." },
      { status: 400 },
    );
  }
  if (messages.some((message) => textTooLong(message.content, MAX_MESSAGE_LENGTH))) {
    return NextResponse.json(
      { error: "That message is too long." },
      { status: 400 },
    );
  }

  const customerName = body.customerName?.trim() ?? "";
  const customerEmail = body.customerEmail?.trim() ?? "";
  const customerPhone = body.customerPhone?.trim() ?? "";
  const sendingContact = Boolean(customerName || customerEmail || body.followUp);
  if (sendingContact) {
    const contactError = contactFieldError({
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
    });
    if (contactError) {
      return NextResponse.json({ error: contactError }, { status: 400 });
    }
    const emailLimited = refuseRateLimit(
      `conversation-email:${viewerSub}`,
      5,
      10 * 60 * 1000,
      "Too many quote requests. Wait a few minutes and try again.",
    );
    if (emailLimited) return emailLimited;
  }

  const decision = await decideConversationTurn(
    messages,
    store.priceBook,
    store.settings,
  );

  if (decision.status === "cannot_price") {
    if (body.followUp) {
      if (!customerName || !customerEmail) {
        return NextResponse.json(
          { error: "Name and email are required for a follow-up." },
          { status: 400 },
        );
      }
      await sendUnpricedFollowUp({
        customerName,
        customerEmail,
        customerPhone,
        jobDescription: decision.jobDescription,
        settings: store.settings,
      });
      return NextResponse.json({
        status: "cannot_price",
        reply:
          "The shop has your request. No estimate was sent, because this job is not on the price list.",
        followUpSent: true,
        jobDescription: decision.jobDescription,
      });
    }

    return NextResponse.json({
      status: "cannot_price",
      reply: decision.reply,
      jobDescription: decision.jobDescription,
    });
  }

  if (decision.status !== "need_contact") {
    return NextResponse.json({
      status: decision.status,
      reply: decision.reply,
      jobDescription: decision.jobDescription,
    });
  }

  if (!customerName || !customerEmail) {
    const preview = await writeQuoteFromConversation(
      {
        customerName: "Customer",
        customerEmail: "pending@example.com",
        customerPhone: "",
        jobDescription: decision.jobDescription,
      },
      store.priceBook,
      quoteRules(store.settings),
      messages,
    );

    if (!preview) {
      return NextResponse.json({
        status: "cannot_price",
        reply:
          "This job is not on the price list, so I cannot give a number. Leave your name and email if you want the shop to follow up.",
        jobDescription: decision.jobDescription,
      });
    }

    const quoteName = buildQuoteName(preview.lineItems);
    return NextResponse.json({
      status: "need_contact",
      reply: "",
      quoteName,
      pdfFileName: buildPdfFileName(quoteName),
      jobDescription: decision.jobDescription,
    });
  }

  const draft = await writeQuoteFromConversation(
    {
      customerName,
      customerEmail,
      customerPhone,
      jobDescription: decision.jobDescription,
    },
    store.priceBook,
    quoteRules(store.settings),
    messages,
  );

  if (!draft) {
    return NextResponse.json({
      status: "cannot_price",
      reply:
        "This job is not on the price list, so I cannot give a number. Leave your name and email if you want the shop to follow up.",
      jobDescription: decision.jobDescription,
    });
  }

  const quoteName = buildQuoteName(draft.lineItems);
  const quote: Quote = {
    ...draft,
    id: `qt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    status: "sent",
    quoteName,
    pdfFileName: buildPdfFileName(quoteName),
    conversation: [
      { role: "assistant", content: OPENING_MESSAGE },
      ...messages,
    ],
  };

  await updateStore((current) => ({
    ...current,
    quotes: [quote, ...current.quotes],
    settings: {
      ...current.settings,
      approvalMode: "instant",
    },
  }));

  await sendQuoteEmails(quote, store.settings);

  return NextResponse.json({
    status: "quoted",
    reply:
      "Your estimate is ready and on its way to your email. The shop got a copy too.",
    quote,
    jobDescription: decision.jobDescription,
  });
}
