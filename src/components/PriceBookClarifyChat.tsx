"use client";

import { FormEvent, useState } from "react";
import { readApiJson } from "@/lib/read-api-json";
import { sameOriginWriteHeaders } from "@/lib/same-origin-write";
import type { PriceBookClarificationMessage } from "@/lib/types";

export type PriceBookClarificationState = {
  pending: boolean;
  messages: PriceBookClarificationMessage[];
  modelAvailable: boolean;
};

export function PriceBookClarifyChat({
  clarification,
  onAnswered,
}: {
  clarification: PriceBookClarificationState | null;
  onAnswered: (data: {
    items?: unknown;
    source?: string;
    sources?: unknown;
    warnings?: string[];
    message?: string;
    setup?: unknown;
    clarification?: PriceBookClarificationState;
    confident?: boolean;
  }) => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!clarification?.pending && !(clarification?.messages.length)) {
    return null;
  }

  const pending = Boolean(clarification?.pending);
  const canAnswer = pending && Boolean(clarification?.modelAvailable);

  async function onSend(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book/clarify", {
        method: "POST",
        headers: sameOriginWriteHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify({ message }),
      });
      const data = await readApiJson<{
        error?: string;
        items?: unknown;
        source?: string;
        sources?: unknown;
        warnings?: string[];
        message?: string;
        setup?: unknown;
        clarification?: PriceBookClarificationState;
        confident?: boolean;
      }>(response, "Could not send that answer.");
      if (!response.ok) {
        throw new Error(data.error || "Could not send that answer.");
      }
      setDraft("");
      onAnswered(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that answer.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-base-300/80 bg-base-100/70 p-4 sm:p-5">
      <div>
        <h2 className="font-display text-lg font-semibold">Price book questions</h2>
        <p className="mt-1 text-sm text-base-content/70">
          Quinsta asks here when a pricing source is unclear. The price book is
          written only after those answers make the source solid.
        </p>
      </div>
      <div className="space-y-2">
        {(clarification?.messages ?? []).map((message, index) => (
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
        {sending ? (
          <div className="chat chat-start">
            <div className="chat-bubble bg-base-200">
              <span className="loading loading-dots loading-sm" />
            </div>
          </div>
        ) : null}
      </div>
      {error ? (
        <div className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      ) : null}
      {canAnswer ? (
        <form onSubmit={onSend}>
          <div className="relative">
            <textarea
              className="textarea textarea-bordered min-h-24 w-full resize-y px-3 pb-12 pt-3 pr-14 text-sm"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Answer the question above."
              disabled={sending}
              required
            />
            <button
              type="submit"
              className="btn btn-primary btn-sm absolute bottom-3 right-3"
              disabled={sending || !draft.trim()}
            >
              {sending ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                "Send"
              )}
            </button>
          </div>
        </form>
      ) : pending ? (
        <p className="text-sm text-base-content/70">
          AI cannot ask follow-up questions until a model key is set. The source
          file was kept, and the price book was not written from mapped file
          rows.
        </p>
      ) : null}
    </section>
  );
}
