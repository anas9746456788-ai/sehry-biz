import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, assertSameOrigin, readJson, apiError } from "@/lib/api";
import { assertCompanyAccess, companyScopeWhere, requireFinanceAccess } from "@/lib/auth";
import { parseOptionalMoney } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const rows = await prisma.creditCustomer.findMany({
      where: companyScopeWhere(user),
      include: { _count: { select: { invoices: true, payments: true } } },
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    });
    return jsonResponse({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    const companyId = typeof b.companyId === "string" && /^[1-9]\d*$/.test(b.companyId) ? BigInt(b.companyId) : null;
    if (!companyId) throw new ApiError(400, "INVALID_COMPANY");
    assertCompanyAccess(user, companyId);
    if (typeof b.code !== "string" || !b.code.trim() || b.code.trim().length > 40 ||
        typeof b.nameEn !== "string" || !b.nameEn.trim() || b.nameEn.trim().length > 200 ||
        (b.nameAr !== undefined && b.nameAr !== null && (typeof b.nameAr !== "string" || b.nameAr.length > 200))) throw new ApiError(400, "INVALID_INPUT");
    const terms = typeof b.paymentTermsDays === "number" ? b.paymentTermsDays : typeof b.paymentTermsDays === "string" ? Number(b.paymentTermsDays) : 30;
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw new ApiError(400, "INVALID_PAYMENT_TERMS");
    const creditLimit = parseOptionalMoney(b.creditLimit);
    const openingBalance = parseOptionalMoney(b.openingBalance) ?? new Prisma.Decimal(0);
    const customer = await prisma.creditCustomer.create({ data: {
      companyId, code: b.code.trim(), nameEn: b.nameEn.trim(), nameAr: typeof b.nameAr === "string" ? b.nameAr.trim() || null : null,
      vatTrn: typeof b.vatTrn === "string" ? b.vatTrn.trim() || null : null,
      mobile: typeof b.mobile === "string" ? b.mobile.trim() || null : null,
      email: typeof b.email === "string" ? b.email.trim() || null : null,
      paymentTermsDays: terms, creditLimit, openingBalance,
      notes: typeof b.notes === "string" ? b.notes.trim() || null : null,
    } });
    await prisma.auditLog.create({ data: { userId: BigInt(user.id), tableName: "credit_customers", recordId: customer.id, action: "CUSTOMER_CREATED", newValuesJson: { companyId: companyId.toString(), code: customer.code } } });
    return jsonResponse(customer, { status: 201 });
  } catch (error) { return apiError(error); }
}
