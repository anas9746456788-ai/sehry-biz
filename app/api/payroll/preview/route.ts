import { Prisma } from "@prisma/client";
import { apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { buildPayrollPreview, parsePayrollPreview, payrollPreviewFingerprint } from "@/lib/payroll-preview";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const input = parsePayrollPreview(await readJson(request));
    const result = await prisma.$transaction((tx) => buildPayrollPreview(tx, input), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse({ ...result, previewFingerprint: payrollPreviewFingerprint(input, result) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
