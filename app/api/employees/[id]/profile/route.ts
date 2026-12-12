import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { adminDossierSelect, employeeError } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { listTransfers } from "@/lib/transfers";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    await requireAdmin();
    const id = parseId((await params).id);
    if (!id) throw new ApiError(400, "INVALID_ID");
    const employee = await prisma.employee.findUnique({ where: { id }, select: adminDossierSelect });
    if (!employee) throw new ApiError(404, "NOT_FOUND");
    const history = await listTransfers(null, { employeeId: id });
    const grossSalary = employee.basicSalary.plus(employee.housingAllowance).plus(employee.transportAllowance).plus(employee.otherAllowances).toFixed(2);
    return jsonResponse({ employee: { ...employee, grossSalary }, history }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
