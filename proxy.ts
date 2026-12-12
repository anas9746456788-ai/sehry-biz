import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, getSessionFromToken } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  if (["/login", "/manifest.webmanifest", "/icon.png", "/apple-icon.png",
    "/app-icon.jpg", "/app-icon-192.png", "/app-icon-512.png"].includes(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const session = await getSessionFromToken(request.cookies.get(COOKIE_NAME)?.value);
  if (!session) return NextResponse.redirect(new URL("/login", request.url));
  if (session.role === "SHOP_MANAGER" &&
      (request.nextUrl.pathname === "/employees" || request.nextUrl.pathname.startsWith("/employees/")) &&
      request.nextUrl.pathname !== "/employees/new" &&
      !/^\/employees\/[1-9]\d{0,18}$/.test(request.nextUrl.pathname)) return NextResponse.redirect(new URL("/", request.url));
  if ((request.nextUrl.pathname === "/users" || request.nextUrl.pathname.startsWith("/users/") ||
       request.nextUrl.pathname === "/companies" || request.nextUrl.pathname.startsWith("/companies/") ||
       request.nextUrl.pathname === "/settings/lookups" || request.nextUrl.pathname.startsWith("/settings/lookups/") ||
       request.nextUrl.pathname === "/shops" || request.nextUrl.pathname.startsWith("/shops/") ||
       request.nextUrl.pathname === "/alerts" || request.nextUrl.pathname.startsWith("/alerts/") ||
       request.nextUrl.pathname === "/sales" || request.nextUrl.pathname.startsWith("/sales/") ||
       request.nextUrl.pathname === "/suppliers" || request.nextUrl.pathname.startsWith("/suppliers/") ||
       request.nextUrl.pathname === "/bills" || request.nextUrl.pathname.startsWith("/bills/") ||
       request.nextUrl.pathname === "/expenses" || request.nextUrl.pathname.startsWith("/expenses/") ||
       request.nextUrl.pathname === "/partners" || request.nextUrl.pathname.startsWith("/partners/") ||
       request.nextUrl.pathname === "/staff-ledger" || request.nextUrl.pathname.startsWith("/staff-ledger/") ||
       request.nextUrl.pathname === "/vehicles" || request.nextUrl.pathname.startsWith("/vehicles/")) &&
      session.role !== "FULL_ACCESS_ADMIN") {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico).*)"],
};
