"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { money } from "@/lib/format";
import { sameOriginWriteHeaders } from "@/lib/same-origin-write";
import type { ConversationMessage, Quote } from "@/lib/types";

const OPENING =
  "What job do you need a price for? Describe the work in a sentence or two.";

const EXAMPLE_JOB_DETAILS =
  "Spring cleanup for front and back yard, 3 yards of mulch in the front beds, shrub trim along the driveway, and fertilize the lawn.";

type Status = "ask" | "need_confirm" | "need_contact" | "quoted" | "cannot_price";

export function QuoteConversation({
  siteKey,
  businessName,
}: {
  siteKey: string;
  businessName: string;
}) {
  const [messages, setMessages] = useState<ConversationMessage[]>([
    { role: "assistant", content: OPENING },
  ]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<Status>("ask");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteName, setQuoteName] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string | null>(null);
  const [followUpSent, setFollowUpSent] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollerRef.current?.scrollTo({
      top: scrollerRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, status, quote, loading]);

  function pasteJobExample() {
    setDraft(EXAMPLE_JOB_DETAILS);
  }

  async function postTurn(nextMessages: ConversationMessage[], extra?: object) {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/conversation", {
        method: "POST",
        headers: sameOriginWriteHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          siteKey,
          messages: nextMessages,
          ...extra,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not continue the conversation.");
      }
      setStatus(data.status);
      if (data.reply) {
        setMessages([
          ...nextMessages,
          { role: "assistant", content: data.reply },
        ]);
      } else {
        setMessages(nextMessages);
      }
      if (data.quote) setQuote(data.quote);
      if (data.quoteName) setQuoteName(data.quoteName);
      if (data.pdfFileName) setPdfFileName(data.pdfFileName);
      if (data.followUpSent) setFollowUpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  async function onSend(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || loading || (status !== "ask" && status !== "need_confirm")) return;
    const nextMessages: ConversationMessage[] = [
      ...messages,
      { role: "customer", content: text },
    ];
    setDraft("");
    setMessages(nextMessages);
    await postTurn(nextMessages);
  }

  async function onContact(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    await postTurn(messages, {
      customerName: name,
      customerEmail: email,
      customerPhone: phone,
      followUp: status === "cannot_price",
    });
  }

  function reset() {
    setMessages([{ role: "assistant", content: OPENING }]);
    setDraft("");
    setStatus("ask");
    setError(null);
    setName("");
    setEmail("");
    setPhone("");
    setQuote(null);
    setQuoteName(null);
    setPdfFileName(null);
    setFollowUpSent(false);
  }

  function PdfIcon() {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-8 w-8 shrink-0 text-primary"
        aria-hidden="true"
      >
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M8 13h8M8 17h5" />
      </svg>
    );
  }

  function SendIcon() {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="currentColor"
        className="h-4 w-4"
        aria-hidden="true"
      >
        <path d="M3.4 20.6 21 12 3.4 3.4l.1 6.7L15.2 12 3.5 13.9z" />
      </svg>
    );
  }

  const showContact =
    (status === "need_contact" || status === "cannot_price") &&
    !quote &&
    !followUpSent;

  return (
    <div className="flex min-h-[32rem] flex-col">
      <div className="mb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
          Estimate
        </p>
        <h1 className="font-display text-2xl font-semibold text-base-content sm:text-3xl">
          {businessName}
        </h1>
        <p className="mt-1 text-sm text-base-content/70">
          Answer a few questions. The estimate comes from the shop price list.
        </p>
      </div>

      <div
        ref={scrollerRef}
        className="flex-1 space-y-3 overflow-y-auto pb-4"
      >
        {messages.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={`chat ${
              message.role === "assistant" ? "chat-start" : "chat-end"
            }`}
          >
            <div
              className={`chat-bubble text-sm ${
                message.role === "assistant"
                  ? "bg-base-200 text-base-content"
                  : "chat-bubble-customer"
              }`}
            >
              {message.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="chat chat-start">
            <div className="chat-bubble bg-base-200">
              <span className="loading loading-dots loading-sm" />
            </div>
          </div>
        )}
      </div>

      {quote && (
        <div className="space-y-3 border-t border-base-300 pt-4">
          <p className="font-display text-2xl font-semibold">
            Total {money(quote.total)}
          </p>
          <ul className="space-y-1 text-sm text-base-content/80">
            {quote.lineItems.map((item) => (
              <li key={item.sku}>
                {item.name}: {item.quantity} {item.unit} · {money(item.lineTotal)}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-outline btn-sm" onClick={reset}>
            Start another estimate
          </button>
        </div>
      )}

      {followUpSent && (
        <div className="border-t border-base-300 pt-4">
          <button type="button" className="btn btn-outline btn-sm" onClick={reset}>
            Start another request
          </button>
        </div>
      )}

      {error && (
        <div className="alert alert-error mb-3 text-sm">
          <span>{error}</span>
        </div>
      )}

      {(status === "ask" || status === "need_confirm") && !quote && (
        <form className="border-t border-base-300 pt-3" onSubmit={onSend}>
          <div className="relative">
            <textarea
              className="textarea textarea-bordered min-h-28 w-full resize-y px-3 pb-14 pt-3 pr-14"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Describe the job, or answer the question above."
              disabled={loading}
              required
            />
            <button
              type="button"
              className="btn btn-ghost btn-xs absolute bottom-3 left-3 text-base-content/70"
              onClick={pasteJobExample}
            >
              Paste example
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm btn-square absolute bottom-3 right-3"
              disabled={loading || !draft.trim()}
              aria-label="Send"
            >
              {loading ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <SendIcon />
              )}
            </button>
          </div>
        </form>
      )}

      {status === "need_contact" && quoteName && !quote && (
        <div className="flex items-start gap-3 border-t border-base-300 pt-4">
          <PdfIcon />
          <div className="min-w-0">
            <p className="font-medium text-base-content">{quoteName}</p>
            {pdfFileName ? (
              <p className="truncate text-xs text-base-content/60">{pdfFileName}</p>
            ) : null}
            <p className="mt-1 text-sm text-base-content/70">
              This PDF cannot be opened on this page. It is sent by email after
              you enter your contact details.
            </p>
          </div>
        </div>
      )}

      {showContact && (
        <form
          className="space-y-3 border-t border-base-300 pt-3"
          onSubmit={onContact}
        >
          <label className="form-control w-full">
            <span className="label-text mb-1">Name</span>
            <input
              className="input input-bordered w-full"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              autoComplete="name"
            />
          </label>
          <label className="form-control w-full">
            <span className="label-text mb-1">Email</span>
            <input
              type="email"
              className="input input-bordered w-full"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="email"
            />
          </label>
          <label className="form-control w-full">
            <span className="label-text mb-1">Phone</span>
            <input
              type="tel"
              className="input input-bordered w-full"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              autoComplete="tel"
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary w-full"
            disabled={loading}
          >
            {loading ? (
              <span className="loading loading-spinner loading-sm" />
            ) : status === "cannot_price" ? (
              "Send request to the shop"
            ) : (
              "Email my estimate"
            )}
          </button>
        </form>
      )}

      <p className="mt-3 text-xs text-base-content/60">
        Estimate based on the shop price list. Final price may change after the
        shop reviews the job.
      </p>
    </div>
  );
}
