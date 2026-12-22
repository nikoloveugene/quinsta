import { AdminNav } from "@/components/AdminNav";
import { getAppOrigin } from "@/lib/app-url";
import { redirectIfOwnerSetupNeeded } from "@/lib/require-owner-setup";
import { pageViewerDenied } from "@/lib/require-viewer";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function EmbedPage() {
  if (await pageViewerDenied()) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16">
        <div className="alert alert-error">
          <span>This page needs a signed-in viewer.</span>
        </div>
      </main>
    );
  }

  await redirectIfOwnerSetupNeeded();
  const store = await readStore();
  const origin = await getAppOrigin();
  const hostedLink = `${origin}/quote`;
  const snippet = `<script src="${origin}/widget.js" data-site-key="${store.settings.siteKey}" defer></script>`;

  return (
    <div className="min-h-screen">
      <AdminNav current="/admin/embed" />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:py-8">
        <div>
          <h1 className="font-display text-2xl font-semibold sm:text-3xl">
            Share
          </h1>
          <p className="mt-1 text-sm text-base-content/70 sm:text-base">
            Customers use one hosted page. Open it from your website or from a
            bio link.
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="font-display text-xl font-semibold">Website snippet</h2>
          <p className="text-sm text-base-content/70">
            Paste this one line on your site. It adds a Get estimate button that
            opens the hosted page.
          </p>
          <pre className="overflow-x-auto rounded-xl bg-neutral p-3 text-xs text-neutral-content sm:p-4 sm:text-sm">
            <code>{snippet}</code>
          </pre>
        </section>

        <section className="space-y-3">
          <h2 className="font-display text-xl font-semibold">Bio link</h2>
          <p className="text-sm text-base-content/70">
            Put this link in an Instagram or Facebook bio. It opens the same
            hosted page.
          </p>
          <code className="block break-all rounded-lg bg-base-200 px-3 py-2 font-mono text-xs sm:text-sm">
            {hostedLink}
          </code>
          <a className="btn btn-outline btn-sm" href="/quote">
            Open hosted page
          </a>
        </section>

        <section className="space-y-3">
          <h2 className="font-display text-xl font-semibold">Site key</h2>
          <code className="block break-all rounded-lg bg-base-200 px-3 py-2 font-mono text-xs sm:text-sm">
            {store.settings.siteKey}
          </code>
        </section>
      </main>
    </div>
  );
}
