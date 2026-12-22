import { redirectIfOwnerSetupNeeded } from "@/lib/require-owner-setup";

export const dynamic = "force-dynamic";

export default async function PriceBookLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await redirectIfOwnerSetupNeeded();
  return children;
}
