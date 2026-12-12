import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";

const employeeSelect = {
  id: true, empCode: true, nameEn: true, nameAr: true, phone: true, email: true, nationalIdNo: true, photoUrl: true,
  jobPosition: { select: { nameEn: true, nameAr: true } },
  shop: { select: { nameEn: true, nameAr: true, companyId: true,
    company: { select: { id: true, companySlot: true, nameEn: true, nameAr: true, logoUrl: true } } } },
} satisfies Prisma.EmployeeSelect;

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    const employees = await prisma.employee.findMany({ select: employeeSelect, orderBy: [{ empCode: "asc" }, { id: "asc" }] });
    return jsonResponse({ employees }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = bodyObject(await readJson(request));
    if (!Array.isArray(body.employeeIds) || body.employeeIds.length < 1 || body.employeeIds.length > 500 ||
        (body.mode !== "PVC" && body.mode !== "A4")) throw new ApiError(400, "INVALID_INPUT");
    const ids = body.employeeIds.map((value: unknown) => typeof value === "string" ? parseId(value) : null);
    if (ids.some((id) => id === null) || new Set(ids.map(String)).size !== ids.length) throw new ApiError(400, "INVALID_INPUT");
    const employeeIds = ids.filter((id): id is bigint => id !== null).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const mode = body.mode;
    const cards = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id IN (${Prisma.join(employeeIds)}) ORDER BY id FOR SHARE`;
      const employees = await tx.employee.findMany({ where: { id: { in: employeeIds } }, select: employeeSelect,
        orderBy: [{ empCode: "asc" }, { id: "asc" }] });
      if (employees.length !== employeeIds.length) throw new ApiError(404, "NOT_FOUND");
      const companyIds = [...new Set(employees.map((employee) => employee.shop.companyId))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      const templates = new Map<string, bigint>();
      for (const companyId of companyIds) {
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} FOR UPDATE`;
        let template = await tx.idCardTemplate.findFirst({ where: { companyId, isActive: true }, orderBy: { id: "asc" } });
        if (!template) {
          template = await tx.idCardTemplate.create({ data: { companyId, templateName: "Employee ID card", orientation: "PORTRAIT",
            widthMm: 54, heightMm: 85.6, primaryColorHex: "#0B1F3A", qrFormat: "TEXT", showArabicName: true } });
          await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "id_card_templates", recordId: template.id,
            action: "CREATE", newValuesJson: { companyId: String(companyId), orientation: "PORTRAIT", widthMm: "54", heightMm: "85.6" } } });
        }
        if (template.orientation !== "PORTRAIT" || !template.widthMm.equals(54) || !template.heightMm.equals("85.6") ||
            template.qrFormat !== "TEXT") throw new ApiError(409, "CARD_TEMPLATE_INVALID");
        templates.set(String(companyId), template.id);
      }
      const issued = employees.map((employee) => {
        const serial = `ID-${randomUUID().replaceAll("-", "")}`;
        const templateId = templates.get(String(employee.shop.companyId));
        if (!templateId) throw new Error("Missing card template");
        return { employee, serial, templateId };
      });
      const logs = await tx.employeeIdCardLog.createManyAndReturn({ data: issued.map((item) => ({
        empId: item.employee.id, templateId: item.templateId, cardSerialNo: item.serial, qrPayload: item.serial,
        printMode: mode, printReason: "ISSUE", printedBy: BigInt(user.id),
      })) });
      await tx.auditLog.createMany({ data: logs.map((log) => ({ userId: BigInt(user.id), tableName: "employee_id_card_logs",
        recordId: log.id, action: "CREATE", newValuesJson: { employeeId: String(log.empId), templateId: String(log.templateId),
          cardSerialNo: log.cardSerialNo, printMode: log.printMode, printReason: log.printReason } })) });
      return issued.map(({ employee, serial }) => ({ employee, serial }));
    }, { timeout: 60000 });
    return jsonResponse({ cards }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
