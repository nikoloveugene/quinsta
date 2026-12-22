import { analyzedQuoteFormat } from "./quote-format";
import type { BusinessSettings } from "./types";

export function quoteRules(settings: BusinessSettings): string {
  const profile = analyzedQuoteFormat(settings);
  return [
    settings.instructions,
    profile
      ? `Write the quote in the same formatting as this sample quote from ${profile.sourceName}:\n${profile.sampleText}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
