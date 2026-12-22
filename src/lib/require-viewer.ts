import { headers } from "next/headers";
import { requireIdentity } from "../../cursor/identity";

export async function refuseUnverified(
  request: Request,
): Promise<Response | null> {
  const identity = await requireIdentity(request);
  return identity instanceof Response ? identity : null;
}

export async function pageViewerDenied(): Promise<boolean> {
  const identity = await requireIdentity(await headers());
  return identity instanceof Response;
}
