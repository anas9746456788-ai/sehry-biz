import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { buildStatement, customerStatementMovements, supplierStatementMovements, type StatementMovement } from "@/lib/ap-ar";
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
    let opening = new Prisma.Decimal(0);
    let movements: StatementMovement[];
    const paymentSelect = { id:true, paymentDate:true, createdAt:true, amount:true, referenceNo:true, approvalStatus:true };

    if (party === "supplier") {
      const supplier = await prisma.supplier.findUnique({ where: { id: partyIdBig }, select: { id:true, openingBalance:true } });
      if (!supplier) throw new ApiError(404, "NOT_FOUND");
      opening = supplier.openingBalance;
      const [bills, payments] = await Promise.all([
        prisma.purchaseBill.findMany({ where: { companyId, supplierId: partyIdBig, approvalStatus: "APPROVED", billDate: { lt: end } }, select: { id:true, billDate:true, createdAt:true, billNumber:true, totalAmount:true, paymentMethod:true, approvalStatus:true } }),
        prisma.partyPayment.findMany({ where: { companyId, supplierId: partyIdBig, direction:"OUTGOING_AP", approvalStatus: "APPROVED", paymentDate: { lt: end } }, select: paymentSelect }),
      ]);
      movements = supplierStatementMovements(bills, payments);
    } else {
      const customer = await prisma.creditCustomer.findUnique({ where: { id: partyIdBig }, select: { id:true, companyId:true, openingBalance:true } });
      if (!customer || customer.companyId !== companyId) throw new ApiError(403, "ACCESS_DENIED");
      opening = customer.openingBalance;
      const [invoices, payments] = await Promise.all([
        prisma.creditInvoice.findMany({ where: { companyId, creditCustomerId: partyIdBig, status: { in: ["POSTED","PARTIAL","PAID"] }, invoiceDate: { lt: end } }, select: { id:true, invoiceDate:true, createdAt:true, invoiceNo:true, totalAmount:true, status:true } }),
        prisma.partyPayment.findMany({ where: { companyId, creditCustomerId: partyIdBig, direction:"INCOMING_AR", approvalStatus: "APPROVED", paymentDate: { lt: end } }, select: paymentSelect }),
      ]);
      movements = customerStatementMovements(invoices, payments);
    }
    const statement = buildStatement(opening, movements, from, to);
    return jsonResponse({ openingBalance: statement.openingBalance.toFixed(2), from: from.toISOString().slice(0,10), to: to.toISOString().slice(0,10), rows: statement.rows, closingBalance: statement.closingBalance.toFixed(2) });
  } catch (error) { return apiError(error); }
}
