import { NextResponse } from "next/server";
import {
  SAME_ORIGIN_WRITE_HEADER,
  SAME_ORIGIN_WRITE_VALUE,
} from "./same-origin-write";

function forbidden(): NextResponse {
  return NextResponse.json({ error: "Forbidden." }, { status: 403 });
}

function firstHeaderValue(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

function confirmedAppWrite(request: Request): boolean {
  return (
    request.headers.get(SAME_ORIGIN_WRITE_HEADER) === SAME_ORIGIN_WRITE_VALUE
  );
}

function originMatchesForwardedHost(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return false;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const forwardedHost = firstHeaderValue(
    request.headers.get("x-forwarded-host"),
  );
  if (!forwardedHost) return false;

  const forwardedProto =
    firstHeaderValue(request.headers.get("x-forwarded-proto")) ||
    originUrl.protocol.replace(":", "");
  return (
    originUrl.host === forwardedHost &&
    originUrl.protocol === `${forwardedProto}:`
  );
}

function confirmedSameOriginBrowserWrite(request: Request): boolean {
  return confirmedAppWrite(request) || originMatchesForwardedHost(request);
}

/** Block cross-site writes. Missing Sec-Fetch-Site is refused unless the write is confirmed another way. */
export function refuseCrossSiteWrite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
  if (site === "same-origin" || site === "none") return null;
  if (site) return forbidden();
  if (confirmedSameOriginBrowserWrite(request)) return null;
  return forbidden();
}
