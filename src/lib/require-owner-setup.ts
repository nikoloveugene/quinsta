import { redirect } from "next/navigation";
import { isOwnerSetupComplete } from "@/lib/owner-setup";
import { readStore } from "@/lib/store";

export async function redirectIfOwnerSetupNeeded(): Promise<void> {
  const store = await readStore();
  if (!isOwnerSetupComplete(store)) {
    redirect("/admin");
  }
}
