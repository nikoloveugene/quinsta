"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  PriceBookClarifyChat,
  type PriceBookClarificationState,
} from "@/components/PriceBookClarifyChat";
import { ThemeToggle } from "@/components/ThemeToggle";
import { money } from "@/lib/format";
import type { OwnerSetupState, OwnerSetupStep } from "@/lib/owner-setup";
import { DEFAULT_SETTINGS } from "@/lib/seed";
import { readApiJson } from "@/lib/read-api-json";
import { sameOriginWriteHeaders } from "@/lib/same-origin-write";
import type { PriceItem } from "@/lib/types";
import {
  PRICE_READ_STATUS,
  waitForPriceRead,
} from "@/lib/wait-for-price-read";

const STEPS: { id: Exclude<OwnerSetupStep, "generate">; title: string }[] = [
  { id: "files", title: "Pricing source files" },
  { id: "quote", title: "Quote template" },
  { id: "instructions", title: "Owner instructions" },
];

function stepDone(setup: OwnerSetupState, id: OwnerSetupStep): boolean {
  if (id === "instructions") return setup.instructionsReady;
  if (id === "quote") return setup.quoteReady;
  return setup.filesReady;
}

function firstOpenStep(
  setup: OwnerSetupState | undefined,
): Exclude<OwnerSetupStep, "generate"> {
  if (!setup || setup.currentStep === "generate" || !setup.currentStep) {
    return "files";
  }
  return setup.currentStep;
}

function defaultInstructions(value: string | undefined): string {
  return value?.trim() ? value : DEFAULT_SETTINGS.instructions;
}

