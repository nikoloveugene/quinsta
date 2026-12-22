import type { BusinessSettings } from "./types";

export function quoteRules(settings: BusinessSettings): string {
  return [
    settings.instructions,
    settings.quoteTemplate
      ? `Quote template:\n${settings.quoteTemplate}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
