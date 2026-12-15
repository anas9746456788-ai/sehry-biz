import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { dashboardDates } from "@/lib/dashboard";
import { parseDate } from "@/lib/transfers";
import { formatSaudiPlateStorage, plateFromValues } from "@/lib/saudi-plate";

export const vehicleSelect = {
  id: true, vehicleCode: true, companyId: true, shopId: true, driverEmpId: true, numberPlateEn: true, numberPlateAr: true,
  istimaraDocUrl: true, istimaraExp: true, tameenDocUrl: true, tameenExp: true,
  fahasDocUrl: true, fahasExp: true, operatingCardDocUrl: true, operatingCardExp: true, status: true, createdAt: true,
  company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
  shop: { select: { id: true, shopCode: true, nameEn: true, nameAr: true } },
  driver: { select: { id: true, empCode: true, nameEn: true, nameAr: true, nationalIdNo: true, saudiIdExp: true, employmentStatus: true } },
} satisfies Prisma.VehicleSelect;
export type VehicleRecord = Prisma.VehicleGetPayload<{ select: typeof vehicleSelect }>;
export function iqamaStatus(driver: VehicleRecord["driver"], now = new Date()) {
  if (!driver?.nationalIdNo || !driver.saudiIdExp) return "MISSING" as const;
  const today = dashboardDates(now).today.getTime();
  const days = Math.round((driver.saudiIdExp.getTime() - today) / 86400000);
  return days < 0 ? "EXPIRED" as const : days <= 15 ? "EXPIRING_SOON" as const : "VALID" as const;
}
export function vehicleResult(vehicle: VehicleRecord) {
  const driverIqamaWarning = vehicle.driver ? iqamaStatus(vehicle.driver) : null;
  return { ...vehicle, driverIqamaWarning };
}
export function parseVehicleInput(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const value = body as Record<string, unknown>;
  function id(key: string, required = false) {
    const raw = value[key];
    if ((raw === "" || raw === null || raw === undefined) && !required) return null;
    const result = typeof raw === "string" ? parseId(raw) : null;
    if (!result) throw new ApiError(400, "INVALID_REFERENCE");
    return result;
  }
  function text(key: string, max: number) {
    const raw = value[key];
    if (typeof raw !== "string" || !raw.trim() || raw.trim().length > max) throw new ApiError(400, "INVALID_INPUT");
    return raw.trim();
  }
  const companyId = id("companyId", true);
  if (!companyId) throw new ApiError(400, "INVALID_REFERENCE");
  const status = text("status", 20);
  if (!["ACTIVE", "MAINTENANCE", "INACTIVE"].includes(status)) throw new ApiError(400, "INVALID_INPUT");
  const numberPlateEn = text("numberPlateEn", 40);
  const numberPlateAr = text("numberPlateAr", 40);
  const plate = plateFromValues(numberPlateEn, numberPlateAr);
  const normalized = plate ? formatSaudiPlateStorage(plate.digits, plate.englishLetters) : null;
  return { companyId, shopId: id("shopId"), driverEmpId: id("driverEmpId"),
    numberPlateEn: normalized?.english ?? numberPlateEn, numberPlateAr: normalized?.arabic ?? numberPlateAr,
    status, istimaraExp: parseDate(value.istimaraExp), tameenExp: parseDate(value.tameenExp),
    fahasExp: parseDate(value.fahasExp), operatingCardExp: parseDate(value.operatingCardExp) };
}
export async function validateVehicleReferences(tx: Prisma.TransactionClient, input: ReturnType<typeof parseVehicleInput>) {
  const company = await tx.company.findUnique({ where: { id: input.companyId }, select: { companySlot: true } });
  if (!company || ![1, 2].includes(company.companySlot)) throw new ApiError(400, "INVALID_REFERENCE");
  if (input.shopId) {
    const shop = await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true } });
    if (!shop || shop.companyId !== input.companyId) throw new ApiError(400, "INVALID_REFERENCE");
  }
  if (input.driverEmpId) {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${input.driverEmpId} FOR SHARE`;
    const driver = await tx.employee.findUnique({ where: { id: input.driverEmpId }, select: { employmentStatus: true } });
    if (!driver || driver.employmentStatus !== "ACTIVE") throw new ApiError(400, "INVALID_DRIVER");
  }
}
export async function nextVehicleCode(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`LOCK TABLE "vehicles" IN SHARE ROW EXCLUSIVE MODE`;
  return previewVehicleCode(tx);
}
export async function previewVehicleCode(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ max_code: string }[]>`SELECT COALESCE(MAX(SUBSTRING("vehicle_code" FROM 5)::bigint), 0)::text AS max_code
    FROM "vehicles" WHERE "vehicle_code" ~ '^VEH-[0-9]{4,16}$'`;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("9999999999999999")) throw new ApiError(409, "VEH_CODE_EXHAUSTED");
  return `VEH-${next.toString().padStart(4, "0")}`;
}
export function vehicleError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "DUPLICATE_VEHICLE" }, { status: 409 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") return Response.json({ error: "INVALID_REFERENCE" }, { status: 400 });
  return apiError(error);
}
