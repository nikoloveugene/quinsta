import { buildQuotePdf } from "./quote-pdf";
import { updateStore } from "./store";
import type { BusinessSettings, EmailRecord, Quote } from "./types";

function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

export function formatQuoteBody(
  quote: Quote,
  settings: BusinessSettings,
  audience: "customer" | "owner",
): string {
  const lines = quote.lineItems
    .map(
      (item) =>
        `- ${item.name} (${item.sku}): ${item.quantity} ${item.unit} × ${money(item.unitPrice)} = ${money(item.lineTotal)}`,
    )
    .join("\n");

  const header =
    audience === "owner"
      ? `Quote sent to ${quote.customerName}`
      : `Your estimate from ${settings.businessName}`;

  const template = settings.quoteTemplate?.trim();
  const filled = template
    ? template
        .replaceAll("{{quoteName}}", quote.quoteName || "Estimate")
        .replaceAll("{{jobDescription}}", quote.jobDescription)
        .replaceAll("{{lineItems}}", lines)
        .replaceAll("{{total}}", money(quote.total))
        .replaceAll(
          "{{assumptions}}",
          quote.assumptions.map((a) => `- ${a}`).join("\n"),
        )
        .replaceAll(
          "{{exclusions}}",
          quote.exclusions.map((e) => `- ${e}`).join("\n"),
        )
        .replaceAll("{{disclaimer}}", settings.disclaimer)
        .replaceAll("{{customerName}}", quote.customerName)
    : [
        quote.quoteName ? `Quote: ${quote.quoteName}` : "",
        `Job: ${quote.jobDescription}`,
        "",
        "Line items:",
        lines,
        "",
        `Total: ${money(quote.total)}`,
        "",
        "Assumptions:",
        ...quote.assumptions.map((a) => `- ${a}`),
        "",
        "Not included:",
        ...quote.exclusions.map((e) => `- ${e}`),
        "",
        settings.disclaimer,
      ]
        .filter((line, index, all) => line !== "" || all[index - 1] !== "")
        .join("\n");

  const rows = [header, ""];
  if (quote.pdfFileName) rows.push(`Attached: ${quote.pdfFileName}`, "");
  rows.push(filled);
  return rows.join("\n");
}

export function buildCustomerEstimateContent(
  quote: Quote,
  settings: BusinessSettings,
): { to: string; subject: string; body: string } {
  return {
    to: quote.customerEmail,
    subject: `Your estimate from ${settings.businessName}`,
    body: formatQuoteBody(quote, settings, "customer"),
  };
}

export function buildOwnerNoticeContent(
  quote: Quote,
  settings: BusinessSettings,
): { to: string; subject: string; body: string } {
  const body = [
    `An estimate was emailed to ${quote.customerName} <${quote.customerEmail}>.`,
    quote.customerPhone ? `Phone: ${quote.customerPhone}` : "",
    "",
    "Quote copy:",
    formatQuoteBody(quote, settings, "owner"),
    "",
    "Open Quinsta admin → Quotes to check the line items and confirm the result looks right.",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    to: settings.ownerEmail,
    subject: `Quote sent to ${quote.customerName} — ${money(quote.total)}`,
    body,
  };
}

async function sendViaResend(opts: {
  to: string;
  subject: string;
  body: string;
  from: string;
  attachment?: { filename: string; content: Buffer };
}): Promise<"resend" | "mock"> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return "mock";

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: opts.from,
        to: [opts.to],
        subject: opts.subject,
        text: opts.body,
        attachments: opts.attachment
          ? [
              {
                filename: opts.attachment.filename,
                content: opts.attachment.content.toString("base64"),
              },
            ]
          : undefined,
      }),
    });
    if (!response.ok) return "mock";
    return "resend";
  } catch {
    return "mock";
  }
}

