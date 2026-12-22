import { PersonaSwitch } from "@/components/PersonaSwitch";
import { ThemeToggle } from "@/components/ThemeToggle";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function DemoPage() {
  const store = await readStore();

  return (
    <main className="min-h-screen">
      <div className="sticky top-0 z-30 border-b border-base-300 bg-base-100/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-semibold text-primary sm:text-xl">
              {store.settings.businessName}
            </p>
            <p className="text-xs text-base-content/60 sm:text-sm">
              Sample shop website
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <PersonaSwitch current="customer" />
            <ThemeToggle />
          </div>
        </div>
      </div>

      <section className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
        <h1 className="font-display text-3xl font-semibold leading-tight sm:text-4xl md:text-5xl">
          Request a job estimate
        </h1>
        <p className="mt-4 max-w-xl text-base-content/75">
          This sample shop site loads the one-line snippet. The Get estimate
          button opens the hosted page, which asks the missing questions and
          writes the estimate from the price list.
        </p>
        <ul className="mt-8 space-y-2 text-sm text-base-content/80">
          <li>Sample packages: weekly and biweekly mowing</li>
          <li>Sample packages: spring and fall cleanup</li>
          <li>Sample add-ons: mulch, edging, fertilizer, shrub trim</li>
        </ul>
        <p className="mt-8 text-sm text-base-content/70">
          Use the Get estimate button in the corner, or open the{" "}
          <a className="link link-primary" href="/quote">
            hosted page
          </a>{" "}
          directly.
        </p>
      </section>

      <script
        src="/widget.js"
        data-site-key={store.settings.siteKey}
        defer
      />
    </main>
  );
}
