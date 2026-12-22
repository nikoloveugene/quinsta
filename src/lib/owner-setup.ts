import { isUsablePriceItem } from "./price-book-parse";
import type { PriceBookSource, StoreShape } from "./types";

export type OwnerSetupStep = "instructions" | "quote" | "files" | "generate";

export type OwnerSetupState = {
  complete: boolean;
  welcomeSeen: boolean;
  instructionsReady: boolean;
  quoteReady: boolean;
  filesReady: boolean;
  currentStep: OwnerSetupStep | null;
  quoteTemplateSource: string;
  fileNames: string[];
  instructions: string;
  clarificationPending: boolean;
  analysisPending: boolean;
};

export function ownerPriceSources(
  sources: PriceBookSource[] | undefined,
): PriceBookSource[] {
  return (sources ?? []).filter((source) => source.kind !== "sample");
}

export function ownerFilesReady(store: StoreShape): boolean {
  return ownerPriceSources(store.priceBookSources).length > 0;
}

export function isModelReadFailureMessage(content: string): boolean {
  return (
    /timed out/i.test(content) || /AI could not read this source/i.test(content)
  );
}

export function ownerSourceNeedsModelRead(
  source: PriceBookSource,
  store: StoreShape,
): boolean {
  if (source.kind === "sample") return false;
  if (source.analysisPending) return true;
  if (source.items.some(isUsablePriceItem)) return false;
  if (!source.extractedText.trim()) return false;
  const messages = store.priceBookClarification ?? [];
  if (messages.some((message) => message.role === "owner")) return false;
  return messages
    .filter((message) => message.role === "assistant")
    .every((message) => isModelReadFailureMessage(message.content));
}

export function ownerAnalysisPending(store: StoreShape): boolean {
  return ownerPriceSources(store.priceBookSources).some((source) =>
    ownerSourceNeedsModelRead(source, store),
  );
}

export function ownerSourcesHavePricedItems(store: StoreShape): boolean {
  return ownerPriceSources(store.priceBookSources).some((source) =>
    source.items.some(isUsablePriceItem),
  );
}

export function inferredOwnerSetupComplete(store: StoreShape): boolean {
  return (
    Boolean(store.settings.instructions.trim()) &&
    Boolean(store.settings.quoteTemplateSource.trim()) &&
    ownerFilesReady(store) &&
    ownerSourcesHavePricedItems(store) &&
    !store.priceBookClarificationPending
  );
}

export function isOwnerSetupComplete(store: StoreShape): boolean {
  return Boolean(store.settings.ownerSetupComplete) || inferredOwnerSetupComplete(store);
}

export function ownerSetupState(store: StoreShape): OwnerSetupState {
  const complete = isOwnerSetupComplete(store);
  const instructionsReady =
    Boolean(store.settings.instructionsReady) || complete;
  const quoteReady = Boolean(store.settings.quoteTemplateSource.trim());
  const filesReady = ownerFilesReady(store);
  let currentStep: OwnerSetupStep | null = null;
  if (!complete) {
    if (!filesReady) currentStep = "files";
    else if (!quoteReady) currentStep = "quote";
    else if (!instructionsReady) currentStep = "instructions";
    else currentStep = "generate";
  }
  return {
    complete,
    welcomeSeen: Boolean(store.settings.setupWelcomeSeen) || complete,
    instructionsReady,
    quoteReady,
    filesReady,
    currentStep,
    quoteTemplateSource: store.settings.quoteTemplateSource || "",
    fileNames: ownerPriceSources(store.priceBookSources).map(
      (source) => source.name,
    ),
    instructions: store.settings.instructions || "",
    clarificationPending: Boolean(store.priceBookClarificationPending),
    analysisPending: ownerAnalysisPending(store),
  };
}