function newEmailRecord(
  partial: Omit<EmailRecord, "id" | "createdAt">,
): EmailRecord {
  return {
    ...partial,
    id: `em_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
}

async function recordEmails(records: EmailRecord[]): Promise<void> {
  if (records.length === 0) return;
  await updateStore((store) => ({
    ...store,
    emails: [...records, ...store.emails].slice(0, 100),
  }));
}

async function recordEmail(
  partial: Omit<EmailRecord, "id" | "createdAt">,
): Promise<EmailRecord> {
  const email = newEmailRecord(partial);
  await recordEmails([email]);
  return email;
}

/** Send + log customer + owner copies in one store write. */
export async function sendQuoteEmails(
  quote: Quote,
  settings: BusinessSettings,
): Promise<{ customer: EmailRecord; owner: EmailRecord }> {
  const customerContent = buildCustomerEstimateContent(quote, settings);
  const ownerContent = buildOwnerNoticeContent(quote, settings);
  const pdf =
    quote.pdfFileName != null
      ? {
          filename: quote.pdfFileName,
          content: buildQuotePdf(quote, settings),
        }
      : undefined;

  const customerProvider = await sendViaResend({
    ...customerContent,
    from: settings.fromEmail,
    attachment: pdf,
  });
  const ownerProvider = await sendViaResend({
    ...ownerContent,
    from: settings.fromEmail,
    attachment: pdf,
  });

  const customer = newEmailRecord({
    ...customerContent,
    kind: "customer_estimate",
    quoteId: quote.id,
    provider: customerProvider,
  });
  const owner = newEmailRecord({
    ...ownerContent,
    kind: "owner_notice",
    quoteId: quote.id,
    provider: ownerProvider,
  });

  await recordEmails([customer, owner]);
  return { customer, owner };
}

/** Owner copy: quote already went to the customer. */
export async function emailOwnerNotice(
  quote: Quote,
  settings: BusinessSettings,
): Promise<EmailRecord> {
  const content = buildOwnerNoticeContent(quote, settings);
  const provider = await sendViaResend({
    ...content,
    from: settings.fromEmail,
    attachment: quote.pdfFileName
      ? {
          filename: quote.pdfFileName,
          content: buildQuotePdf(quote, settings),
        }
      : undefined,
  });

  return recordEmail({
    ...content,
    kind: "owner_notice",
    quoteId: quote.id,
    provider,
  });
}

/** @deprecated Use emailOwnerNotice — kept for older approve paths */
export async function emailOwnerDraft(
  quote: Quote,
  settings: BusinessSettings,
): Promise<EmailRecord> {
  return emailOwnerNotice(quote, settings);
}

export async function sendUnpricedFollowUp(opts: {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  jobDescription: string;
  settings: BusinessSettings;
}): Promise<EmailRecord> {
  const body = [
    `${opts.customerName} asked for a price that is not on the price book.`,
    `Email: ${opts.customerEmail}`,
    opts.customerPhone ? `Phone: ${opts.customerPhone}` : "",
    "",
    "Job:",
    opts.jobDescription,
    "",
    "Quinsta did not invent a number. Follow up if you want to quote this job.",
  ]
    .filter(Boolean)
    .join("\n");

  const content = {
    to: opts.settings.ownerEmail,
    subject: `Price request from ${opts.customerName} — not on the price book`,
    body,
  };
  const provider = await sendViaResend({
    ...content,
    from: opts.settings.fromEmail,
  });

  return recordEmail({
    ...content,
    kind: "owner_notice",
    provider,
  });
}

export async function emailOwnerPriceBookUpdate(opts: {
  settings: BusinessSettings;
  sourceNames: string[];
  itemCount: number;
  reason: string;
}): Promise<EmailRecord> {
  const body = [
    "The Quinsta price book was updated from the source files.",
    "",
    opts.reason,
    `Sources: ${opts.sourceNames.join(", ") || "none"}`,
    `What Quinsta understood: ${opts.itemCount} line${opts.itemCount === 1 ? "" : "s"}.`,
    "",
    "Open the hosted quote page and run an example quote with the new rules.",
  ].join("\n");

  const content = {
    to: opts.settings.ownerEmail,
    subject: "Price book updated from source files",
    body,
  };
  const provider = await sendViaResend({
    ...content,
    from: opts.settings.fromEmail,
  });

  return recordEmail({
    ...content,
    kind: "owner_notice",
    provider,
  });
}

export async function emailCustomerEstimate(
  quote: Quote,
  settings: BusinessSettings,
): Promise<EmailRecord> {
  const content = buildCustomerEstimateContent(quote, settings);
  const provider = await sendViaResend({
    ...content,
    from: settings.fromEmail,
    attachment: quote.pdfFileName
      ? {
          filename: quote.pdfFileName,
          content: buildQuotePdf(quote, settings),
        }
      : undefined,
  });

  return recordEmail({
    ...content,
    kind: "customer_estimate",
    quoteId: quote.id,
    provider,
  });
}
