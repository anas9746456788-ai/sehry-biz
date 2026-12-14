import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    const existing = await prisma.bankAccount.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    const row = await prisma.$transaction(async (tx) => {
      const data: Prisma.BankAccountUpdateInput = {};
      if (typeof b.nameEn === "string") data.nameEn = b.nameEn.trim().slice(0,200);
      if (typeof b.nameAr === "string") data.nameAr = b.nameAr.trim().slice(0,200);
      if (typeof b.bankName === "string") data.bankName = b.bankName.trim().slice(0,200);
      if (typeof b.accountNumber === "string") data.accountNumber = b.accountNumber.trim().slice(0,40);
      if (typeof b.iban === "string") {
        if (!/^SA[0-9A-Z]{22}$/.test(b.iban)) throw new ApiError(400, "INVALID_IBAN");
        data.iban = b.iban;
      }
      if (typeof b.isActive === "boolean") data.isActive = b.isActive;
      const updated = await tx.bankAccount.update({ where: { id }, data, include: { company: true, glAccount: true } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "bank_accounts", recordId: id,
        action: "BANK_ACCT_UPDATE", newValuesJson: { accountNumber: updated.accountNumber } } });
      return updated;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    await prisma.$transaction(async (tx) => {
      const account = await tx.bankAccount.findUnique({ where: { id } });
      if (!account) throw new ApiError(404, "NOT_FOUND");
      if (await tx.bankReconciliation.count({ where: { bankAccountId: id } })) throw new ApiError(409, "BANK_ACCT_USED");
      await tx.bankAccount.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "bank_accounts", recordId: id,
        action: "BANK_ACCT_DELETE", oldValuesJson: { accountNumber: account.accountNumber } } });
    });
    return new Response(null, { status: 204 });
  } catch (error) { return apiError(error); }
}
