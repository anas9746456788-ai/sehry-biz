import { Prisma } from "@prisma/client";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { employeeError, salarySelect } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

type Action = "approve" | "reject" | "salary";
type Context = { params: Promise<{ id: string }> };
type Salary = { basicSalary: Prisma.Decimal; housingAllowance: Prisma.Decimal; transportAllowance: Prisma.Decimal; otherAllowances: Prisma.Decimal; gosiApplicable: boolean };

function parseSalary(body: Record<string, unknown>): Salary {
  function amount(key: string) {
    const raw = body[key];
    if ((typeof raw !== "string" && typeof raw !== "number") ||
      !/^\d{1,13}(?:\.\d{1,2})?$/.test(String(raw))) throw new ApiError(400, "INVALID_SALARY");
    return new Prisma.Decimal(String(raw));
  }
  if (typeof body.gosiApplicable !== "boolean") throw new ApiError(400, "INVALID_SALARY");
  return { basicSalary: amount("basicSalary"), housingAllowance: amount("housingAllowance"),
    transportAllowance: amount("transportAllowance"), otherAllowances: amount("otherAllowances"), gosiApplicable: body.gosiApplicable };
}

function salarySnapshot(salary: Salary) {
  return { basicSalary: salary.basicSalary.toFixed(2), housingAllowance: salary.housingAllowance.toFixed(2),
    transportAllowance: salary.transportAllowance.toFixed(2), otherAllowances: salary.otherAllowances.toFixed(2),
    gosiApplicable: salary.gosiApplicable };
}

export async function changeEmployeeApproval(request: Request, context: Context, action: Action) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(400, "INVALID_ID");
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const data = body as Record<string, unknown>;
    const salary = action === "reject" ? null : parseSalary(data);
    const reason = action === "reject" && typeof data.rejectionReason === "string" ? data.rejectionReason.trim() : "";
    if (action === "reject" && (!reason || reason.length > 5000)) throw new ApiError(400, "INVALID_REJECTION_REASON");
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const current = await tx.employee.findUnique({ where: { id }, select: { id: true, approvalStatus: true, rejectionReason: true,
        approvedBy: true, approvedAt: true, ...salarySelect } });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      if (current.approvalStatus !== (action === "salary" ? "APPROVED" : "PENDING_ADMIN_APPROVAL")) {
        throw new ApiError(409, "INVALID_APPROVAL_STATE");
      }
      const updated = await tx.employee.update({ where: { id }, data: action === "reject"
        ? { approvalStatus: "REJECTED", rejectionReason: reason, approvedBy: BigInt(user.id), approvedAt: new Date() }
        : action === "approve"
          ? { ...salary!, approvalStatus: "APPROVED", rejectionReason: null, approvedBy: BigInt(user.id), approvedAt: new Date() }
          : salary!,
        select: { id: true, approvalStatus: true, rejectionReason: true, approvedBy: true, approvedAt: true, ...salarySelect } });
      const snapshot = (value: typeof current) => ({
        approvalStatus: value.approvalStatus, rejectionReason: value.rejectionReason,
        approvedBy: value.approvedBy?.toString() ?? null, approvedAt: value.approvedAt?.toISOString() ?? null,
        ...salarySnapshot(value),
      });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "employees", recordId: id,
        action: action === "approve" ? "EMPLOYEE_APPROVED" : action === "reject" ? "EMPLOYEE_REJECTED" : "SALARY_UPDATED",
        oldValuesJson: snapshot(current), newValuesJson: snapshot(updated) } });
      return updated;
    });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
