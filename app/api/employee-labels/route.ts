import { Prisma, type LabelPrintTemplate } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { validLabelOffset } from "@/lib/employee-labels";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";

const templateCode = "A4_33_70x25_4MM";

function assertGeometry(template: LabelPrintTemplate | null): asserts template is LabelPrintTemplate {
  if (!template || template.colsCount !== 3 || template.rowsCount !== 11 ||
    !template.pageWidthMm.equals(210) || !template.pageHeightMm.equals(297) ||
    !template.labelWidthMm.equals(70) || !template.labelHeightMm.equals("25.4") ||
    !template.marginTopMm.equals("8.8") || !template.marginBottomMm.equals("8.8") ||
    !template.marginLeftMm.isZero() || !template.gapHorizontalMm.isZero() || !template.gapVerticalMm.isZero()) {
    throw new ApiError(409, "LABEL_TEMPLATE_INVALID");
  }
}

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    const [template, employees] = await prisma.$transaction([
      prisma.labelPrintTemplate.findUnique({ where: { templateCode } }),
      prisma.employee.findMany({ select: { id: true, empCode: true, nameEn: true, nameAr: true,
        employmentStatus: true, approvalStatus: true, jobPosition: { select: { nameEn: true, nameAr: true } },
        shop: { select: { nameEn: true, nameAr: true, company: { select: { companySlot: true, nameEn: true, nameAr: true } } } } },
      orderBy: [{ empCode: "asc" }, { id: "asc" }] }),
    ]);
    assertGeometry(template);
    return jsonResponse({ calibration: { x: template.offsetXMm, y: template.offsetYMm }, employees },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = bodyObject(await readJson(request));
    if (typeof body.x !== "string" || typeof body.y !== "string" || !validLabelOffset(body.x) || !validLabelOffset(body.y)) {
      throw new ApiError(400, "INVALID_CALIBRATION");
    }
    const x = new Prisma.Decimal(body.x), y = new Prisma.Decimal(body.y);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM label_print_templates WHERE template_code = ${templateCode} FOR UPDATE`;
      const current = await tx.labelPrintTemplate.findUnique({ where: { templateCode } });
      assertGeometry(current);
      const updated = await tx.labelPrintTemplate.update({ where: { id: current.id }, data: { offsetXMm: x, offsetYMm: y } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "label_print_templates", recordId: current.id, action: "UPDATE",
        oldValuesJson: { x: current.offsetXMm.toFixed(2), y: current.offsetYMm.toFixed(2) },
        newValuesJson: { x: updated.offsetXMm.toFixed(2), y: updated.offsetYMm.toFixed(2) } } });
      return { x: updated.offsetXMm, y: updated.offsetYMm };
    });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
