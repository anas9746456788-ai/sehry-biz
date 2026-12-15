import { connection } from "next/server";
import { ApiError, apiError } from "@/lib/api";
import { companyScopeWhere, enforceSlotScope, requireFinanceAccess } from "@/lib/auth";
import { agingTotals, historicalApItems, historicalArItems } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const scope = enforceSlotScope(user, q.get("scope") || "all");
    const asOfText = q.get("asOf");
    if (!["all","slot1","slot2"].includes(scope)) throw new ApiError(400, "INVALID_SCOPE");
    if (!asOfText || !/^\d{4}-\d{2}-\d{2}$/.test(asOfText)) throw new ApiError(400, "INVALID_DATE");
    const asOf = new Date(`${asOfText}T00:00:00.000Z`);
    if (!Number.isFinite(asOf.getTime()) || asOf.toISOString().slice(0,10) !== asOfText) throw new ApiError(400, "INVALID_DATE");
    const companyWhere = { ...companyScopeWhere(user), ...(scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } }) };
    const allocationSelect = { select: { allocatedAmount:true, payment: { select: { paymentDate:true, approvalStatus:true } } } };
    const [bills, invoices] = await Promise.all([
      prisma.purchaseBill.findMany({ where: { ...companyWhere, approvalStatus: "APPROVED", billDate: { lte: asOf } }, select: { dueDate:true, billDate:true, totalAmount:true, paymentMethod:true, approvalStatus:true, allocations: allocationSelect } }),
      prisma.creditInvoice.findMany({ where: { ...companyWhere, status: { in: ["POSTED","PARTIAL","PAID"] }, invoiceDate: { lte: asOf } }, select: { dueDate:true, invoiceDate:true, totalAmount:true, status:true, allocations: allocationSelect } }),
    ]);
    const ap = agingTotals(historicalApItems(bills, asOf), asOf);
    const ar = agingTotals(historicalArItems(invoices, asOf), asOf);
    const format = (value: typeof ap) => ({
      current: value.current.toFixed(2), days30: value.days30.toFixed(2), days60: value.days60.toFixed(2),
      days90: value.days90.toFixed(2), days90Plus: value.days90Plus.toFixed(2),
      total: value.current.plus(value.days30).plus(value.days60).plus(value.days90).plus(value.days90Plus).toFixed(2),
    });
    return jsonResponse({ asOfDate: asOfText, ap: format(ap), ar: format(ar) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
