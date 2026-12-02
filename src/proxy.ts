// Password protection for the whole app (HTTP Basic auth) while it is an internal PoC.
// Active only when APP_PASSWORD is set, so local development stays open.
// The browser asks once and remembers it; the eval script sends EVAL_PASSWORD.

import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function proxy(request: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.next();

  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString();
    // Any username is accepted; only the password matters.
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (safeEqual(given, password)) return NextResponse.next();
  }

  return new NextResponse("Adgangskode påkrævet", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Grundejerforening-finder", charset="UTF-8"' },
  });
}

export const config = {
  // Static build assets carry no data; everything else, including the API, is protected.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
