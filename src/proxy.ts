import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

function isQuoteEmbed(request: NextRequest): boolean {
  const path = request.nextUrl.pathname.replace(/\/$/, "") || "/";
  return path === "/quote" && request.nextUrl.searchParams.get("embed") === "1";
}

export function proxy(request: NextRequest) {
  const response = NextResponse.next();

  if (isQuoteEmbed(request)) {
    response.headers.set("X-Frame-Options", "SAMEORIGIN");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    return response;
  }

  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
