import {
  analyzePriceBookText,
  NO_MODEL_WARNING,
  specificAmbiguityQuestions,
} from "./ingest";
import {
  isModelQuotaError,
  modelKeyAvailable,
  PRICE_BOOK_ANALYZE_BUDGET_MS,
} from "./model-provider";
import {
  isModelReadFailureMessage,
  ownerAnalysisPending,
  ownerPriceSources,
} from "./owner-setup";
import { isUsablePriceItem } from "./price-book-parse";
import { rebuildPriceBook } from "./price-book-rebuild";
import { readStore, updateStore } from "./store";
import type {
  PriceBookClarificationMessage,
  PriceBookSource,
  StoreShape,
} from "./types";

export const MAX_CLARIFICATION_MESSAGES = 40;

export type ClarifyResult = {
  store: StoreShape;
  warnings: string[];
  confident: boolean;
  questions: string[];
};

function clipMessages(
  messages: PriceBookClarificationMessage[],
): PriceBookClarificationMessage[] {
  return messages.slice(-MAX_CLARIFICATION_MESSAGES);
}

function assistantMessages(questions: string[], warnings: string[]): PriceBookClarificationMessage[] {
  const lines = questions.length > 0 ? questions : warnings;
  return lines
    .map((content) => content.trim())
    .filter((content) => content && !/timed out/i.test(content))
    .map((content) => ({ role: "assistant" as const, content }));
}

export function clarificationState(store: StoreShape): {
  pending: boolean;
  messages: PriceBookClarificationMessage[];
  modelAvailable: boolean;
} {
  return {
    pending: Boolean(store.priceBookClarificationPending),
    messages: store.priceBookClarification ?? [],
    modelAvailable: modelKeyAvailable(),
  };
}

export async function reanalyzeOwnerSources(
  store: StoreShape,
  clarification: PriceBookClarificationMessage[],
): Promise<{
  sources: PriceBookSource[];
  warnings: string[];
  confident: boolean;
  questions: string[];
}> {
  const warnings: string[] = [];
  const questions: string[] = [];
  const sources: PriceBookSource[] = [];
  let confident = true;
  const ownerSources = ownerPriceSources(store.priceBookSources);
  const deadline = Date.now() + PRICE_BOOK_ANALYZE_BUDGET_MS;

  if (ownerSources.length === 0) {
    return {
      sources: store.priceBookSources,
      warnings: ["Add a pricing source file first."],
      confident: false,
      questions: [],
    };
  }

  for (const source of store.priceBookSources) {
    if (source.kind === "sample") {
      sources.push(source);
      continue;
    }
    try {
      const analyzed = await analyzePriceBookText(
        source.extractedText,
        source.mimeType || "text",
        clarification,
        deadline,
      );
      warnings.push(...analyzed.warnings);
      if (!analyzed.confident) {
        confident = false;
        questions.push(...analyzed.questions);
        const timedOut = analyzed.warnings.some((warning) =>
          /timed out/i.test(warning),
        );
        sources.push({
          ...source,
          items: [],
          analysisPending: timedOut,
        });
      } else {
        sources.push({
          ...source,
          items: analyzed.items.filter(isUsablePriceItem),
          analysisPending: false,
        });
      }
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      confident = false;
      const message =
        err instanceof Error
          ? err.message
          : `Could not read ${source.name}.`;
      warnings.push(message);
      sources.push({ ...source, items: [], analysisPending: true });
    }
  }

  if (!confident && questions.length === 0 && warnings.length === 0 && modelKeyAvailable()) {
    const sourceText = ownerPriceSources(sources)
      .map((source) => source.extractedText)
      .join("\n");
    questions.push(...specificAmbiguityQuestions(sourceText));
  }

  return {
    sources,
    warnings: [...new Set(warnings)],
    confident,
    questions: [...new Set(questions)],
  };
}

function applyConfidentBook(
  store: StoreShape,
  sources: PriceBookSource[],
  completeSetup: boolean,
): StoreShape {
  const ownerSources = ownerPriceSources(sources);
  const rebuilt = rebuildPriceBook({
    ...store,
    priceBookSources: ownerSources,
  });
  return {
    ...store,
    priceBookSources: ownerSources,
    priceBook: rebuilt.items.filter(isUsablePriceItem),
    priceBookRaw: rebuilt.raw,
    priceBookSource: rebuilt.source,
    priceBookClarification: [],
    priceBookClarificationPending: false,
    settings: completeSetup
      ? {
          ...store.settings,
          ownerSetupComplete: true,
          instructionsReady: true,
          setupWelcomeSeen: true,
        }
      : store.settings,
  };
}

function applyPendingClarification(
  store: StoreShape,
  sources: PriceBookSource[],
  messages: PriceBookClarificationMessage[],
): StoreShape {
  return {
    ...store,
    priceBookSources: sources,
    priceBookClarification: clipMessages(messages),
    priceBookClarificationPending: true,
  };
}

