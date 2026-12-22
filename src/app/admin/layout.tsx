import { pageOwnerDenied } from "@/lib/require-viewer";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (await pageOwnerDenied()) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16">
        <div className="alert alert-error">
          <span>This page is for the shop owner.</span>
        </div>
      </main>
    );
  }

  return children;
}
