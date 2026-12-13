import { assertSameOrigin, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireAdmin, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) return jsonResponse({ error: "NOT_FOUND" }, { status: 404 });
    const customer = await prisma.creditCustomer.findUnique({ where: { id }, include: { company: true, invoices: true, payments: true } });
    if (!customer) return jsonResponse({ error: "NOT_FOUND" }, { status: 404 });
    assertCompanyAccess(user, customer.companyId);
    return jsonResponse(customer);
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) return jsonResponse({ error: "NOT_FOUND" }, { status: 404 });
    const customer = await prisma.creditCustomer.findUnique({ where: { id }, include: { _count: { select: { invoices: true, payments: true } } } });
    if (!customer) return jsonResponse({ error: "NOT_FOUND" }, { status: 404 });
    if (customer._count.invoices || customer._count.payments) return jsonResponse({ error: "CUSTOMER_HAS_TRANSACTIONS" }, { status: 409 });
    await prisma.$transaction(async (tx) => {
      await tx.creditCustomer.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "credit_customers", recordId: id, action: "CUSTOMER_DELETED", oldValuesJson: { code: customer.code } } });
    });
    return jsonResponse({ deleted: true });
  } catch (error) { return apiError(error); }
}
