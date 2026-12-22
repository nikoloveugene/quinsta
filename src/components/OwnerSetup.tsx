"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { money } from "@/lib/format";
import type { OwnerSetupState, OwnerSetupStep } from "@/lib/owner-setup";
import type { PriceItem } from "@/lib/types";

const STEPS: { id: OwnerSetupStep; title: string; next: string }[] = [
  {
    id: "instructions",
    title: "Owner instructions",
    next: "How Quinsta should build quotes",
  },
  {
    id: "quote",
    title: "Quote example",
    next: "The quote you send today",
  },
  {
    id: "files",
    title: "Pricing source files",
    next: "Your price list or shop files",
  },
];

function stepDone(setup: OwnerSetupState, id: OwnerSetupStep): boolean {
  if (id === "instructions") return setup.instructionsReady;
  if (id === "quote") return setup.quoteReady;
  return setup.filesReady;
}

export function OwnerSetup({
  initialSetup,
  initialItems = [],
  initialModelAvailable = false,
}: {
  initialSetup?: OwnerSetupState;
  initialItems?: PriceItem[];
  initialModelAvailable?: boolean;
}) {
  const router = useRouter();
  const [setup, setSetup] = useState<OwnerSetupState | null>(
    initialSetup ?? null,
  );
  const [items, setItems] = useState<PriceItem[]>(initialItems);
  const [loading, setLoading] = useState(!initialSetup);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"welcome" | "guide" | "ready">(
    initialSetup?.complete
      ? "ready"
      : initialSetup?.welcomeSeen
        ? "guide"
        : "welcome",
  );
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingQuote, setUploadingQuote] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [quoteUrl, setQuoteUrl] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [modelAvailable, setModelAvailable] = useState(initialModelAvailable);
  const quoteInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function load(silent = false) {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book", { cache: "no-store" });
      const data = (await response.json()) as {
        items?: PriceItem[];
        modelAvailable?: boolean;
        setup?: OwnerSetupState;
        error?: string;
      };
      if (!response.ok || !data.setup) {
        throw new Error("Could not load setup.");
      }
      setSetup(data.setup);
      setItems(data.items ?? []);
      setModelAvailable(Boolean(data.modelAvailable));
      if (data.setup.complete) {
        setPhase("ready");
      } else if (data.setup.welcomeSeen) {
        setPhase("guide");
      } else {
        setPhase("welcome");
      }
    } catch {
      setError("Could not load setup. Refresh the page.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!initialSetup) void load();
  }, [initialSetup]);

  async function postSetup(body: Record<string, string>) {
    const response = await fetch("/api/price-book/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json()) as {
      error?: string;
      setup?: OwnerSetupState;
      items?: PriceItem[];
    };
    if (!response.ok || !data.setup) {
      throw new Error(data.error || "Could not save that step.");
    }
    setSetup(data.setup);
    if (data.items) setItems(data.items);
    return data;
  }

  async function startGuide() {
    setSaving(true);
    setError(null);
    try {
      await postSetup({ action: "welcome" });
      setPhase("guide");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not continue.");
    } finally {
      setSaving(false);
    }
  }

  async function saveInstructions() {
    setSaving(true);
    setError(null);
    try {
      await postSetup({ action: "instructions", instructions });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save instructions.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadQuote(file: File) {
    setUploadingQuote(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/price-book/quote-template", {
        method: "POST",
        body,
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read that quote file.");
      await load(true);
      setPhase("guide");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that quote file.");
    } finally {
      setUploadingQuote(false);
      if (quoteInputRef.current) quoteInputRef.current.value = "";
    }
  }

  async function addQuoteLink() {
    const url = quoteUrl.trim();
    if (!url) return;
    setUploadingQuote(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book/quote-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read that quote link.");
      setQuoteUrl("");
      await load(true);
      setPhase("guide");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that quote link.");
    } finally {
      setUploadingQuote(false);
    }
  }

  async function generateList() {
    setGenerating(true);
    setError(null);
    try {
      const data = await postSetup({ action: "generate" });
      setItems(data.items ?? []);
      setPhase("ready");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate the price book.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function uploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploadingFiles(true);
    setError(null);
    try {
      const body = new FormData();
      for (const file of files) body.append("file", file);
      const response = await fetch("/api/price-book/upload", {
        method: "POST",
        body,
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Upload failed.");
      const refreshed = await fetch("/api/price-book", { cache: "no-store" });
      const next = (await refreshed.json()) as { setup?: OwnerSetupState };
      if (next.setup) setSetup(next.setup);
      if (next.setup?.instructionsReady && next.setup.quoteReady && next.setup.filesReady) {
        await generateList();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function addFileLink() {
    const url = fileUrl.trim();
    if (!url) return;
    setUploadingFiles(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read that link.");
      setFileUrl("");
      const refreshed = await fetch("/api/price-book", { cache: "no-store" });
      const next = (await refreshed.json()) as { setup?: OwnerSetupState };
      if (next.setup) setSetup(next.setup);
      if (next.setup?.instructionsReady && next.setup.quoteReady && next.setup.filesReady) {
        await generateList();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that link.");
    } finally {
      setUploadingFiles(false);
    }
  }

  const current = setup?.currentStep ?? "instructions";

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
        <div>
          <p className="font-display text-xl font-semibold tracking-tight text-primary">
            Quinsta
          </p>
          <p className="text-xs text-base-content/65">Price book setup</p>
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-4 sm:pt-8">
        {loading ? (
          <div className="flex justify-center py-20">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        ) : (
          <div key={phase} className="setup-panel">
            {phase === "welcome" ? (
              <section className="rounded-3xl border border-base-300/80 bg-base-100/70 p-6 shadow-[0_0_80px_rgba(245,197,24,0.06)] backdrop-blur sm:p-10">
                <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary">
                  First visit
                </p>
                <h1 className="mt-3 font-display text-3xl font-semibold leading-tight sm:text-4xl">
                  Welcome. Let’s set up your price book.
                </h1>
                <p className="mt-4 max-w-xl text-base text-base-content/75">
                  Three short steps. Add only the materials you already use to
                  quote jobs. Quinsta will not ask for anything else yet.
                </p>
                <ol className="mt-8 space-y-3 text-sm text-base-content/80">
                  <li>1. Owner instructions</li>
                  <li>2. A quote example</li>
                  <li>3. Pricing source files</li>
                </ol>
                <button
                  type="button"
                  className="btn btn-primary mt-8 w-full sm:w-auto"
                  disabled={saving}
                  onClick={() => void startGuide()}
                >
                  {saving ? (
                    <span className="loading loading-spinner loading-sm" />
                  ) : (
                    "Start setup"
                  )}
                </button>
              </section>
            ) : null}

            {phase === "guide" && setup ? (
              <section className="space-y-6">
                <div>
                  <h1 className="font-display text-2xl font-semibold sm:text-3xl">
                    Set up your price book
                  </h1>
                  <p className="mt-2 text-sm text-base-content/70 sm:text-base">
                    Stay on this step until it is saved. Done steps stay marked.
                    The next step waits.
                  </p>
                </div>

                <ol className="grid gap-2 sm:grid-cols-3">
                  {STEPS.map((step, index) => {
                    const done = stepDone(setup, step.id);
                    const active = current === step.id || (current === "generate" && step.id === "files" && generating);
                    return (
                      <li
                        key={step.id}
                        className={`rounded-2xl border px-3 py-3 transition-colors duration-300 ${
                          active
                            ? "border-primary bg-primary/10"
                            : done
                              ? "border-base-300 bg-base-100/60"
                              : "border-base-300/70 bg-base-100/30"
                        }`}
                      >
                        <p className="text-xs uppercase tracking-wide text-base-content/55">
                          {done ? "Done" : active ? "Now" : "Next"}
                        </p>
                        <p className="mt-1 font-medium">
                          {index + 1}. {step.title}
                        </p>
                      </li>
                    );
                  })}
                </ol>

                <div key={current} className="setup-panel rounded-3xl border border-base-300/80 bg-base-100/70 p-5 backdrop-blur sm:p-8">
                  {current === "instructions" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Owner instructions
                      </h2>
                      <p className="text-sm text-base-content/75">
                        Tell Quinsta what to include, what to leave out, and when
                        to refuse a firm number.
                      </p>
                      <textarea
                        className="textarea textarea-bordered min-h-40 w-full text-sm"
                        value={instructions}
                        onChange={(event) => setInstructions(event.target.value)}
                        placeholder="Example: Do not invent prices. If a quantity is missing, ask for it. Never discount labor. Refuse a firm number when the job needs a site visit."
                      />
                      <button
                        type="button"
                        className="btn btn-primary w-full sm:w-auto"
                        disabled={saving || !instructions.trim()}
                        onClick={() => void saveInstructions()}
                      >
                        {saving ? (
                          <span className="loading loading-spinner loading-sm" />
                        ) : (
                          "Save and continue"
                        )}
                      </button>
                    </div>
                  ) : null}

                  {current === "quote" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Quote example
                      </h2>
                      <p className="text-sm text-base-content/75">
                        Upload the quote you send today. Later quotes follow that
                        file’s layout.
                      </p>
                      {!modelAvailable ? (
                        <p className="text-sm text-base-content/70">
                          No model key is set. The file can still be saved, and
                          the page will say if AI did not analyze the formatting.
                        </p>
                      ) : null}
                      <input
                        ref={quoteInputRef}
                        type="file"
                        className="hidden"
                        accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void uploadQuote(file);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary w-full sm:w-auto"
                        disabled={uploadingQuote}
                        onClick={() => quoteInputRef.current?.click()}
                      >
                        {uploadingQuote ? (
                          <span className="loading loading-spinner loading-sm" />
                        ) : (
                          "Choose quote file"
                        )}
                      </button>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          className="input input-bordered w-full"
                          value={quoteUrl}
                          onChange={(event) => setQuoteUrl(event.target.value)}
                          placeholder="Or paste a Google Doc, PDF, or Drive link"
                          disabled={uploadingQuote}
                        />
                        <button
                          type="button"
                          className="btn btn-primary sm:w-auto"
                          disabled={uploadingQuote || !quoteUrl.trim()}
                          onClick={() => void addQuoteLink()}
                        >
                          Add link
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {current === "files" || current === "generate" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Pricing source files
                      </h2>
                      <p className="text-sm text-base-content/75">
                        Add Excel, PDF, a photo, or a Google Drive link. A price
                        list is enough to start.
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        multiple
                        accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                        onChange={(event) => {
                          if (event.target.files?.length) {
                            void uploadFiles(event.target.files);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary w-full sm:w-auto"
                        disabled={uploadingFiles || generating}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {uploadingFiles || generating ? (
                          <span className="loading loading-spinner loading-sm" />
                        ) : (
                          "Choose files"
                        )}
                      </button>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          className="input input-bordered w-full"
                          value={fileUrl}
                          onChange={(event) => setFileUrl(event.target.value)}
                          placeholder="Or paste a Google Doc, Sheet, or Drive link"
                          disabled={uploadingFiles || generating}
                        />
                        <button
                          type="button"
                          className="btn btn-primary sm:w-auto"
                          disabled={
                            uploadingFiles || generating || !fileUrl.trim()
                          }
                          onClick={() => void addFileLink()}
                        >
                          Add link
                        </button>
                      </div>
                      {generating ? (
                        <p className="text-sm text-base-content/75">
                          Building your price book list…
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}

            {phase === "ready" ? (
              <section className="space-y-6">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary">
                    Ready
                  </p>
                  <h1 className="mt-2 font-display text-3xl font-semibold">
                    Your price book list
                  </h1>
                  <p className="mt-2 text-sm text-base-content/70">
                    These lines came from the materials you added. You can edit
                    them later on the price book page.
                  </p>
                </div>
                <div className="price-book-reveal space-y-3">
                  {items.map((item) => (
                    <div
                      key={item.sku}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-base-300/80 bg-base-100/70 px-4 py-3"
                    >
                      <div>
                        <p className="font-medium">{item.name}</p>
                        <p className="text-xs text-base-content/55">
                          {item.sku} · per {item.unit}
                        </p>
                      </div>
                      <p className="font-semibold">{money(item.price)}</p>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-primary w-full sm:w-auto"
                  onClick={() => router.push("/admin/price-book")}
                >
                  Open price book
                </button>
              </section>
            ) : null}

            {error ? (
              <div className="alert alert-error mt-6 text-sm">
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        )}
      </main>
    </div>
  );
}
