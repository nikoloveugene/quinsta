import { headers } from "next/headers";
import {
  requireIdentity,
  requireTeamRole,
  type IdentityRequest,
  type VerifiedIdentity,
} from "../../cursor/identity";
import { readStore, updateStore } from "./store";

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

function forbiddenOwner(): Response {
  return new Response(
    JSON.stringify({ error: "forbidden", reason: "owner_required" }),
    {
      status: 403,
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

function canClaimOwner(identity: VerifiedIdentity): boolean {
  if (identity.kind !== "person") return false;
  if (identity.appVisibility === "team") {
    return !(requireTeamRole(identity, ["admin"]) instanceof Response);
  }
  return identity.appVisibility === "private";
}

async function ownerViewer(
  request: IdentityRequest,
): Promise<VerifiedIdentity | Response> {
  const identity = await verifiedViewer(request);
  if (identity instanceof Response) return identity;
  if (identity.kind !== "person") return forbiddenOwner();

  const store = await readStore();
  if (store.ownerSub) {
    return store.ownerSub === identity.sub ? identity : forbiddenOwner();
  }
  if (!canClaimOwner(identity)) return forbiddenOwner();

  const claimed = await updateStore((current) =>
    current.ownerSub ? current : { ...current, ownerSub: identity.sub },
  );
  return claimed.ownerSub === identity.sub ? identity : forbiddenOwner();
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

export async function refuseNonOwner(
  request: Request,
): Promise<Response | null> {
  const identity = await ownerViewer(request);
  return identity instanceof Response ? identity : null;
}

export async function requireOwner(
  request: Request,
): Promise<VerifiedIdentity | Response> {
  return ownerViewer(request);
}

export async function pageViewerDenied(): Promise<boolean> {
  const identity = await verifiedViewer(await headers());
  return identity instanceof Response;
}

export async function pageOwnerDenied(): Promise<boolean> {
  const identity = await ownerViewer(await headers());
  return identity instanceof Response;
}
