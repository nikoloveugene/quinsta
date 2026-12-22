import { NextResponse } from "next/server";
import {
  SAME_ORIGIN_WRITE_HEADER,
  SAME_ORIGIN_WRITE_VALUE,
} from "./same-origin-write";

function forbidden(): NextResponse {
  return NextResponse.json({ error: "Forbidden." }, { status: 403 });
}

function confirmedAppWrite(request: Request): boolean {
  return (
    request.headers.get(SAME_ORIGIN_WRITE_HEADER) === SAME_ORIGIN_WRITE_VALUE
  );
}

/** Block cross-site writes. Missing Sec-Fetch-Site is refused unless the app write header is present. */
export function refuseCrossSiteWrite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
  if (site === "same-origin" || site === "none") return null;
  if (site) return forbidden();
  if (confirmedAppWrite(request)) return null;
  return forbidden();
}
