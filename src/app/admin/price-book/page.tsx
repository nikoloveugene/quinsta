"use client";

import { useEffect, useRef, useState } from "react";
import { AdminNav } from "@/components/AdminNav";
import type { BusinessSettings, PriceBookSource, PriceItem } from "@/lib/types";
import { money } from "@/lib/format";

function quoteTemplateStatus(raw: string | undefined): {
  analyzed: boolean;
  limit: string;
} {
  if (!raw?.trim()) return { analyzed: false, limit: "" };
  try {
    const parsed = JSON.parse(raw) as {
      analyzed?: boolean;
      blocks?: unknown;
      limit?: string;
    };
    const analyzed = Boolean(parsed.analyzed && Array.isArray(parsed.blocks) && parsed.blocks.length);
    return {
      analyzed,
      limit: analyzed
        ? ""
        : parsed.limit ||
          "This quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format.",
    };
  } catch {
    return {
      analyzed: false,
      limit:
        "This quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format.",
    };
  }
}

function MoreIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="h-5 w-5"
      aria-hidden="true"
    >
      <circle cx="12" cy="5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="19" r="1.75" />
    </svg>
  );
}

export default function PriceBookPage() {
  const [instructions, setInstructions] = useState("");
  const [items, setItems] = useState<PriceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [savingItems, setSavingItems] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [lastSource, setLastSource] = useState<string | null>(null);
  const [sources, setSources] = useState<PriceBookSource[]>([]);
  const [driveUrl, setDriveUrl] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [quoteTemplateSource, setQuoteTemplateSource] = useState("");
  const [quoteTemplateAnalyzed, setQuoteTemplateAnalyzed] = useState(false);
  const [quoteTemplateLimit, setQuoteTemplateLimit] = useState("");
  const [modelAvailable, setModelAvailable] = useState(false);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);
  const [templateDriveUrl, setTemplateDriveUrl] = useState("");
  const [templateDragOver, setTemplateDragOver] = useState(false);
  const [listReveal, setListReveal] = useState(0);
  const [generatingExample, setGeneratingExample] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<PriceItem | null>(null);
  const [openMenuIndex, setOpenMenuIndex] = useState<number | null>(null);
  const [editingInstructions, setEditingInstructions] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState("");
  const [savingInstructions, setSavingInstructions] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const templateInputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef(items);
  const savedItemsRef = useRef("");

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-item-menu]")) {
        setOpenMenuIndex(null);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  async function load() {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("/api/price-book", {
        signal: controller.signal,
        cache: "no-store",
      });
      const data = (await response.json()) as {
        items: PriceItem[];
        source?: string;
        sources?: PriceBookSource[];
        settings: BusinessSettings;
        modelAvailable?: boolean;
      };
      if (!response.ok) throw new Error("Could not load price book.");
      setItems(data.items);
      savedItemsRef.current = JSON.stringify(data.items);
      setLastSource(data.source || null);
      setSources(data.sources ?? []);
      setInstructions(data.settings.instructions);
      setInstructionsDraft(data.settings.instructions);
      setQuoteTemplateSource(data.settings.quoteTemplateSource || "");
      setModelAvailable(Boolean(data.modelAvailable));
      const templateStatus = quoteTemplateStatus(data.settings.quoteTemplate);
      setQuoteTemplateAnalyzed(templateStatus.analyzed);
      setQuoteTemplateLimit(templateStatus.limit);
      setEditingInstructions(false);
      setEditingIndex(null);
      setDraft(null);
    } catch (err) {
      setError(
        err instanceof Error && err.name === "AbortError"
          ? "Loading timed out. Refresh the page."
          : "Could not load price book. Refresh the page.",
      );
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void fetch("/api/price-book/sync", { method: "POST" })
        .then((response) => readJson(response))
        .then((data) => {
          if (data.changed && data.items) {
            applyPriceBookResponse({
              items: data.items,
              source: data.source,
              sources: data.sources,
              warnings: data.warnings,
              message: data.message,
            });
          }
        })
        .catch(() => undefined);
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  function startEditInstructions() {
    setInstructionsDraft(instructions);
    setEditingInstructions(true);
  }

  function cancelEditInstructions() {
    setInstructionsDraft(instructions);
    setEditingInstructions(false);
  }

  async function submitInstructions() {
    setSavingInstructions(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instructions: instructionsDraft }),
      });
      if (!response.ok) throw new Error("Could not update instructions.");
      setInstructions(instructionsDraft);
      setEditingInstructions(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update.");
    } finally {
      setSavingInstructions(false);
    }
  }

  async function persistItems(next: PriceItem[]) {
    const snapshot = JSON.stringify(next);
    if (snapshot === savedItemsRef.current) return true;
    setSavingItems(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error("Could not update price book.");
      savedItemsRef.current = JSON.stringify(data.items);
      setItems(data.items);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update.");
      return false;
    } finally {
      setSavingItems(false);
    }
  }

  function startEdit(index: number) {
    setOpenMenuIndex(null);
    setEditingIndex(index);
    setDraft({ ...items[index] });
  }

  function cancelEdit() {
    setEditingIndex(null);
    setDraft(null);
  }

  async function deleteItem(index: number) {
    setOpenMenuIndex(null);
    if (editingIndex === index) {
      setEditingIndex(null);
      setDraft(null);
    }
    const next = items.filter((_, i) => i !== index);
    await persistItems(next);
  }

  function startAddItem() {
    setOpenMenuIndex(null);
    setEditingIndex(-1);
    setDraft({
      sku: `ITEM-${items.length + 1}`,
      name: "",
      category: "General",
      unit: "job",
      price: 0,
      keywords: [],
    });
  }

  async function saveEdit() {
    if (editingIndex === null || !draft) return;
    const cleaned: PriceItem = {
      ...draft,
      name: draft.name.trim() || "Untitled item",
      sku: draft.sku.trim() || `ITEM-${Date.now()}`,
      category: draft.category.trim() || "General",
      unit: draft.unit.trim() || "job",
      keywords:
        draft.keywords.length > 0
          ? draft.keywords
          : draft.name
              .toLowerCase()
              .split(/\s+/)
              .filter(Boolean),
    };
    const next =
      editingIndex === -1
        ? [cleaned, ...items]
        : items.map((item, i) => (i === editingIndex ? cleaned : item));
    const ok = await persistItems(next);
    if (ok) {
      setEditingIndex(null);
      setDraft(null);
    }
  }

  function applyPriceBookResponse(data: {
    items: PriceItem[];
    source?: string;
    sources?: PriceBookSource[];
    warnings?: string[];
    message?: string;
  }) {
    setItems(data.items);
    savedItemsRef.current = JSON.stringify(data.items);
    setLastSource(data.source || null);
    setSources(data.sources ?? []);
    setWarnings(data.warnings ?? []);
    setEditingIndex(null);
    setDraft(null);
    setListReveal((current) => current + 1);
  }

  async function readJson(response: Response) {
    const text = await response.text();
    try {
      return JSON.parse(text) as {
        items?: PriceItem[];
        source?: string;
        sources?: PriceBookSource[];
        warnings?: string[];
        message?: string;
        error?: string;
        changed?: boolean;
      };
    } catch {
      throw new Error("Upload failed. Try another file.");
    }
  }

  async function uploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    setWarnings([]);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 40000);
    try {
      const body = new FormData();
      for (const file of files) body.append("file", file);
      const response = await fetch("/api/price-book/upload", {
        method: "POST",
        body,
        signal: controller.signal,
      });
      const data = await readJson(response);
      if (!response.ok || !data.items) {
        throw new Error(data.error || "Upload failed.");
      }
      applyPriceBookResponse({
        items: data.items,
        source: data.source,
        sources: data.sources,
        warnings: data.warnings,
        message: data.message,
      });
    } catch (err) {
      setError(
        err instanceof Error && err.name === "AbortError"
          ? "Upload timed out. Try a smaller file, or Excel/CSV instead of a photo."
          : err instanceof Error
            ? err.message
            : "Upload failed.",
      );
    } finally {
      clearTimeout(timeout);
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function addDriveLink() {
    const url = driveUrl.trim();
    if (!url) return;
    setUploading(true);
    setError(null);
    setWarnings([]);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 40000);
    try {
      const response = await fetch("/api/price-book/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });
      const data = await readJson(response);
      if (!response.ok || !data.items) {
        throw new Error(data.error || "Could not read that Google link.");
      }
      applyPriceBookResponse({
        items: data.items,
        source: data.source,
        sources: data.sources,
        warnings: data.warnings,
        message: data.message,
      });
      setDriveUrl("");
    } catch (err) {
      setError(
        err instanceof Error && err.name === "AbortError"
          ? "That Google link timed out."
          : err instanceof Error
            ? err.message
            : "Could not read that Google link.",
      );
    } finally {
      clearTimeout(timeout);
      setUploading(false);
    }
  }

  async function uploadQuoteTemplate(file: File) {
    setUploadingTemplate(true);
    setError(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/price-book/quote-template", {
        method: "POST",
        body,
        signal: controller.signal,
      });
      const data = (await response.json()) as {
        error?: string;
        source?: string;
        analyzed?: boolean;
        limit?: string | null;
        warnings?: string[];
        settings?: BusinessSettings;
      };
      if (!response.ok) {
        if (data.source || data.settings?.quoteTemplateSource) {
          setQuoteTemplateSource(
            data.source || data.settings?.quoteTemplateSource || file.name,
          );
          const templateStatus = quoteTemplateStatus(data.settings?.quoteTemplate);
          setQuoteTemplateAnalyzed(Boolean(data.analyzed) || templateStatus.analyzed);
          setQuoteTemplateLimit(
            data.limit || templateStatus.limit || data.error || "",
          );
        }
        throw new Error(data.error || "Could not read that quote file.");
      }
      setQuoteTemplateSource(
        data.source || data.settings?.quoteTemplateSource || file.name,
      );
      const templateStatus = quoteTemplateStatus(data.settings?.quoteTemplate);
      setQuoteTemplateAnalyzed(Boolean(data.analyzed) || templateStatus.analyzed);
      setQuoteTemplateLimit(
        data.analyzed
          ? ""
          : data.limit || templateStatus.limit || (data.warnings ?? []).join(" "),
      );
    } catch (err) {
      setError(
        err instanceof Error && err.name === "AbortError"
          ? "Quote file timed out. Try a smaller PDF or Word file."
          : err instanceof Error
            ? err.message
            : "Could not read that quote file.",
      );
    } finally {
      clearTimeout(timeout);
      setUploadingTemplate(false);
      if (templateInputRef.current) templateInputRef.current.value = "";
    }
  }

  async function addQuoteTemplateLink() {
    const url = templateDriveUrl.trim();
    if (!url) return;
    setUploadingTemplate(true);
    setError(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch("/api/price-book/quote-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });
      const data = (await response.json()) as {
        error?: string;
        source?: string;
        analyzed?: boolean;
        limit?: string | null;
        warnings?: string[];
        settings?: BusinessSettings;
      };
      if (!response.ok) {
        if (data.source || data.settings?.quoteTemplateSource) {
          setQuoteTemplateSource(
            data.source || data.settings?.quoteTemplateSource || url,
          );
          const templateStatus = quoteTemplateStatus(data.settings?.quoteTemplate);
          setQuoteTemplateAnalyzed(Boolean(data.analyzed) || templateStatus.analyzed);
          setQuoteTemplateLimit(
            data.limit || templateStatus.limit || data.error || "",
          );
        }
        throw new Error(data.error || "Could not read that quote link.");
      }
      setQuoteTemplateSource(
        data.source || data.settings?.quoteTemplateSource || url,
      );
      const templateStatus = quoteTemplateStatus(data.settings?.quoteTemplate);
      setQuoteTemplateAnalyzed(Boolean(data.analyzed) || templateStatus.analyzed);
      setQuoteTemplateLimit(
        data.analyzed
          ? ""
          : data.limit || templateStatus.limit || (data.warnings ?? []).join(" "),
      );
      setTemplateDriveUrl("");
    } catch (err) {
      setError(
        err instanceof Error && err.name === "AbortError"
          ? "That quote link timed out."
          : err instanceof Error
            ? err.message
            : "Could not read that quote link.",
      );
    } finally {
      clearTimeout(timeout);
      setUploadingTemplate(false);
    }
  }

  const sourcesReady =
    Boolean(instructions.trim()) &&
    Boolean(quoteTemplateSource.trim()) &&
    sources.some((source) => source.kind !== "sample");

  async function generateExampleQuote() {
    setGeneratingExample(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book/example-quote", {
        method: "POST",
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error || "Could not generate the example quote.");
      }
      const blob = await response.blob();
      const header = response.headers.get("Content-Disposition") || "";
      const named = header.match(/filename="([^"]+)"/);
      const fileName = named?.[1] || "example-quote.pdf";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not generate the example quote.",
      );
    } finally {
      setGeneratingExample(false);
    }
  }

  return (
    <div className="min-h-screen">
      <AdminNav current="/admin/price-book" />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
        <div>
          <h1 className="font-display text-2xl font-semibold sm:text-3xl">
            Price book
          </h1>
          <p className="mt-1 text-sm text-base-content/70 sm:text-base">
            {sourcesReady
              ? "Quote rules are the prices, instructions, and format that create each quote. Update the source materials only when those inputs change."
              : "Start with owner instructions, a quote example template, and pricing source files. Those become the rules that create quotes."}
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            <section
              className={`space-y-8 ${sourcesReady ? "order-2" : "order-1"}`}
            >
              <div
                className={
                  sourcesReady
                    ? "collapse collapse-arrow border border-base-300 bg-base-100"
                    : "space-y-8"
                }
              >
                {sourcesReady ? <input type="checkbox" /> : null}
                {sourcesReady ? (
                  <div className="collapse-title font-display text-lg font-semibold">
                    Update source materials
                  </div>
                ) : null}
                <div
                  className={
                    sourcesReady ? "collapse-content space-y-8" : "space-y-8"
                  }
                >
                  {sourcesReady ? (
                    <p className="text-sm text-base-content/70">
                      Owner instructions, the quote example template, and
                      pricing source files stay here for occasional updates.
                    </p>
                  ) : null}
              <div className="space-y-3 border-b border-primary/25 pb-8">
                <h2 className="font-display text-xl font-semibold">
                  Owner instructions
                </h2>
                <div className="space-y-2 text-sm text-base-content/75">
                  <p>
                    A price list alone is not enough when the real price depends
                    on a site visit, hidden damage, a custom layout, or labor
                    that changes job to job.
                  </p>
                  <p>
                    Write how you expect Quinsta to build quotes: what to
                    include, what to leave out, when to refuse a firm number,
                    trip fees, minimums, and the tone you want.
                  </p>
                </div>
                {editingInstructions ? (
                  <textarea
                    className="textarea textarea-bordered min-h-36 w-full text-sm"
                    value={instructionsDraft}
                    onChange={(e) => setInstructionsDraft(e.target.value)}
                    placeholder="Example: Do not invent prices. If a quantity or size is missing, ask for it. Never discount labor. Add a trip fee outside the service area. Refuse a firm number for custom work that needs a site visit."
                    autoFocus
                  />
                ) : (
                  <div className="min-h-36 rounded-lg border border-base-300 px-3 py-3">
                    <p className="whitespace-pre-wrap text-sm text-base-content/90">
                      {instructions.trim()
                        ? instructions
                        : "No instructions yet. Click Edit to add how Quinsta should build quotes."}
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {editingInstructions ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={savingInstructions}
                        onClick={() => void submitInstructions()}
                      >
                        {savingInstructions ? (
                          <span className="loading loading-spinner loading-sm" />
                        ) : (
                          "Submit"
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={savingInstructions}
                        onClick={cancelEditInstructions}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={startEditInstructions}
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>

              <div
                className="space-y-3 border-b border-primary/25 pb-8"
                onDragOver={(e) => {
                  e.preventDefault();
                  setTemplateDragOver(true);
                }}
                onDragLeave={() => setTemplateDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setTemplateDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void uploadQuoteTemplate(file);
                }}
              >
                <h2 className="font-display text-xl font-semibold">
                  Quote example template
                </h2>
                <div className="space-y-2 text-sm text-base-content/75">
                  <p>
                    Upload the quote you send today. Google Doc, Word, PDF, and
                    the other pricing source file types all work.
                  </p>
                  <p>
                    When a model key is set, Quinsta sends the extracted quote
                    text to the model. Later quotes then follow that file&apos;s
                    formatting.
                  </p>
                  {!modelAvailable ? (
                    <p>
                      No model key is set. A quote file can still be uploaded,
                      but AI will not analyze its formatting.
                    </p>
                  ) : null}
                </div>
                <input
                  ref={templateInputRef}
                  type="file"
                  className="hidden"
                  accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadQuoteTemplate(file);
                  }}
                />
                {quoteTemplateSource ? (
                  <div
                    className={`min-h-36 rounded-lg border px-3 py-3 ${
                      templateDragOver ? "border-primary" : "border-base-300"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm text-base-content/90">
                          {quoteTemplateSource}
                        </p>
                        <p className="mt-2 text-sm text-base-content/70">
                          {quoteTemplateAnalyzed
                            ? "Later quotes follow the formatting in this file."
                            : quoteTemplateLimit ||
                              "This quote file was saved, but AI did not analyze its formatting. Later quotes still use the default format."}
                        </p>
                      </div>
                      <span
                        className={`badge ${
                          quoteTemplateAnalyzed
                            ? "badge-primary"
                            : "badge-warning"
                        }`}
                      >
                        {quoteTemplateAnalyzed ? "Applied" : "Uploaded"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`min-h-36 rounded-lg border px-3 py-3 ${
                      templateDragOver ? "border-primary" : "border-base-300"
                    }`}
                  >
                    <p className="text-sm text-base-content/90">
                      No quote file yet. Upload the quote you use today.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={uploadingTemplate}
                    onClick={() => templateInputRef.current?.click()}
                  >
                    {uploadingTemplate ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : quoteTemplateSource ? (
                      "Replace file"
                    ) : (
                      "Choose file"
                    )}
                  </button>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    className="input input-bordered w-full"
                    value={templateDriveUrl}
                    onChange={(e) => setTemplateDriveUrl(e.target.value)}
                    placeholder="Paste a Google Doc, PDF, or Drive link"
                    disabled={uploadingTemplate}
                  />
                  <button
                    type="button"
                    className="btn btn-primary sm:w-auto"
                    disabled={uploadingTemplate || !templateDriveUrl.trim()}
                    onClick={() => void addQuoteTemplateLink()}
                  >
                    Add link
                  </button>
                </div>
                {uploadingTemplate ? (
                  <div className="flex items-center gap-2 text-sm text-base-content/75">
                    <span className="loading loading-spinner loading-sm text-primary" />
                    {modelAvailable
                      ? "Analyzing the quote file…"
                      : "Reading the quote file…"}
                  </div>
                ) : null}
              </div>

              <div
                className="space-y-3"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer.files?.length) {
                    void uploadFiles(e.dataTransfer.files);
                  }
                }}
              >
                <h2 className="font-display text-xl font-semibold">
                  Pricing source files
                </h2>
                <div className="space-y-2 text-sm text-base-content/75">
                  <p>
                    Add Excel, PDF, JPG, a Google Doc, a Google Sheet, or a
                    Google Drive link. A price list is enough to start.
                  </p>
                  <p>
                    Quinsta rereads the pricing source files, rethinks the
                    prices, and updates Quote rules. There is no separate save
                    step.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  multiple
                  accept=".csv,.xlsx,.xls,.ods,.pdf,.txt,.docx,.doc,image/*,.jpg,.jpeg,.png,.webp,.heic"
                  onChange={(e) => {
                    if (e.target.files?.length) void uploadFiles(e.target.files);
                  }}
                />
                {lastSource ? (
                  <div
                    className={`min-h-36 rounded-lg border px-3 py-3 ${
                      dragOver ? "border-primary" : "border-base-300"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm text-base-content/90">
                          {sources.length > 0
                            ? sources.map((source) => source.name).join(", ")
                            : lastSource}
                        </p>
                        <p className="mt-2 text-sm text-base-content/70">
                          Quinsta mapped {items.length} line
                          {items.length === 1 ? "" : "s"} from these files.
                          This is the active price book.
                        </p>
                      </div>
                      <span className="badge badge-primary">Applied</span>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`min-h-36 rounded-lg border px-3 py-3 ${
                      dragOver ? "border-primary" : "border-base-300"
                    }`}
                  >
                    <p className="text-sm text-base-content/90">
                      No pricing source files yet. Add a price list or other
                      shop files.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : lastSource ? (
                      "Add files"
                    ) : (
                      "Choose files"
                    )}
                  </button>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    className="input input-bordered w-full"
                    value={driveUrl}
                    onChange={(e) => setDriveUrl(e.target.value)}
                    placeholder="Paste a Google Doc, Sheet, or Drive link"
                    disabled={uploading}
                  />
                  <button
                    type="button"
                    className="btn btn-primary sm:w-auto"
                    disabled={uploading || !driveUrl.trim()}
                    onClick={() => void addDriveLink()}
                  >
                    Add link
                  </button>
                </div>
              </div>

                </div>
              </div>
            </section>

            {warnings.length > 0 && (
              <div
                className={`alert alert-warning text-sm ${
                  sourcesReady ? "order-3" : "order-1"
                }`}
              >
                <span>{warnings.join(" ")}</span>
              </div>
            )}
            {error && (
              <div
                className={`alert alert-error text-sm ${
                  sourcesReady ? "order-3" : "order-1"
                }`}
              >
                <span>{error}</span>
              </div>
            )}

            <section className={sourcesReady ? "order-1" : "order-2"}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-xl font-semibold">
                    Quote rules ({items.length})
                  </h2>
                  <p className="mt-1 text-sm text-base-content/70">
                    {sourcesReady
                      ? "These are the rules that create the quotes. Edit a row if a price is wrong."
                      : "Quote rules become the main view after owner instructions, a quote example template, and pricing source files are in place."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {savingItems && (
                    <span className="text-xs text-base-content/55">Saving…</span>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={uploading || generatingExample || items.length === 0}
                    onClick={() => void generateExampleQuote()}
                  >
                    {generatingExample ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : (
                      "Generate example quote"
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={savingItems || editingIndex !== null}
                    onClick={startAddItem}
                  >
                    Add item
                  </button>
                </div>
              </div>
              <div className="relative mt-4 min-h-40">
                <div
                  key={listReveal}
                  className={`space-y-3 ${
                    uploading ? "pointer-events-none blur-sm" : ""
                  } ${listReveal > 0 && !uploading ? "price-book-reveal" : ""}`}
                >
                {editingIndex === -1 && draft ? (
                  <div className="rounded-xl border border-primary/40 p-4">
                    <div className="grid gap-3">
                      <label className="form-control w-full">
                        <span className="label-text mb-1">Name</span>
                        <input
                          className="input input-bordered input-sm"
                          value={draft.name}
                          autoFocus
                          onChange={(e) =>
                            setDraft({ ...draft, name: e.target.value })
                          }
                        />
                      </label>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="form-control w-full">
                          <span className="label-text mb-1">SKU</span>
                          <input
                            className="input input-bordered input-sm font-mono"
                            value={draft.sku}
                            onChange={(e) =>
                              setDraft({ ...draft, sku: e.target.value })
                            }
                          />
                        </label>
                        <label className="form-control w-full">
                          <span className="label-text mb-1">Category</span>
                          <input
                            className="input input-bordered input-sm"
                            value={draft.category}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                category: e.target.value,
                              })
                            }
                          />
                        </label>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="form-control w-full">
                          <span className="label-text mb-1">Price</span>
                          <input
                            className="input input-bordered input-sm"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            value={
                              Number.isFinite(draft.price) ? draft.price : 0
                            }
                            onChange={(e) => {
                              const price = Number.parseFloat(e.target.value);
                              setDraft({
                                ...draft,
                                price: Number.isFinite(price) ? price : 0,
                              });
                            }}
                          />
                        </label>
                        <label className="form-control w-full">
                          <span className="label-text mb-1">Unit</span>
                          <input
                            className="input input-bordered input-sm"
                            value={draft.unit}
                            onChange={(e) =>
                              setDraft({ ...draft, unit: e.target.value })
                            }
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={savingItems}
                          onClick={() => void saveEdit()}
                        >
                          {savingItems ? (
                            <span className="loading loading-spinner loading-xs" />
                          ) : (
                            "Save"
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={savingItems}
                          onClick={cancelEdit}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
                {items.map((item, index) => {
                  const isEditing = editingIndex === index && draft;

                  if (isEditing) {
                    return (
                      <div
                        key={`${index}-${item.sku}-edit`}
                        className="rounded-xl border border-primary/40 p-4"
                      >
                        <div className="grid gap-3">
                          <label className="form-control w-full">
                            <span className="label-text mb-1">Name</span>
                            <input
                              className="input input-bordered input-sm"
                              value={draft.name}
                              onChange={(e) =>
                                setDraft({ ...draft, name: e.target.value })
                              }
                            />
                          </label>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="form-control w-full">
                              <span className="label-text mb-1">SKU</span>
                              <input
                                className="input input-bordered input-sm font-mono"
                                value={draft.sku}
                                onChange={(e) =>
                                  setDraft({ ...draft, sku: e.target.value })
                                }
                              />
                            </label>
                            <label className="form-control w-full">
                              <span className="label-text mb-1">Category</span>
                              <input
                                className="input input-bordered input-sm"
                                value={draft.category}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    category: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="form-control w-full">
                              <span className="label-text mb-1">Price</span>
                              <input
                                className="input input-bordered input-sm"
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="0.01"
                                value={
                                  Number.isFinite(draft.price) ? draft.price : 0
                                }
                                onChange={(e) => {
                                  const price = Number.parseFloat(
                                    e.target.value,
                                  );
                                  setDraft({
                                    ...draft,
                                    price: Number.isFinite(price) ? price : 0,
                                  });
                                }}
                              />
                            </label>
                            <label className="form-control w-full">
                              <span className="label-text mb-1">Unit</span>
                              <input
                                className="input input-bordered input-sm"
                                value={draft.unit}
                                onChange={(e) =>
                                  setDraft({ ...draft, unit: e.target.value })
                                }
                              />
                            </label>
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={savingItems}
                              onClick={() => void saveEdit()}
                            >
                              {savingItems ? (
                                <span className="loading loading-spinner loading-xs" />
                              ) : (
                                "Save"
                              )}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={savingItems}
                              onClick={cancelEdit}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`${index}-${item.sku}`}
                      className="rounded-xl border border-base-300 p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{item.name}</p>
                          <p className="font-mono text-xs text-base-content/55">
                            {item.sku} · {item.category}
                          </p>
                          <p className="mt-1 text-xs text-base-content/55">
                            per {item.unit}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-start gap-1">
                          <p className="pt-0.5 font-semibold">
                            {money(item.price)}
                          </p>
                          <div className="relative" data-item-menu>
                            <button
                              type="button"
                              className="btn btn-ghost btn-square btn-xs"
                              aria-label={`More options for ${item.name}`}
                              aria-expanded={openMenuIndex === index}
                              onClick={() =>
                                setOpenMenuIndex((current) =>
                                  current === index ? null : index,
                                )
                              }
                            >
                              <MoreIcon />
                            </button>
                            {openMenuIndex === index && (
                              <ul className="menu absolute right-0 z-20 mt-1 w-36 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg">
                                <li>
                                  <button
                                    type="button"
                                    onClick={() => startEdit(index)}
                                  >
                                    Edit
                                  </button>
                                </li>
                                <li>
                                  <button
                                    type="button"
                                    className="text-error"
                                    onClick={() => void deleteItem(index)}
                                  >
                                    Delete
                                  </button>
                                </li>
                              </ul>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
                </div>
                {uploading ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                    <span className="loading loading-spinner loading-lg text-primary" />
                    <p className="text-sm font-medium text-base-content">
                      Updating price book
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
