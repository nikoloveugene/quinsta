import { NextResponse } from "next/server";

/** Block cross-site writes. Missing Sec-Fetch-Site is allowed. */
export function refuseCrossSiteWrite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  return null;
}