export function OwnerSetup({
  initialSetup,
  initialItems = [],
  initialModelAvailable = false,
  initialInstructions,
}: {
  initialSetup?: OwnerSetupState;
  initialItems?: PriceItem[];
  initialModelAvailable?: boolean;
  initialInstructions?: string;
}) {
  const router = useRouter();
  const [setup, setSetup] = useState<OwnerSetupState | null>(
    initialSetup ?? null,
  );
  const [items, setItems] = useState<PriceItem[]>(initialItems);
  const [loading, setLoading] = useState(!initialSetup);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [phase, setPhase] = useState<"welcome" | "guide" | "ready">(
    initialSetup?.complete
      ? "ready"
      : initialSetup?.welcomeSeen
        ? "guide"
        : "welcome",
  );
  const [activeStep, setActiveStep] = useState<
    Exclude<OwnerSetupStep, "generate">
  >(firstOpenStep(initialSetup));
  const [instructions, setInstructions] = useState(
    defaultInstructions(initialInstructions || initialSetup?.instructions),
  );
  const [saving, setSaving] = useState(false);
  const [uploadingQuote, setUploadingQuote] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [modelAvailable, setModelAvailable] = useState(initialModelAvailable);
  const [clarification, setClarification] =
    useState<PriceBookClarificationState | null>(null);
  const quoteInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function load(silent = false) {
    if (!silent) setLoading(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch("/api/price-book", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await readApiJson<{
        items?: PriceItem[];
        modelAvailable?: boolean;
        setup?: OwnerSetupState;
        settings?: { instructions?: string };
        clarification?: PriceBookClarificationState;
        error?: string;
      }>(response, "Could not load setup.");
      if (!response.ok || !data.setup) {
        throw new Error("Could not load setup.");
      }
      setSetup(data.setup);
      setItems(data.items ?? []);
      setModelAvailable(Boolean(data.modelAvailable));
      setClarification(data.clarification ?? null);
      setInstructions(
        defaultInstructions(data.setup.instructions || data.settings?.instructions),
      );
      if (data.setup.complete) {
        setPhase("ready");
      } else if (data.setup.welcomeSeen) {
        setPhase("guide");
      } else {
        setPhase("welcome");
      }
      if (data.setup.analysisPending) {
        setLoading(false);
        try {
          setStatus(PRICE_READ_STATUS);
          await analyzeSavedFiles();
          setStatus(null);
        } catch (err) {
          setStatus(null);
          setError(
            err instanceof Error
              ? err.message
              : "Quinsta could not finish reading the saved file. Try again.",
          );
        }
      }
    } catch {
      setError("Could not load setup. Refresh the page.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(Boolean(initialSetup));
  }, [initialSetup]);

  async function postSetup(body: Record<string, string>) {
    const response = await fetch("/api/price-book/setup", {
      method: "POST",
      headers: sameOriginWriteHeaders({ "Content-Type": "application/json" }),
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = await readApiJson<{
      error?: string;
      setup?: OwnerSetupState;
      items?: PriceItem[];
      clarification?: PriceBookClarificationState;
      confident?: boolean;
      analysisPending?: boolean;
      message?: string;
    }>(response, "Could not save that step.");
    if (!response.ok || !data.setup) {
      throw new Error(data.error || "Could not save that step.");
    }
    setSetup(data.setup);
    if (data.items) setItems(data.items);
    if (data.clarification) setClarification(data.clarification);
    return data;
  }

  async function startGuide() {
    setSaving(true);
    setError(null);
    try {
      await postSetup({ action: "welcome" });
      setActiveStep("files");
      setPhase("guide");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not continue.");
    } finally {
      setSaving(false);
    }
  }

  async function generateList() {
    setGenerating(true);
    setError(null);
    setStatus(null);
    try {
      let data = await postSetup({ action: "generate" });
      if (data.analysisPending || data.setup?.analysisPending) {
        setStatus(PRICE_READ_STATUS);
        const finished = await waitForPriceRead(data, setStatus);
        if (finished.setup) setSetup(finished.setup);
        if (finished.items) setItems(finished.items);
        if (finished.clarification) setClarification(finished.clarification);
        data = await postSetup({ action: "generate" });
      }
      setItems(data.items ?? []);
      if (data.setup?.analysisPending) {
        setStatus(PRICE_READ_STATUS);
        const finished = await waitForPriceRead(data, setStatus);
        if (finished.setup) setSetup(finished.setup);
        if (finished.items) setItems(finished.items);
        data = await postSetup({ action: "generate" });
        setItems(data.items ?? []);
      }
      setStatus(null);
      if (data.setup?.complete && data.confident !== false) {
        setPhase("ready");
      } else {
        setPhase("guide");
      }
    } catch (err) {
      setStatus(null);
      setError(
        err instanceof Error ? err.message : "Could not generate the price book.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function maybeGenerate(next: OwnerSetupState | null | undefined) {
    if (next?.instructionsReady && next.quoteReady && next.filesReady) {
      await generateList();
    }
  }

  async function saveInstructionsAndContinue() {
    setSaving(true);
    setError(null);
    try {
      const data = await postSetup({
        action: "instructions",
        instructions: defaultInstructions(instructions),
      });
      await maybeGenerate(data.setup);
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
        headers: sameOriginWriteHeaders(),
        credentials: "same-origin",
        body,
      });
      const data = await readApiJson<{ error?: string }>(
        response,
        "Could not read that quote file.",
      );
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

  async function analyzeSavedFiles() {
    const response = await fetch("/api/price-book/analyze", {
      method: "POST",
      headers: sameOriginWriteHeaders(),
      credentials: "same-origin",
    });
    const data = await readApiJson<{
      error?: string;
      setup?: OwnerSetupState;
      items?: PriceItem[];
      clarification?: PriceBookClarificationState;
      analysisPending?: boolean;
      message?: string;
    }>(response, "Could not read the saved price file.");
    if (!response.ok) {
      throw new Error(data.error || "Could not read the saved price file.");
    }
    if (data.setup) setSetup(data.setup);
    if (data.items) setItems(data.items);
    if (data.clarification) setClarification(data.clarification);
    if (data.analysisPending || data.setup?.analysisPending) {
      setStatus(PRICE_READ_STATUS);
    }
    const finished = await waitForPriceRead(data, setStatus);
    if (finished.setup) setSetup(finished.setup);
    if (finished.items) setItems(finished.items);
    if (finished.clarification) setClarification(finished.clarification);
    setStatus(null);
    return finished.setup ?? data.setup;
  }

  async function refreshSetup() {
    const refreshed = await fetch("/api/price-book", {
      cache: "no-store",
      credentials: "same-origin",
    });
    const next = await readApiJson<{
      setup?: OwnerSetupState;
      clarification?: PriceBookClarificationState;
    }>(refreshed, "Could not refresh setup.");
    if (next.setup) setSetup(next.setup);
    if (next.clarification) setClarification(next.clarification);
    return next.setup;
  }

  async function uploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploadingFiles(true);
    setError(null);
    setStatus(null);
    let fileSaved = false;
    try {
      const body = new FormData();
      for (const file of files) body.append("file", file);
      const response = await fetch("/api/price-book/upload", {
        method: "POST",
        headers: sameOriginWriteHeaders(),
        credentials: "same-origin",
        body,
      });
      const data = await readApiJson<{
        error?: string;
        setup?: OwnerSetupState;
        clarification?: PriceBookClarificationState;
        analysisPending?: boolean;
      }>(response, "Upload failed.");
      if (!response.ok) throw new Error(data.error || "Upload failed.");
      fileSaved = Boolean(data.setup?.filesReady);
      if (data.setup) setSetup(data.setup);
      if (data.clarification) setClarification(data.clarification);
      let nextSetup = data.setup ?? (await refreshSetup());
      if (data.analysisPending || nextSetup?.analysisPending) {
        setStatus(PRICE_READ_STATUS);
        nextSetup = (await analyzeSavedFiles()) ?? nextSetup;
      }
      setStatus(null);
      await maybeGenerate(nextSetup);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Upload failed.";
      setStatus(null);
      setError(
        fileSaved && !/^The file was saved\./.test(message)
          ? `The file was saved. ${message}`
          : message,
      );
      if (fileSaved) await refreshSetup().catch(() => undefined);
    } finally {
      setUploadingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function goNext() {
    if (activeStep === "files") {
      if (!setup?.filesReady) {
        setError("Add a pricing source file first.");
        return;
      }
      setActiveStep("quote");
      return;
    }
    if (activeStep === "quote") {
      setActiveStep("instructions");
      return;
    }
    void saveInstructionsAndContinue();
  }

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
                  quote jobs. You can move between steps at any time.
                </p>
                <ol className="mt-8 space-y-3 text-sm text-base-content/80">
                  <li>1. Pricing source files</li>
                  <li>2. Quote template</li>
                  <li>3. Owner instructions</li>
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
                    Open any step. Done stays marked. Next moves forward when
                    you are ready.
                  </p>
                </div>

                <ol className="grid gap-2 sm:grid-cols-3">
                  {STEPS.map((step, index) => {
                    const done = stepDone(setup, step.id);
                    const active = activeStep === step.id;
                    return (
                      <li key={step.id}>
                        <button
                          type="button"
                          className={`w-full rounded-2xl border px-3 py-3 text-left transition-colors duration-300 ${
                            active
                              ? "border-primary bg-primary/10"
                              : done
                                ? "border-base-300 bg-base-100/60"
                                : "border-base-300/70 bg-base-100/30"
                          }`}
                          onClick={() => setActiveStep(step.id)}
                        >
                          <p className="text-xs uppercase tracking-wide text-base-content/55">
                            {done ? "Done" : active ? "Now" : "Open"}
                          </p>
                          <p className="mt-1 font-medium">
                            {index + 1}. {step.title}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ol>

                <div
                  key={activeStep}
                  className="setup-panel rounded-3xl border border-base-300/80 bg-base-100/70 p-5 backdrop-blur sm:p-8"
                >
                  {activeStep === "files" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Pricing source files
                      </h2>
                      <p className="text-sm text-base-content/75">
                        Add Excel, PDF, Word, a photo, or a Google Doc or Sheet
                        saved on this computer. A price list is enough to start.
                      </p>
                      {setup.fileNames.length > 0 ? (
                        <p className="text-sm text-base-content/80">
                          Added: {setup.fileNames.join(", ")}
                        </p>
                      ) : null}
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="sr-only"
                        multiple
                        accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                        onChange={(event) => {
                          if (event.target.files?.length) {
                            void uploadFiles(event.target.files);
                          }
                        }}
                      />
                    </div>
                  ) : null}

                  {activeStep === "quote" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Quote template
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
                      {setup.quoteTemplateSource ? (
                        <p className="text-sm text-base-content/80">
                          Added: {setup.quoteTemplateSource}
                        </p>
                      ) : null}
                      <input
                        ref={quoteInputRef}
                        type="file"
                        className="sr-only"
                        accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void uploadQuote(file);
                        }}
                      />
                    </div>
                  ) : null}

                  {activeStep === "instructions" ? (
                    <div className="space-y-4">
                      <h2 className="font-display text-xl font-semibold">
                        Owner instructions
                      </h2>
                      <p className="text-sm text-base-content/75">
                        These core instructions are already filled in. Edit them
                        if your shop quotes differently.
                      </p>
                      <textarea
                        className="textarea textarea-bordered min-h-40 w-full text-sm"
                        value={instructions}
                        onChange={(event) => setInstructions(event.target.value)}
                      />
                      <p className="text-sm text-base-content/70">
                        Next saves these instructions. If the files and quote
                        template are already in, Quinsta then builds the price
                        book list.
                      </p>
                    </div>
                  ) : null}

                  <div className="mt-8 flex flex-col gap-4 border-t border-base-300/70 pt-6 sm:flex-row sm:items-center">
                    {activeStep === "files" ? (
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
                    ) : null}
                    {activeStep === "quote" ? (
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
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-primary w-full sm:w-auto"
                      disabled={saving || generating || uploadingFiles || uploadingQuote}
                      onClick={goNext}
                    >
                      {saving || generating ? (
                        <span className="loading loading-spinner loading-sm" />
                      ) : (
                        "Next"
                      )}
                    </button>
                  </div>
                  {status ? (
                    <p className="mt-3 text-sm text-base-content/75">{status}</p>
                  ) : generating ? (
                    <p className="mt-3 text-sm text-base-content/75">
                      Building your price book list…
                    </p>
                  ) : null}
                </div>
                <div className="mt-6">
                  <PriceBookClarifyChat
                    clarification={clarification}
                    onAnswered={(data) => {
                      if (data.clarification) {
                        setClarification(data.clarification);
                      }
                      if (Array.isArray(data.items)) {
                        setItems(data.items as PriceItem[]);
                      }
                      const nextSetup = data.setup as OwnerSetupState | undefined;
                      if (nextSetup) {
                        setSetup(nextSetup);
                        if (nextSetup.complete) setPhase("ready");
                      }
                    }}
                  />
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

            {status && phase !== "guide" ? (
              <div className="alert mt-6 text-sm">
                <span>{status}</span>
              </div>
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
