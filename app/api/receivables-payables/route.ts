import { connection } from "next/server";
import { ApiError, apiError } from "@/lib/api";
import { companyScopeWhere, enforceSlotScope, requireFinanceAccess } from "@/lib/auth";
import { agingTotals } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

function validDate(value: string | null, fallback: Date) {
  if (!value) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const scope = enforceSlotScope(user, q.get("scope") || "all");
    if (!["all","slot1","slot2"].includes(scope)) throw new ApiError(400, "INVALID_SCOPE");
    const asOf = validDate(q.get("asOf"), new Date());
    const companyWhere = {
      ...companyScopeWhere(user),
      ...(scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } }),
    };
    const [bills, invoices, supplierRows, customerRows] = await prisma.$transaction(async (tx) => Promise.all([
      tx.purchaseBill.findMany({ where: companyWhere, select: { id:true, dueDate:true, billDate:true, totalAmount:true, paidAmount:true, paymentStatus:true, supplierId:true, supplier:true, companyId:true } }),
      tx.creditInvoice.findMany({ where: companyWhere, select: { id:true, dueDate:true, invoiceDate:true, totalAmount:true, paidAmount:true, status:true, creditCustomerId:true, customer:true, companyId:true } }),
      tx.supplier.findMany({ select: { id:true, nameEn:true, nameAr:true, openingBalance:true, isActive:true } }),
      tx.creditCustomer.findMany({ where: companyScopeWhere(user), select: { id:true, companyId:true, code:true, nameEn:true, nameAr:true, openingBalance:true, creditLimit:true, isActive:true } }),
    ]));
    const apItems = bills.filter((bill) => bill.paidAmount.lt(bill.totalAmount)).map((bill) => ({
      dueDate: bill.dueDate ?? bill.billDate,
      outstanding: bill.totalAmount.minus(bill.paidAmount),
    }));
    const arItems = invoices.filter((invoice) => ["POSTED","PARTIAL"].includes(invoice.status)).map((invoice) => ({
      dueDate: invoice.dueDate,
      outstanding: invoice.totalAmount.minus(invoice.paidAmount),
    }));
    const apAging = agingTotals(apItems, asOf);
    const arAging = agingTotals(arItems, asOf);
    const totalAP = apAging.current.plus(apAging.days30).plus(apAging.days60).plus(apAging.days90).plus(apAging.days90Plus);
    const totalAR = arAging.current.plus(arAging.days30).plus(arAging.days60).plus(arAging.days90).plus(arAging.days90Plus);
    const overdueAP = apAging.days30.plus(apAging.days60).plus(apAging.days90).plus(apAging.days90Plus);
    const overdueAR = arAging.days30.plus(arAging.days60).plus(arAging.days90).plus(arAging.days90Plus);
    return jsonResponse({
      asOfDate: asOf.toISOString().slice(0,10), scope,
      kpis: { totalAP: totalAP.toFixed(2), overdueAP: overdueAP.toFixed(2), totalAR: totalAR.toFixed(2), overdueAR: overdueAR.toFixed(2) },
      apAging: { current: apAging.current.toFixed(2), days30: apAging.days30.toFixed(2), days60: apAging.days60.toFixed(2), days90: apAging.days90.toFixed(2), days90Plus: apAging.days90Plus.toFixed(2), total: totalAP.toFixed(2) },
      arAging: { current: arAging.current.toFixed(2), days30: arAging.days30.toFixed(2), days60: arAging.days60.toFixed(2), days90: arAging.days90.toFixed(2), days90Plus: arAging.days90Plus.toFixed(2), total: totalAR.toFixed(2) },
      suppliers: supplierRows,
      customers: customerRows,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
