import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, getSessionFromToken } from "@/lib/auth";
import { isPageAllowed } from "@/lib/route-access";

export async function proxy(request: NextRequest) {
  if (["/login", "/manifest.webmanifest", "/icon.png", "/apple-icon.png",
    "/app-icon.jpg", "/app-icon-192.png", "/app-icon-512.png"].includes(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const session = await getSessionFromToken(request.cookies.get(COOKIE_NAME)?.value);
  if (!session) return NextResponse.redirect(new URL("/login", request.url));
  if (!isPageAllowed(session.role, request.nextUrl.pathname)) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico).*)"],
};
