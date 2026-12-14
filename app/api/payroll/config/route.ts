import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAdmin();
    const companyIdParam = new URL(request.url).searchParams.get("companyId");
    if (!companyIdParam || !/^[1-9]\d*$/.test(companyIdParam)) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(companyIdParam);
    assertCompanyAccess(user, companyId);
    const row = await prisma.companyPayrollConfig.findUnique({ where: { companyId } });
    return jsonResponse(row ?? {
      companyId: companyId.toString(),
      saudiEmployeeGosiRate: "9.75", saudiEmployerGosiRate: "11.75", nonSaudiEmployerGosiRate: "2.00",
      gosiWageCap: "45000.00", defaultWpsBankFormat: "MUDAD_STANDARD", wpsEstablishmentId: null, wpsPayerIban: null,
    });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    if (typeof b.companyId !== "string" || !/^[1-9]\d*$/.test(b.companyId)) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(b.companyId);
    assertCompanyAccess(user, companyId);
    const parseRate = (value: unknown, field: string) => {
      if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, `INVALID_${field}`);
      const decimal = new Prisma.Decimal(value);
      if (!decimal.isFinite() || decimal.isNegative() || decimal.gt(100)) throw new ApiError(400, `INVALID_${field}`);
      return decimal;
    };
    const saudiEmployee = parseRate(b.saudiEmployeeGosiRate ?? "9.75", "GOSI_RATE");
    const saudiEmployer = parseRate(b.saudiEmployerGosiRate ?? "11.75", "GOSI_RATE");
    const nonSaudiEmployer = parseRate(b.nonSaudiEmployerGosiRate ?? "2.00", "GOSI_RATE");
    const capValue = b.gosiWageCap ?? "45000";
    if (typeof capValue !== "string" && typeof capValue !== "number") throw new ApiError(400, "INVALID_GOSI_CAP");
    const cap = new Prisma.Decimal(capValue);
    if (!cap.isFinite() || cap.isNegative()) throw new ApiError(400, "INVALID_GOSI_CAP");
    const format = typeof b.defaultWpsBankFormat === "string" &&
      ["MUDAD_STANDARD","AL_RAJHI","SNB_ALAHLI","RIYAD_BANK","ALINMA"].includes(b.defaultWpsBankFormat)
      ? b.defaultWpsBankFormat as "MUDAD_STANDARD"|"AL_RAJHI"|"SNB_ALAHLI"|"RIYAD_BANK"|"ALINMA" : "MUDAD_STANDARD";
    const iban = typeof b.wpsPayerIban === "string" && b.wpsPayerIban.trim()
      ? b.wpsPayerIban.trim().toUpperCase() : null;
    if (iban && !/^SA[0-9A-Z]{22}$/.test(iban)) throw new ApiError(400, "INVALID_IBAN");
    const row = await prisma.$transaction(async (tx) => {
      const config = await tx.companyPayrollConfig.upsert({
        where: { companyId },
        update: { saudiEmployeeGosiRate: saudiEmployee, saudiEmployerGosiRate: saudiEmployer,
          nonSaudiEmployerGosiRate: nonSaudiEmployer, gosiWageCap: cap, defaultWpsBankFormat: format,
          wpsEstablishmentId: typeof b.wpsEstablishmentId === "string" ? b.wpsEstablishmentId.trim().slice(0,30) || null : null,
          wpsPayerIban: iban },
        create: { companyId, saudiEmployeeGosiRate: saudiEmployee, saudiEmployerGosiRate: saudiEmployer,
          nonSaudiEmployerGosiRate: nonSaudiEmployer, gosiWageCap: cap, defaultWpsBankFormat: format,
          wpsEstablishmentId: typeof b.wpsEstablishmentId === "string" ? b.wpsEstablishmentId.trim().slice(0,30) || null : null,
          wpsPayerIban: iban },
      });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "company_payroll_configs", recordId: config.id,
        action: "PAYROLL_CFG_SAVE", newValuesJson: { companyId: companyId.toString(), defaultWpsBankFormat: format } } });
      return config;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
import { connection } from "next/server";
