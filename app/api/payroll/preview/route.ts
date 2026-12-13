import { Prisma } from "@prisma/client";
import { apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { buildPayrollPreview, parsePayrollPreview, payrollPreviewFingerprint } from "@/lib/payroll-preview";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const input = parsePayrollPreview(await readJson(request));
    assertCompanyAccess(user, input.companyId);
    const result = await prisma.$transaction((tx) => buildPayrollPreview(tx, input), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse({ ...result, previewFingerprint: payrollPreviewFingerprint(input, result) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
