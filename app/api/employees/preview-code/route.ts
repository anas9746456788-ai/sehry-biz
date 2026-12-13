import { connection } from "next/server";
import { rejectAccountant, requireAuth } from "@/lib/auth";
import { employeeError, previewEmployeeCode } from "@/lib/employees";
import { prisma } from "@/lib/prisma";

export async function GET() {
  await connection();
  try {
    rejectAccountant(await requireAuth());
    return Response.json({ code: await previewEmployeeCode(prisma) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
