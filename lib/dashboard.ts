import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { companySelect } from "@/lib/companies";
import { prisma } from "@/lib/prisma";
import type { DashboardScope } from "@/lib/dashboard-types";

export function dashboardDates(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => {
    const part = parts.find((item) => item.type === type);
    if (!part) throw new Error(`Missing ${type} in Saudi calendar date.`);
    return Number(part.value);
  };
  const year = get("year"), month = get("month") - 1, day = get("day");
  return {
    today: new Date(Date.UTC(year, month, day)),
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
  const [companies, totalShops, activeShops, activeEmployees, pendingApprovals, expiryRows,
    monthSales, todaySales, monthBills, todayBills, monthExpenses, todayExpenses, recentShops] = await prisma.$transaction(async (tx) => Promise.all([
    tx.company.findMany({ select: companySelect, orderBy: { companySlot: "asc" } }),
    tx.shop.count({ where: companyFilter }),
    tx.shop.count({ where: { ...companyFilter, status: "ACTIVE" } }),
    tx.employee.count({ where: { ...employeeFilter, employmentStatus: "ACTIVE" } }),
    tx.employee.count({ where: { ...employeeFilter, approvalStatus: "PENDING_ADMIN_APPROVAL" } }),
    tx.$queryRaw<{ red: bigint; orange: bigint; yellow: bigint; green: bigint }[]>`
      SELECT COUNT(*) FILTER (WHERE expiry < ${date.today}::date) AS red,
             COUNT(*) FILTER (WHERE expiry >= ${date.today}::date AND expiry < ${date.orangeEnd}::date) AS orange,
             COUNT(*) FILTER (WHERE expiry >= ${date.orangeEnd}::date AND expiry < ${date.yellowEnd}::date) AS yellow,
             COUNT(*) FILTER (WHERE expiry >= ${date.yellowEnd}::date) AS green
      FROM (
        SELECT UNNEST(ARRAY[e.saudi_id_exp, e.baladiya_exp, e.passport_exp]) AS expiry
        FROM employees e JOIN shops s ON s.id = e.shop_id JOIN companies c ON c.id = s.company_id
        WHERE (${slot}::integer IS NULL OR c.company_slot = ${slot}::integer)
        UNION ALL
        SELECT UNNEST(ARRAY[v.istimara_exp, v.tameen_exp, v.fahas_exp, v.operating_card_exp]) AS expiry
        FROM vehicles v JOIN companies c ON c.id = v.company_id
        WHERE (${slot}::integer IS NULL OR c.company_slot = ${slot}::integer)
      ) documents WHERE expiry IS NOT NULL
    `,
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
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (companies.length > 2 || companies.some((company) => company.companySlot !== 1 && company.companySlot !== 2)) {
    throw new ApiError(409, "INVALID_COMPANY_CONFIGURATION");
  }
  const expiry = expiryRows[0];
  const money = (value: Prisma.Decimal | null) => (value ?? new Prisma.Decimal(0)).toFixed(2);
  return {
    scope, asOfDate: date.today.toISOString().slice(0, 10), companies,
    counts: { totalShops, activeShops, activeEmployees, pendingApprovals },
    expiry: { red: Number(expiry.red), orange: Number(expiry.orange), yellow: Number(expiry.yellow), green: Number(expiry.green) },
    totals: {
      month: { sales: money(monthSales._sum.totalGross), bills: money(monthBills._sum.totalAmount), expenses: money(monthExpenses._sum.totalAmount) },
      today: { sales: money(todaySales._sum.totalGross), bills: money(todayBills._sum.totalAmount), expenses: money(todayExpenses._sum.totalAmount) },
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
