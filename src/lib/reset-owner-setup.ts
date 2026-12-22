import { SAMPLE_PRICE_BOOK_SOURCE } from "./store";
import type { StoreShape } from "./types";

export function resetOwnerSetup(store: StoreShape): StoreShape {
  return {
    ...store,
    priceBookSource: SAMPLE_PRICE_BOOK_SOURCE,
    priceBookSources: [],
    priceBookClarification: [],
    priceBookClarificationPending: false,
    settings: {
      ...store.settings,
      quoteTemplate: "",
      quoteTemplateSource: "",
      ownerSetupComplete: false,
      instructionsReady: false,
      setupWelcomeSeen: false,
    },
  };
}
