import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, enforceSlotNumber, requireFinanceAccess } from "@/lib/auth";
import { partnerScope } from "@/lib/partners";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { assertStaffEntry, bodyObject, parseAdvance, parseLeave, staffEmployeeSelect } from "@/lib/staff-ledger";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const params = new URL(request.url).searchParams, slot = enforceSlotNumber(user, partnerScope(params.get("scope")));
    const emp = params.get("employeeId"), shop = params.get("shopId"), from = params.get("from"), to = params.get("to");
    const employeeId = emp ? salesId(emp) : undefined, shopId = shop ? salesId(shop) : undefined;
    const fromDate = from ? salesDate(from) : undefined, toDate = to ? salesDate(to) : undefined;
    if (fromDate && toDate && fromDate > toDate) throw new ApiError(400, "INVALID_DATE");
    const data = await prisma.$transaction(async (tx) => {
      const [companies, shops] = await Promise.all([
        tx.company.findMany({ where: slot ? { companySlot: slot } : {}, select: { id: true, companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } }),
        tx.shop.findMany({ where: slot ? { company: { companySlot: slot } } : {}, select: { id: true, shopCode: true, nameEn: true, nameAr: true, companyId: true, status: true }, orderBy: { shopCode: "asc" } }),
      ]);
      const employees = await tx.employee.findMany({ where: slot ? { OR: [
        { shop: { company: { companySlot: slot } } },
        { advances: { some: { companyId: { in: companies.map((company) => company.id) } } } },
        { leaves: { some: { shopId: { in: shops.map((shop) => shop.id) } } } },
      ] } : {}, select: { ...staffEmployeeSelect, employmentStatus: true, approvalStatus: true }, orderBy: { empCode: "asc" } });
      if (shopId && !shops.some((s) => s.id === shopId)) throw new ApiError(400, "INVALID_SHOP");
      const shopIds = shopId ? [shopId] : shops.map((s) => s.id);
      const [advances, leaves] = await Promise.all([
        tx.salaryAdvance.findMany({ where: { companyId: { in: companies.map((c) => c.id) }, shopId: { in: shopIds }, ...(employeeId ? { empId: employeeId } : {}) },
          select: { id: true, empId: true, shopId: true, companyId: true, advanceDate: true, totalAmount: true, monthlyDeduction: true, remainingBalance: true, status: true, remarks: true, createdAt: true,
            employee: { select: { empCode: true, nameEn: true, nameAr: true } } }, orderBy: [{ advanceDate: "desc" }, { id: "desc" }] }),
        tx.employeeLeave.findMany({ where: { shopId: { in: shopIds }, ...(employeeId ? { empId: employeeId } : {}),
          ...(fromDate || toDate ? { leaveDate: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } } : {}) },
          select: { id: true, empId: true, shopId: true, leaveDate: true, leaveType: true, deductionAmount: true, remarks: true,
            employee: { select: { empCode: true, nameEn: true, nameAr: true } } }, orderBy: [{ leaveDate: "desc" }, { id: "desc" }] }),
      ]);
      const deductions = await tx.auditLog.findMany({ where: { tableName: "salary_advances", action: "DEDUCT", recordId: { in: advances.map((a) => a.id) } },
        select: { id: true, recordId: true, newValuesJson: true }, orderBy: { id: "asc" } });
      const deductionsByAdvance = new Map<bigint, typeof deductions>();
      for (const deduction of deductions) {
        const group = deductionsByAdvance.get(deduction.recordId) ?? [];
        group.push(deduction);
        deductionsByAdvance.set(deduction.recordId, group);
      }
      const events: { id: string; advanceId: bigint; empId: bigint; shopId: bigint; companyId: bigint; date: Date; type: "ADVANCE" | "DEDUCTION"; amount: Prisma.Decimal; employee: typeof advances[number]["employee"] }[] = [];
      for (const advance of advances) {
        events.push({ id: `a${advance.id}`, advanceId: advance.id, empId: advance.empId, shopId: advance.shopId, companyId: advance.companyId, date: advance.advanceDate, type: "ADVANCE", amount: advance.totalAmount, employee: advance.employee });
        let balance = advance.totalAmount;
        for (const deduction of deductionsByAdvance.get(advance.id) ?? []) {
          const value = deduction.newValuesJson;
          if (!value || Array.isArray(value) || typeof value !== "object" || typeof value.date !== "string" || typeof value.amount !== "string") throw new ApiError(409, "INVALID_LEDGER");
          const amount = new Prisma.Decimal(value.amount), date = salesDate(value.date);
          if (amount.lte(0) || date < advance.advanceDate) throw new ApiError(409, "INVALID_LEDGER");
          balance = balance.minus(amount);
          events.push({ id: `d${deduction.id}`, advanceId: advance.id, empId: advance.empId, shopId: advance.shopId, companyId: advance.companyId, date, type: "DEDUCTION", amount, employee: advance.employee });
        }
        if (balance.lt(0) || !balance.equals(advance.remainingBalance)) throw new ApiError(409, "UNRECONCILED_LEDGER");
      }
      events.sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id, "en", { numeric: true }));
      const opening = events.filter((event) => fromDate && event.date < fromDate).reduce((sum, event) => event.type === "ADVANCE" ? sum.plus(event.amount) : sum.minus(event.amount), new Prisma.Decimal(0));
      const inPeriod = events.filter((event) => (!fromDate || event.date >= fromDate) && (!toDate || event.date <= toDate));
      let running = opening;
      const byCompany = new Map(companies.map((company) => [company.id, events.filter((event) => event.companyId === company.id && fromDate && event.date < fromDate)
        .reduce((sum, event) => event.type === "ADVANCE" ? sum.plus(event.amount) : sum.minus(event.amount), new Prisma.Decimal(0))]));
      const statement = inPeriod.map((event) => {
        running = event.type === "ADVANCE" ? running.plus(event.amount) : running.minus(event.amount);
        const previous = byCompany.get(event.companyId);
        if (!previous) throw new ApiError(409, "INVALID_LEDGER");
        const companyBalance = event.type === "ADVANCE" ? previous.plus(event.amount) : previous.minus(event.amount);
        byCompany.set(event.companyId, companyBalance);
        return { ...event, runningBalance: running.toFixed(2), companyRunningBalance: companyBalance.toFixed(2) };
      });
      const outstanding = advances.reduce((sum, a) => sum.plus(a.remainingBalance), new Prisma.Decimal(0));
      const companyTotals = companies.map((company) => {
        const openingForCompany = events.filter((event) => event.companyId === company.id && fromDate && event.date < fromDate)
          .reduce((sum, event) => event.type === "ADVANCE" ? sum.plus(event.amount) : sum.minus(event.amount), new Prisma.Decimal(0));
        const closingForCompany = inPeriod.filter((event) => event.companyId === company.id)
          .reduce((sum, event) => event.type === "ADVANCE" ? sum.plus(event.amount) : sum.minus(event.amount), openingForCompany);
        return { companyId: company.id, opening: openingForCompany.toFixed(2), closing: closingForCompany.toFixed(2) };
      });
      return { companies, shops, employees, advances, leaves, statement, companyTotals, totals: { opening: opening.toFixed(2), closing: running.toFixed(2),
        outstanding: outstanding.toFixed(2), issued: inPeriod.filter((e) => e.type === "ADVANCE").reduce((n, e) => n.plus(e.amount), new Prisma.Decimal(0)).toFixed(2),
        deducted: inPeriod.filter((e) => e.type === "DEDUCTION").reduce((n, e) => n.plus(e.amount), new Prisma.Decimal(0)).toFixed(2),
        paidDays: leaves.filter((l) => l.leaveType === "PAID").length, unpaidDays: leaves.filter((l) => l.leaveType === "UNPAID").length } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), raw = bodyObject(await readJson(request));
    if (raw.kind !== "LEAVE" && raw.kind !== "ADVANCE") throw new ApiError(400, "INVALID_INPUT");
    const input = raw.kind === "LEAVE" ? parseLeave(raw) : parseAdvance(raw, false);
    const result = await prisma.$transaction(async (tx) => {
      const employee = await assertStaffEntry(tx, input.empId, input.shopId, BigInt(user.id), false);
      assertCompanyAccess(user, employee.shop.companyId);
      if ("leaveType" in input) {
        const row = await tx.employeeLeave.create({ data: { ...input, createdBy: BigInt(user.id) } });
        await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "employee_leaves", recordId: row.id, action: "CREATE",
          newValuesJson: { empId: String(row.empId), shopId: String(row.shopId), date: row.leaveDate.toISOString(), leaveType: row.leaveType, deductionAmount: row.deductionAmount.toFixed(2), remarks: row.remarks } } });
        return row;
      }
      const row = await tx.salaryAdvance.create({ data: { ...input, companyId: employee.shop.companyId, createdBy: BigInt(user.id) } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "salary_advances", recordId: row.id, action: "CREATE",
        newValuesJson: { empId: String(row.empId), shopId: String(row.shopId), date: row.advanceDate.toISOString(), amount: row.totalAmount.toFixed(2), monthlyDeduction: row.monthlyDeduction.toFixed(2), remarks: row.remarks } } });
      return row;
    });
    return jsonResponse(result, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "DUPLICATE_LEAVE" }, { status: 409 });
    return apiError(error);
  }
}
