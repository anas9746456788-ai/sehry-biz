import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { validIdCardTemplate } from "@/lib/id-cards";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";

const employeeSelect = {
  id: true,
  empCode: true,
  nameEn: true,
  nameAr: true,
  phone: true,
  email: true,
  nationalIdNo: true,
  photoUrl: true,
  jobPosition: { select: { nameEn: true, nameAr: true } },
  shop: {
    select: {
      nameEn: true,
      nameAr: true,
      companyId: true,
      company: {
        select: {
          id: true,
          companySlot: true,
          nameEn: true,
          nameAr: true,
          logoUrl: true,
          idCardTemplates: {
            where: { isActive: true },
            orderBy: { id: "asc" },
            take: 1,
            select: { showArabicName: true, showWorkingShop: true, showJobTitle: true },
          },
        },
      },
    },
  },
} satisfies Prisma.EmployeeSelect;

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    const employees = await prisma.employee.findMany({
      where: { employmentStatus: "ACTIVE", approvalStatus: "APPROVED" },
      select: employeeSelect,
      orderBy: [{ empCode: "asc" }, { id: "asc" }],
    });
    return jsonResponse({ employees }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = bodyObject(await readJson(request));
    const mode = body.mode === "A4" || body.mode === "PVC" ? body.mode : null;
    const reason = body.reason === "ISSUE" || body.reason === "REPLACEMENT" ? body.reason : null;
    if (!Array.isArray(body.employeeIds) || body.employeeIds.length < 1 || body.employeeIds.length > 500 || !mode || !reason) {
      throw new ApiError(400, "INVALID_INPUT");
    }

    const employeeIds = body.employeeIds.map((value: unknown) =>
      typeof value === "string" ? parseId(value) : null);
    if (employeeIds.some((id) => id === null) || new Set(employeeIds.map(String)).size !== employeeIds.length) {
      throw new ApiError(400, "INVALID_INPUT");
    }
    const ids = employeeIds.filter((id): id is bigint => id !== null)
      .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);

    const cards = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`;
      const employees = await tx.employee.findMany({
        where: { id: { in: ids }, employmentStatus: "ACTIVE", approvalStatus: "APPROVED" },
        select: employeeSelect,
        orderBy: [{ empCode: "asc" }, { id: "asc" }],
      });
      if (employees.length !== ids.length) throw new ApiError(409, "EMPLOYEE_NOT_ELIGIBLE");

      const companyIds = [...new Set(employees.map((employee) => employee.shop.companyId))]
        .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
      const templates = new Map<string, { id: bigint; showArabicName: boolean; showWorkingShop: boolean; showJobTitle: boolean }>();
      for (const companyId of companyIds) {
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} FOR UPDATE`;
        let template = await tx.idCardTemplate.findFirst({
          where: { companyId, isActive: true },
          orderBy: { id: "asc" },
        });
        if (!template) {
          template = await tx.idCardTemplate.create({
            data: {
              companyId,
              templateName: "Employee ID card",
              orientation: "PORTRAIT",
              widthMm: 54,
              heightMm: 85.6,
              primaryColorHex: "#0B1F3A",
              qrFormat: "TEXT",
              showArabicName: true,
            },
          });
          await tx.auditLog.create({
            data: {
              userId: BigInt(user.id),
              tableName: "id_card_templates",
              recordId: template.id,
              action: "CREATE",
              newValuesJson: {
                companyId: companyId.toString(),
                orientation: template.orientation,
                widthMm: template.widthMm.toString(),
                heightMm: template.heightMm.toString(),
              },
            },
          });
        }
        if (!validIdCardTemplate(template)) throw new ApiError(409, "CARD_TEMPLATE_INVALID");
        templates.set(companyId.toString(), {
          id: template.id,
          showArabicName: template.showArabicName,
          showWorkingShop: template.showWorkingShop,
          showJobTitle: template.showJobTitle,
        });
      }

      const issued = employees.map((employee) => {
        const template = templates.get(employee.shop.companyId.toString());
        if (!template) throw new Error("Missing employee card template.");
        const serial = `ID-${randomUUID().replaceAll("-", "")}`;
        return { employee, serial, template };
      });
      const logs = await tx.employeeIdCardLog.createManyAndReturn({
        data: issued.map(({ employee, serial, template }) => ({
          empId: employee.id,
          templateId: template.id,
          cardSerialNo: serial,
          qrPayload: serial,
          printMode: mode,
          printReason: reason,
          printedBy: BigInt(user.id),
        })),
      });
      await tx.auditLog.createMany({
        data: logs.map((log) => ({
          userId: BigInt(user.id),
          tableName: "employee_id_card_logs",
          recordId: log.id,
          action: "CREATE",
          newValuesJson: {
            employeeId: log.empId.toString(),
            templateId: log.templateId.toString(),
            cardSerialNo: log.cardSerialNo,
            printMode: mode,
            printReason: reason,
          },
        })),
      });
      return issued.map(({ employee, serial, template }) => ({
        employee: {
          ...employee,
          shop: {
            ...employee.shop,
            company: {
              ...employee.shop.company,
              idCardTemplates: [template],
            },
          },
        },
        serial,
      }));
    }, { timeout: 60000 });

    return jsonResponse({ cards }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
