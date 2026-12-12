import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { previewVehicleCode, vehicleError } from "@/lib/vehicles";

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    return Response.json({ code: await previewVehicleCode(prisma) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return vehicleError(error); }
}