function appendUniqueAssistantMessages(
  existing: PriceBookClarificationMessage[],
  questions: string[],
  warnings: string[],
): PriceBookClarificationMessage[] {
  const seen = new Set(existing.map((message) => message.content));
  const extra = assistantMessages(questions, warnings).filter(
    (message) => !seen.has(message.content),
  );
  return [...existing, ...extra];
}

export async function generatePriceBookFromSources(): Promise<ClarifyResult> {
  const current = await readStore();
  const clarification = current.priceBookClarification ?? [];
  if (ownerAnalysisPending(current)) {
    return {
      store: current,
      warnings: [],
      confident: false,
      questions: [],
    };
  }

  const ownerSources = ownerPriceSources(current.priceBookSources);
  const alreadyRead =
    ownerSources.length > 0 &&
    ownerSources.every((source) => source.items.some(isUsablePriceItem)) &&
    !current.priceBookClarificationPending;
  if (alreadyRead) {
    const store = await updateStore(() =>
      applyConfidentBook(current, current.priceBookSources, true),
    );
    return {
      store,
      warnings: [],
      confident: true,
      questions: [],
    };
  }

  await updateStore(() => ({
    ...current,
    priceBookSources: current.priceBookSources.map((source) =>
      source.kind === "sample" ? source : { ...source, analysisPending: true },
    ),
  }));

  const analyzed = await reanalyzeOwnerSources(current, clarification);

  const stillPending = analyzed.sources.some((source) => source.analysisPending);
  if (stillPending) {
    const kept = clarification.filter(
      (message) =>
        message.role === "owner" || !isModelReadFailureMessage(message.content),
    );
    const store = await updateStore(() => ({
      ...current,
      priceBookSources: analyzed.sources,
      priceBookClarification: kept,
      priceBookClarificationPending: kept.some(
        (message) => message.role === "assistant",
      ),
    }));
    return {
      store,
      warnings: analyzed.warnings.filter((warning) => !/timed out/i.test(warning)),
      confident: false,
      questions: [],
    };
  }

  if (!analyzed.confident) {
    const messages = appendUniqueAssistantMessages(
      clarification,
      analyzed.questions,
      analyzed.warnings,
    );
    const store = await updateStore(() =>
      applyPendingClarification(
        {
          ...current,
          settings: {
            ...current.settings,
            ownerSetupComplete: false,
          },
        },
        analyzed.sources,
        messages,
      ),
    );
    return {
      store,
      warnings: analyzed.warnings,
      confident: false,
      questions: analyzed.questions,
    };
  }

  const store = await updateStore(() =>
    applyConfidentBook(current, analyzed.sources, true),
  );
  return {
    store,
    warnings: analyzed.warnings,
    confident: true,
    questions: [],
  };
}

export async function answerPriceBookClarification(
  message: string,
): Promise<ClarifyResult> {
  const current = await readStore();
  const ownerMessage: PriceBookClarificationMessage = {
    role: "owner",
    content: message,
  };
  const clarification = clipMessages([
    ...(current.priceBookClarification ?? []),
    ownerMessage,
  ]);

  if (!modelKeyAvailable()) {
    const store = await updateStore(() =>
      applyPendingClarification(current, current.priceBookSources, [
        ...clarification,
        { role: "assistant", content: NO_MODEL_WARNING },
      ]),
    );
    return {
      store,
      warnings: [NO_MODEL_WARNING],
      confident: false,
      questions: [],
    };
  }

  const analyzed = await reanalyzeOwnerSources(current, clarification);
  if (analyzed.sources.some((source) => source.analysisPending)) {
    const store = await updateStore(() => ({
      ...current,
      priceBookSources: analyzed.sources,
      priceBookClarification: clarification.filter(
        (message) =>
          message.role === "owner" ||
          !isModelReadFailureMessage(message.content),
      ),
      priceBookClarificationPending: false,
    }));
    return {
      store,
      warnings: analyzed.warnings.filter((warning) => !/timed out/i.test(warning)),
      confident: false,
      questions: [],
    };
  }
  if (!analyzed.confident) {
    const store = await updateStore(() =>
      applyPendingClarification(current, analyzed.sources, [
        ...clarification,
        ...assistantMessages(analyzed.questions, analyzed.warnings),
      ]),
    );
    return {
      store,
      warnings: analyzed.warnings,
      confident: false,
      questions: analyzed.questions,
    };
  }

  const setupReady =
    Boolean(current.settings.instructions.trim()) &&
    Boolean(current.settings.quoteTemplateSource.trim()) &&
    ownerPriceSources(analyzed.sources).length > 0;
  const store = await updateStore(() =>
    applyConfidentBook(
      current,
      analyzed.sources,
      setupReady && !current.settings.ownerSetupComplete
        ? true
        : current.settings.ownerSetupComplete,
    ),
  );
  return {
    store,
    warnings: analyzed.warnings,
    confident: true,
    questions: [],
  };
}
