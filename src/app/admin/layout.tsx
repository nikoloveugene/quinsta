import { pageViewerDenied } from "@/lib/require-viewer";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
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

  return children;
}
