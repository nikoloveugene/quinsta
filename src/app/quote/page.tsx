import { PersonaSwitch } from "@/components/PersonaSwitch";
import { QuoteConversation } from "@/components/QuoteConversation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { pageViewerDenied } from "@/lib/require-viewer";
import { isAllowedSiteKey } from "@/lib/site-key";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function QuotePage({
  searchParams,
}: {
  searchParams: Promise<{ siteKey?: string; embed?: string }>;
}) {
  if (await pageViewerDenied()) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16">
        <div className="alert alert-error">
          <span>This page needs a signed-in viewer.</span>
        </div>
      </main>
    );
  }

  const params = await searchParams;
  const store = await readStore();
  const embed = params.embed === "1";
  const siteKey = params.siteKey?.trim() || store.settings.siteKey;
  const allowed = isAllowedSiteKey(siteKey, store.settings);

  return (
    <main className="min-h-screen">
      {!embed && (
        <div className="sticky top-0 z-30 border-b border-base-300 bg-base-100/95 backdrop-blur">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-3 px-4 py-3">
            <p className="truncate font-display text-lg font-semibold text-primary">
              {store.settings.businessName}
            </p>
            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              <PersonaSwitch current="customer" />
              <ThemeToggle />
            </div>
          </div>
        </div>
      )}

      {embed && (
        <div className="flex justify-end px-4 pt-3">
          <ThemeToggle />
        </div>
      )}

      <section className="mx-auto max-w-lg px-4 py-6 sm:py-8">
        {allowed ? (
          <QuoteConversation
            siteKey={siteKey}
            businessName={store.settings.businessName}
          />
        ) : (
          <div className="alert alert-error">
            <span>This estimate link is not valid.</span>
          </div>
        )}
      </section>
    </main>
  );
}
