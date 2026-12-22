import type { BusinessSettings } from "./types";

export function isAllowedSiteKey(
  siteKey: string | undefined,
  settings: BusinessSettings,
): boolean {
  if (!siteKey) return true;
  return (
    siteKey === settings.siteKey ||
    siteKey === "qs_demo_quinsta" ||
    siteKey === "qs_demo_landscaping"
  );
}
