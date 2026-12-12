import { Prisma } from "@prisma/client";
import { getAlerts, parseAlertFilters } from "@/lib/alerts";
import { ApiError } from "@/lib/api";
import { companySelect } from "@/lib/companies";
import { saudiToday } from "@/lib/expiry";
import { prisma } from "@/lib/prisma";
import type { DashboardScope } from "@/lib/dashboard-types";

export function dashboardDates(now = new Date()) {
  const today = saudiToday(now);
  const year = today.getUTCFullYear(), month = today.getUTCMonth(), day = today.getUTCDate();
  return {
    today,
    tomorrow: new Date(Date.UTC(year, month, day + 1)),
    monthStart: new Date(Date.UTC(year, month, 1)),
    nextMonth: new Date(Date.UTC(year, month + 1, 1)),
    orangeEnd: new Date(Date.UTC(year, month, day + 4)),
    yellowEnd: new Date(Date.UTC(year, month, day + 16)),
  };
}

export function parseDashboardScope(value: string | null): DashboardScope {
  if (value === null || value === "all") return "all";
  if (value === "slot1" || value === "slot2") return value;
  throw new ApiError(400, "INVALID_SCOPE");
}

export async function getAdminDashboard(scope: DashboardScope, now = new Date()) {
  const slot = scope === "all" ? null : scope === "slot1" ? 1 : 2;
  const date = dashboardDates(now);
  const companyFilter = slot === null ? {} : { company: { companySlot: slot } };
  const employeeFilter = slot === null ? {} : { shop: { company: { companySlot: slot } } };
  const month = { gte: date.monthStart, lt: date.nextMonth };
  const today = { gte: date.today, lt: date.tomorrow };
  const [companies, totalShops, activeShops, activeEmployees, pendingApprovals, alerts,
    monthSales, todaySales, monthBills, todayBills, monthExpenses, todayExpenses, recentShops, partnerTotals, advances, leaveCount] = await prisma.$transaction(async (tx) => Promise.all([
    tx.company.findMany({ select: companySelect, orderBy: { companySlot: "asc" } }),
    tx.shop.count({ where: companyFilter }),
    tx.shop.count({ where: { ...companyFilter, status: "ACTIVE" } }),
    tx.employee.count({ where: { ...employeeFilter, employmentStatus: "ACTIVE" } }),
    tx.employee.count({ where: { ...employeeFilter, approvalStatus: "PENDING_ADMIN_APPROVAL" } }),
    getAlerts(tx, parseAlertFilters(new URLSearchParams({ scope })), now),
    tx.dailyPosSale.aggregate({ where: { ...companyFilter, saleDate: month }, _sum: { totalGross: true } }),
    tx.dailyPosSale.aggregate({ where: { ...companyFilter, saleDate: today }, _sum: { totalGross: true } }),
    tx.purchaseBill.aggregate({ where: { ...companyFilter, billDate: month }, _sum: { totalAmount: true } }),
    tx.purchaseBill.aggregate({ where: { ...companyFilter, billDate: today }, _sum: { totalAmount: true } }),
    tx.companyExpense.aggregate({ where: { ...companyFilter, expenseDate: month }, _sum: { totalAmount: true } }),
    tx.companyExpense.aggregate({ where: { ...companyFilter, expenseDate: today }, _sum: { totalAmount: true } }),
    tx.shop.findMany({
      where: companyFilter, select: { id: true, shopCode: true, nameEn: true, nameAr: true, status: true, company: { select: { companySlot: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5,
    }),
    tx.partnerTransaction.groupBy({ by: ["txnType", "txnDate"], where: { txnDate: month, ...(slot ? { companyId: { in: (await tx.company.findMany({ where: { companySlot: slot }, select: { id: true } })).map((company) => company.id) } } : {}) },
      _sum: { amount: true } }),
    tx.salaryAdvance.aggregate({ where: slot ? { companyId: { in: (await tx.company.findMany({ where: { companySlot: slot }, select: { id: true } })).map((company) => company.id) } } : {}, _sum: { remainingBalance: true } }),
    tx.employeeLeave.count({ where: { leaveDate: month, ...(slot ? { shopId: { in: (await tx.shop.findMany({ where: { company: { companySlot: slot } }, select: { id: true } })).map((shop) => shop.id) } } : {}) } }),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (companies.length > 2 || companies.some((company) => company.companySlot !== 1 && company.companySlot !== 2)) {
    throw new ApiError(409, "INVALID_COMPANY_CONFIGURATION");
  }
  const expiry = alerts.summary;
  const money = (value: Prisma.Decimal | null) => (value ?? new Prisma.Decimal(0)).toFixed(2);
  const partnerTotal = (type: string, todayOnly: boolean) => partnerTotals.filter((row) => row.txnType === type && (!todayOnly || (row.txnDate >= date.today && row.txnDate < date.tomorrow)))
    .reduce((sum, row) => sum.plus(row._sum.amount ?? 0), new Prisma.Decimal(0)).toFixed(2);
  return {
    scope, asOfDate: date.today.toISOString().slice(0, 10), companies,
    counts: { totalShops, activeShops, activeEmployees, pendingApprovals },
    expiry: { red: expiry.EXPIRED, orange: expiry.URGENT, yellow: expiry.UPCOMING, green: expiry.VALID },
    staff: { advanceBalance: money(advances._sum.remainingBalance), leaveDaysThisMonth: leaveCount },
    totals: {
      month: { sales: money(monthSales._sum.totalGross), bills: money(monthBills._sum.totalAmount), expenses: money(monthExpenses._sum.totalAmount), partnerPayouts: partnerTotal("FIXED_PAYOUT", false), partnerReceipts: partnerTotal("VARIABLE_ASSET_RECEIPT", false) },
      today: { sales: money(todaySales._sum.totalGross), bills: money(todayBills._sum.totalAmount), expenses: money(todayExpenses._sum.totalAmount), partnerPayouts: partnerTotal("FIXED_PAYOUT", true), partnerReceipts: partnerTotal("VARIABLE_ASSET_RECEIPT", true) },
    },
    recentShops,
  };
}

export async function getManagerDashboard(userId: bigint, authorizedShopIds: bigint[], now = new Date()) {
  const { today, tomorrow } = dashboardDates(now);
  const shops = await prisma.shop.findMany({
    where: { id: { in: authorizedShopIds }, status: "ACTIVE", userAssignments: { some: { userId } } },
    select: {
      id: true, shopCode: true, nameEn: true, nameAr: true,
      company: { select: { nameEn: true, nameAr: true } },
      _count: { select: {
        posSales: { where: { saleDate: { gte: today, lt: tomorrow } } },
        purchaseBills: { where: { billDate: { gte: today, lt: tomorrow } } },
        expenses: { where: { expenseDate: { gte: today, lt: tomorrow } } },
      } },
    },
    orderBy: { shopCode: "asc" },
  });
  return shops.map(({ _count, ...shop }) => ({
    ...shop, operations: { salesSubmitted: _count.posSales > 0, billsCount: _count.purchaseBills, expensesCount: _count.expenses },
  }));
}

export type AdminDashboardData = Awaited<ReturnType<typeof getAdminDashboard>>;
export type ManagerShopData = Awaited<ReturnType<typeof getManagerDashboard>>[number];
