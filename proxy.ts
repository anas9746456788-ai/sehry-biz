import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, getSessionFromToken } from "@/lib/auth";

const ADMIN_ONLY_PATHS = [
  "/accounting", "/alerts", "/bills", "/companies", "/employee-id-cards", "/employee-labels",
  "/expenses", "/payroll", "/partners", "/reports", "/sales", "/shops", "/staff-ledger",
  "/suppliers", "/users", "/vehicles", "/settings/lookups", "/settlements", "/cash-control",
];

function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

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
  if (isAdminOnlyPath(request.nextUrl.pathname) && session.role !== "FULL_ACCESS_ADMIN") {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico).*)"],
};
