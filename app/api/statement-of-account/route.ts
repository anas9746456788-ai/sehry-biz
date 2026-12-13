import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { soaRunningBalance } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

function dateValue(value: string | null) {
  if (!value) throw new ApiError(400, "INVALID_DATE");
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
    const party = q.get("party");
    const partyId = q.get("partyId");
    const companyIdValue = q.get("companyId");
    if (!["supplier","customer"].includes(String(party)) || !partyId || !companyIdValue) throw new ApiError(400, "INVALID_INPUT");
    if (!/^[1-9]\d*$/.test(partyId) || !/^[1-9]\d*$/.test(companyIdValue)) throw new ApiError(400, "INVALID_INPUT");
    const partyIdBig = BigInt(partyId), companyId = BigInt(companyIdValue);
    assertCompanyAccess(user, companyId);
    const from = dateValue(q.get("from")), to = dateValue(q.get("to"));
    if (from > to) throw new ApiError(400, "INVALID_DATE_RANGE");
    const end = new Date(to); end.setUTCDate(end.getUTCDate() + 1);
    const entries: { date: Date; reference: string; description: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[] = [];
    let opening = new Prisma.Decimal(0);

    if (party === "supplier") {
      const supplier = await prisma.supplier.findUnique({ where: { id: partyIdBig }, select: { id:true, openingBalance:true, nameEn:true, nameAr:true, bills:true } });
      if (!supplier) throw new ApiError(404, "NOT_FOUND");
      opening = supplier.openingBalance;
      const bills = await prisma.purchaseBill.findMany({ where: { companyId, supplierId: partyIdBig, billDate: { gte: from, lt: end } }, orderBy: [{ billDate:"asc" },{id:"asc"}] });
      const payments = await prisma.partyPayment.findMany({ where: { companyId, supplierId: partyIdBig, direction:"OUTGOING_AP", paymentDate: { gte: from, lt: end } }, include: { allocations: true }, orderBy: [{paymentDate:"asc"},{id:"asc"}] });
      for (const bill of bills) entries.push({ date: bill.billDate, reference: bill.billNumber, description: "Purchase bill", debit: bill.totalAmount, credit: new Prisma.Decimal(0) });
      for (const payment of payments) entries.push({ date: payment.paymentDate, reference: payment.referenceNo ?? payment.id.toString(), description: "Payment", debit: new Prisma.Decimal(0), credit: payment.amount });
    } else {
      const customer = await prisma.creditCustomer.findUnique({ where: { id: partyIdBig }, select: { id:true, companyId:true, openingBalance:true, nameEn:true, nameAr:true } });
      if (!customer || customer.companyId !== companyId) throw new ApiError(403, "ACCESS_DENIED");
      opening = customer.openingBalance;
      const invoices = await prisma.creditInvoice.findMany({ where: { companyId, creditCustomerId: partyIdBig, invoiceDate: { gte: from, lt: end }, status: { not: "DRAFT" } }, orderBy: [{invoiceDate:"asc"},{id:"asc"}] });
      const payments = await prisma.partyPayment.findMany({ where: { companyId, creditCustomerId: partyIdBig, direction:"INCOMING_AR", paymentDate: { gte: from, lt: end } }, orderBy: [{paymentDate:"asc"},{id:"asc"}] });
      for (const invoice of invoices) entries.push({ date: invoice.invoiceDate, reference: invoice.invoiceNo, description: "Credit invoice", debit: invoice.status === "VOID" ? new Prisma.Decimal(0) : invoice.totalAmount, credit: new Prisma.Decimal(0) });
      for (const payment of payments) entries.push({ date: payment.paymentDate, reference: payment.referenceNo ?? payment.id.toString(), description: "Payment", debit: new Prisma.Decimal(0), credit: payment.amount });
    }
    const running = soaRunningBalance(opening, entries.map((entry) => ({ date: entry.date, debit: entry.debit, credit: entry.credit })));
    const rows = entries.map((entry, index) => ({ ...entry, runningBalance: running[index].runningBalance }));
    const closing = running.length ? running[running.length - 1].runningBalance : opening;
    return jsonResponse({ openingBalance: opening.toFixed(2), from: from.toISOString().slice(0,10), to: to.toISOString().slice(0,10), rows, closingBalance: closing.toFixed(2) });
  } catch (error) { return apiError(error); }
}
