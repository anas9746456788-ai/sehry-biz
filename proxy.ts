import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_NAME, getSessionFromToken } from "@/lib/auth";

// Executive Settings, user/company administration and admin-only utilities.
const ADMIN_ONLY_PATHS = [
  "/companies", "/employee-id-cards", "/employee-labels", "/shops", "/users", "/vehicles",
  "/settings", "/employees/transfers", "/audit",
];

// Finance workspace shared by ADMIN and ACCOUNTANT.
const FINANCE_PATHS = [
  "/accounting", "/alerts", "/bills", "/expenses", "/payroll", "/partners", "/reports", "/sales",
  "/staff-ledger", "/suppliers", "/settlements", "/cash-control", "/receivables-payables",
  "/approvals",
];

function matches(paths: string[], pathname: string): boolean {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

// Accountants may only view employees; create/edit screens stay with admins and shop managers.
function isEmployeeMutationPath(pathname: string): boolean {
  return pathname === "/employees/new" || /^\/employees\/[^/]+\/edit$/.test(pathname);
}

export async function proxy(request: NextRequest) {
  if (["/login", "/manifest.webmanifest", "/icon.png", "/apple-icon.png",
    "/app-icon.jpg", "/app-icon-192.png", "/app-icon-512.png"].includes(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const session = await getSessionFromToken(request.cookies.get(COOKIE_NAME)?.value);
  if (!session) return NextResponse.redirect(new URL("/login", request.url));
  const pathname = request.nextUrl.pathname;
  if (session.role === "SHOP_MANAGER" &&
      (pathname === "/employees" || pathname.startsWith("/employees/")) &&
      pathname !== "/employees/new" &&
      !/^\/employees\/[1-9]\d{0,18}$/.test(pathname)) return NextResponse.redirect(new URL("/", request.url));
  if (session.role !== "FULL_ACCESS_ADMIN" && matches(ADMIN_ONLY_PATHS, pathname)) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (session.role === "SHOP_MANAGER" && matches(FINANCE_PATHS, pathname)) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (session.role === "ACCOUNTANT" && (isEmployeeMutationPath(pathname) || pathname.startsWith("/manager-"))) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico).*)"],
};
