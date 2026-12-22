import { headers } from "next/headers";
import {
  requireIdentity,
  type IdentityRequest,
  type VerifiedIdentity,
} from "../../cursor/identity";

function envSet(name: "CURSOR_APP_ID" | "VERCEL"): boolean {
  return Boolean(process.env[name]?.trim());
}

function localDevSimulationAllowed(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  if (envSet("CURSOR_APP_ID") || envSet("VERCEL")) return false;
  return true;
}

function unauthorized(): Response {
  return new Response(
    JSON.stringify({ error: "unauthorized", reason: "missing_header" }),
    {
      status: 401,
      headers: { "content-type": "application/json" },
    },
  );
}

async function verifiedViewer(
  request: IdentityRequest,
): Promise<VerifiedIdentity | Response> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  if (identity.simulated && !localDevSimulationAllowed()) {
    return unauthorized();
  }
  return identity;
}

export async function refuseUnverified(
  request: Request,
): Promise<Response | null> {
  const identity = await verifiedViewer(request);
  return identity instanceof Response ? identity : null;
}

export async function requireViewer(
  request: Request,
): Promise<VerifiedIdentity | Response> {
  return verifiedViewer(request);
}

export async function pageViewerDenied(): Promise<boolean> {
  const identity = await verifiedViewer(await headers());
  return identity instanceof Response;
}
