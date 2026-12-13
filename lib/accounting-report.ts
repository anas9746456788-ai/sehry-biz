import { Prisma } from "@prisma/client";
import { pendingAccountingCounts } from "@/lib/accounting";
import { ApiError } from "@/lib/api";
import { assertShopAccess, enforceSlotScope, visibleCompanies, type SessionUser } from "@/lib/auth";
import { companySelect } from "@/lib/companies";
import { parseDashboardScope } from "@/lib/dashboard";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";

export async function getAccountingReport(request: Request, user: SessionUser) {
  const params = new URL(request.url).searchParams;
  const scope = enforceSlotScope(user, parseDashboardScope(params.get("scope")));
  const kind = params.get("kind") ?? "all";
  const fromText = params.get("from");
  const toText = params.get("to");
  const accountText = params.get("accountId");
  const shopText = params.get("shopId");
  const search = (params.get("search") ?? "").trim();
  if (!["all", "original", "reversal"].includes(kind) || search.length > 100) throw new ApiError(400, "INVALID_FILTER");
  const from = fromText ? salesDate(fromText) : undefined;
  const to = toText ? salesDate(toText) : undefined;
  if (from && to && from > to) throw new ApiError(400, "INVALID_DATE");
  const accountId = accountText ? salesId(accountText) : undefined;
  const shopId = shopText ? salesId(shopText) : undefined;
  await assertShopAccess(user, shopId);
  const slot = scope === "all" ? undefined : scope === "slot1" ? 1 : 2;

  return prisma.$transaction(async (tx) => {
    const companies = await tx.company.findMany({ select: companySelect, orderBy: { companySlot: "asc" } });
    const selectedCompanies = companies.filter((company) => slot === undefined || company.companySlot === slot);
    const companyIds = selectedCompanies.map((company) => company.id);
    const [accounts, shops] = await Promise.all([
      tx.chartOfAccount.findMany({ select: { id: true, accountCode: true, nameEn: true, nameAr: true, accountType: true, isActive: true },
        orderBy: { accountCode: "asc" } }),
      tx.shop.findMany({ where: { companyId: { in: companyIds } }, select: {
        id: true, shopCode: true, nameEn: true, nameAr: true, companyId: true,
      }, orderBy: { shopCode: "asc" } }),
    ]);
    if (accountId && !accounts.some((account) => account.id === accountId)) throw new ApiError(400, "INVALID_ACCOUNT");
    if (shopId && !shops.some((shop) => shop.id === shopId)) throw new ApiError(400, "INVALID_SHOP");
    const lineFilter = accountId || shopId ? {
      some: {
        ...(accountId ? { accountId } : {}),
        ...(shopId ? { shopId } : {}),
      },
    } : undefined;
    const entries = await tx.journalEntry.findMany({
      where: {
        companyId: { in: companyIds },
        ...(kind === "original" ? { isReversal: false } : kind === "reversal" ? { isReversal: true } : {}),
        ...(from || to ? { entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        ...(lineFilter ? { lines: lineFilter } : {}),
        ...(search ? { OR: [
          { voucherNo: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
        ] } : {}),
      },
      select: {
        id: true, voucherNo: true, companyId: true, entryDate: true, refTable: true, refId: true, description: true,
        isReversal: true, reversedEntryId: true, isLocked: true, postedBy: true, createdAt: true,
        company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
        lines: { select: {
          id: true, accountId: true, shopId: true, debit: true, credit: true, narration: true,
          account: { select: { accountCode: true, nameEn: true, nameAr: true, accountType: true } },
        }, orderBy: { id: "asc" } },
      },
      orderBy: [{ entryDate: "desc" }, { id: "desc" }],
      take: 500,
    });
    const userIds = [...new Set(entries.map((entry) => entry.postedBy))];
    const users = userIds.length ? await tx.user.findMany({ where: { id: { in: userIds } },
      select: { id: true, fullName: true, username: true } }) : [];
    const userMap = new Map(users.map((user) => [user.id, user]));
    const zero = new Prisma.Decimal(0);
    const debit = entries.reduce((sum, entry) => entry.lines.reduce((lineSum, line) => lineSum.plus(line.debit), sum), zero);
    const credit = entries.reduce((sum, entry) => entry.lines.reduce((lineSum, line) => lineSum.plus(line.credit), sum), zero);
    const ledger = accounts.flatMap((account) => {
      const lines = entries.flatMap((entry) => entry.lines.filter((line) => line.accountId === account.id)
        .map((line) => ({ entryDate: entry.entryDate, debit: line.debit, credit: line.credit })));
      if (!lines.length) return [];
      const totalDebit = lines.reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0));
      const totalCredit = lines.reduce((sum, line) => sum.plus(line.credit), new Prisma.Decimal(0));
      return [{ ...account, debit: totalDebit, credit: totalCredit, balance: totalDebit.minus(totalCredit) }];
    });
    const pending = await pendingAccountingCounts(tx, companyIds);
    return {
      scope, companies: visibleCompanies(user, companies), shops, accounts,
      pending,
      summary: { entryCount: entries.length, reversalCount: entries.filter((entry) => entry.isReversal).length,
        debit: debit.toFixed(2), credit: credit.toFixed(2) },
      ledger,
      entries: entries.map((entry) => ({
        ...entry, postedByName: userMap.get(entry.postedBy)?.fullName ?? "System",
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
