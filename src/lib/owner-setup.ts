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
};

export function ownerPriceSources(
  sources: PriceBookSource[] | undefined,
): PriceBookSource[] {
  return (sources ?? []).filter((source) => source.kind !== "sample");
}

export function ownerFilesReady(store: StoreShape): boolean {
  return ownerPriceSources(store.priceBookSources).length > 0;
}

export function inferredOwnerSetupComplete(store: StoreShape): boolean {
  return (
    Boolean(store.settings.instructions.trim()) &&
    Boolean(store.settings.quoteTemplateSource.trim()) &&
    ownerFilesReady(store)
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
  };
}
