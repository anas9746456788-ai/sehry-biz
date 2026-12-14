import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, companyScopeWhere, enforceCompanyId, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

function dateValue(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}
function money(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, "INVALID_AMOUNT");
  try {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite()) throw new ApiError(400, "INVALID_AMOUNT");
    return amount;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_AMOUNT");
  }
}

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const companyIdParam = q.get("companyId");
    const companyId = enforceCompanyId(user, companyIdParam && /^[1-9]\d*$/.test(companyIdParam) ? BigInt(companyIdParam) : null);
    const bankAccountIdParam = q.get("bankAccountId");
    const where: Prisma.BankReconciliationWhereInput = {
      ...companyScopeWhere(user),
      ...(companyId ? { companyId } : {}),
      ...(bankAccountIdParam && /^[1-9]\d*$/.test(bankAccountIdParam) ? { bankAccountId: BigInt(bankAccountIdParam) } : {}),
    };
    const rows = await prisma.bankReconciliation.findMany({
      where,
      include: { bankAccount: true, company: true, lines: { orderBy: [{ txnDate: "asc" }, { id: "asc" }] } },
      orderBy: [{ statementToDate: "desc" }, { id: "desc" }],
    });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    if (typeof b.companyId !== "string" || !/^[1-9]\d*$/.test(b.companyId) ||
        typeof b.bankAccountId !== "string" || !/^[1-9]\d*$/.test(b.bankAccountId)) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(b.companyId), bankAccountId = BigInt(b.bankAccountId);
    assertCompanyAccess(user, companyId);
    const from = dateValue(b.statementFromDate), to = dateValue(b.statementToDate);
    if (from > to) throw new ApiError(400, "INVALID_DATE");
    const opening = money(b.statementOpeningBalance), closing = money(b.statementClosingBalance);
    const row = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(tx, companyId, to);
      const account = await tx.bankAccount.findUnique({ where: { id: bankAccountId }, select: { id:true, companyId:true, openingBalance:true, isActive:true } });
      if (!account || account.companyId !== companyId || !account.isActive) throw new ApiError(400, "INVALID_BANK_ACCOUNT");
      const end = new Date(to); end.setUTCDate(end.getUTCDate() + 1);
      const [deposits, settlements, payments, expenses] = await Promise.all([
        tx.cashDeposit.aggregate({ where: { companyId, status:"VERIFIED", depositDate:{ gte:from, lt:end } }, _sum:{ amount:true } }),
        tx.channelSettlement.aggregate({ where: { companyId, paymentDestination:"BANK", settlementDate:{ gte:from, lt:end } }, _sum:{ netReceivedAmount:true } }),
        tx.partyPayment.aggregate({ where: { companyId, paymentMethod:{ in:["BANK_TRANSFER","CARD","CHEQUE"] }, paymentDate:{ gte:from, lt:end } }, _sum:{ amount:true } }),
        tx.companyExpense.aggregate({ where: { companyId, paymentMethod:{ in:["CARD","TRANSFER"] }, expenseDate:{ gte:from, lt:end } }, _sum:{ totalAmount:true } }),
      ]);
      const depositNet = deposits._sum.amount ?? new Prisma.Decimal(0);
      const settlementNet = settlements._sum.netReceivedAmount ?? new Prisma.Decimal(0);
      const partyNet = payments._sum.amount ?? new Prisma.Decimal(0);
      const expenseNet = expenses._sum.totalAmount ?? new Prisma.Decimal(0);
      const bookClosing = account.openingBalance.plus(depositNet).plus(settlementNet).minus(partyNet).minus(expenseNet);
      const difference = closing.minus(bookClosing);
      const recon = await tx.bankReconciliation.create({ data: {
        companyId, bankAccountId, statementFromDate:from, statementToDate:to,
        statementOpeningBalance:opening, statementClosingBalance:closing,
        bookClosingBalance:bookClosing, differenceAmount:difference,
        status:"DRAFT", notes: typeof b.notes === "string" ? b.notes.trim().slice(0,500) || null : null,
      }, include: { bankAccount:true, lines:true } });
      await tx.auditLog.create({ data: { userId:BigInt(user.id), tableName:"bank_reconciliations", recordId:recon.id,
        action:"BANK_RECON_CREATE", newValuesJson:{ companyId:companyId.toString(), difference:difference.toFixed(2) } } });
      return recon;
    });
    return jsonResponse(row, { status:201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error:"RECON_EXISTS" }, { status:409 });
    return apiError(error);
  }
}
