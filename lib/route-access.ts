import type { RoleCode } from "@/lib/auth";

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

// Mirrors rejectAccountant() on the matching APIs (e.g. GET /api/transfers).
const ACCOUNTANT_BLOCKED_PATHS = ["/transfers"];

function matches(paths: string[], pathname: string): boolean {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

// Accountants may only view employees; create/edit screens stay with admins and shop managers.
function isEmployeeMutationPath(pathname: string): boolean {
  return pathname === "/employees/new" || /^\/employees\/[^/]+\/edit$/.test(pathname);
}

/** Page-level RBAC used by proxy.ts; false means redirect the user to the dashboard. */
export function isPageAllowed(role: RoleCode, pathname: string): boolean {
  if (role === "SHOP_MANAGER" &&
      (pathname === "/employees" || pathname.startsWith("/employees/")) &&
      pathname !== "/employees/new" &&
      !/^\/employees\/[1-9]\d{0,18}$/.test(pathname)) return false;
  if (role !== "FULL_ACCESS_ADMIN" && matches(ADMIN_ONLY_PATHS, pathname)) return false;
  if (role === "SHOP_MANAGER" && matches(FINANCE_PATHS, pathname)) return false;
  if (role === "ACCOUNTANT" && (isEmployeeMutationPath(pathname) ||
      pathname.startsWith("/manager-") || matches(ACCOUNTANT_BLOCKED_PATHS, pathname))) return false;
  return true;
}
