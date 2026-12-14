import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, companyScopeWhere, enforceCompanyId, requireAdmin, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

function parseIban(value: unknown) {
  if (typeof value !== "string" || !/^SA[0-9A-Z]{22}$/.test(value)) throw new ApiError(400, "INVALID_IBAN");
  return value;
}
function parseDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const companyId = new URL(request.url).searchParams.get("companyId");
    const requested = companyId && /^[1-9]\d*$/.test(companyId) ? BigInt(companyId) : undefined;
    const scoped = enforceCompanyId(user, requested);
    const where = { ...companyScopeWhere(user), ...(scoped ? { companyId: scoped } : {}) };
    const rows = await prisma.bankAccount.findMany({
      where, include: { company: true, glAccount: true },
      orderBy: [{ companyId: "asc" }, { nameEn: "asc" }],
    });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    if (typeof b.companyId !== "string" || !/^[1-9]\d*$/.test(b.companyId) ||
        typeof b.nameEn !== "string" || !b.nameEn.trim() ||
        typeof b.nameAr !== "string" || !b.nameAr.trim() ||
        typeof b.bankName !== "string" || !b.bankName.trim() ||
        typeof b.accountNumber !== "string" || !b.accountNumber.trim()) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(b.companyId);
    assertCompanyAccess(user, companyId);
    let openingBalance = new Prisma.Decimal(0);
    if (b.openingBalance !== undefined && b.openingBalance !== null && b.openingBalance !== "") {
      try { openingBalance = new Prisma.Decimal(String(b.openingBalance)); }
      catch { throw new ApiError(400, "INVALID_AMOUNT"); }
      if (!openingBalance.isFinite()) throw new ApiError(400, "INVALID_AMOUNT");
    }
    const glAccountId = typeof b.glAccountId === "string" && /^[1-9]\d*$/.test(b.glAccountId) ? BigInt(b.glAccountId) : null;
    const row = await prisma.$transaction(async (tx) => {
      if (glAccountId) {
        const account = await tx.chartOfAccount.findUnique({ where: { id: glAccountId }, select: { id: true, isActive: true } });
        if (!account || !account.isActive) throw new ApiError(400, "INVALID_ACCOUNT");
      }
      const nameEn = b.nameEn as string, nameAr = b.nameAr as string, bankName = b.bankName as string, accountNumber = b.accountNumber as string;
      const created = await tx.bankAccount.create({ data: {
        companyId, glAccountId, nameEn: nameEn.trim().slice(0,200), nameAr: nameAr.trim().slice(0,200),
        bankName: bankName.trim().slice(0,200), accountNumber: accountNumber.trim().slice(0,40),
        iban: parseIban(b.iban), openingBalance, openingBalanceDate: parseDate(b.openingBalanceDate),
        isActive: b.isActive !== false,
      }, include: { company: true, glAccount: true } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "bank_accounts", recordId: created.id,
        action: "BANK_ACCT_CREATE", newValuesJson: { companyId: companyId.toString(), accountNumber: created.accountNumber } } });
      return created;
    });
    return jsonResponse(row, { status: 201 });
  } catch (error) { return apiError(error); }
}
