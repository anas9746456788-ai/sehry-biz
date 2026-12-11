import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { cardTypes } from "@/lib/lookup-types";
import type { LookupType, WritableLookupType } from "@/lib/lookup-types";
import { prisma } from "@/lib/prisma";
import { serializeForJson } from "@/lib/serialize";

type NamedInput = { nameEn: string; nameAr: string; isActive: boolean };
type LookupInput =
  | { type: "shop-categories" | "job-positions" | "departments"; data: NamedInput }
  | { type: "expense-categories"; data: NamedInput & { coaAccountId: bigint } }
  | { type: "banks"; data: { nameEn: string; nameAr: string; wpsBankCode: string | null } }
  | { type: "nationalities"; data: { nameEn: string; nameAr: string; isoCode: string | null } }
  | { type: "card-mdr-rates"; data: { companyId: bigint; cardType: string; defaultRatePct: Prisma.Decimal; vatPct: Prisma.Decimal; effectiveFrom: Date } };

function object(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  return body as Record<string, unknown>;
}

export function parseLookupInput(type: WritableLookupType, body: unknown): LookupInput {
  const value = object(body);
  function required(key: string, max: number): string {
    const field = value[key];
    if (typeof field !== "string" || !field.trim() || field.trim().length > max) throw new ApiError(400, "INVALID_INPUT");
    return field.trim();
  }
  function optional(key: string, max: number): string | null {
    const field = value[key];
    if (field === undefined || field === null || field === "") return null;
    if (typeof field !== "string" || field.trim().length > max) throw new ApiError(400, "INVALID_INPUT");
    return field.trim() || null;
  }
  function id(key: string): bigint {
    const field = value[key];
    const result = typeof field === "string" ? parseId(field) : null;
    if (!result) throw new ApiError(400, "INVALID_REFERENCE");
    return result;
  }
  if (type === "card-mdr-rates") {
    const cardType = required("cardType", 20);
    if (!cardTypes.some((item) => item === cardType)) throw new ApiError(400, "INVALID_CARD_TYPE");
    const percent = (key: string, digits: number, fallback?: string) => {
      const field = value[key] ?? fallback;
      if ((typeof field !== "string" && typeof field !== "number") ||
          !new RegExp(`^\\d{1,3}(?:\\.\\d{1,${digits}})?$`).test(String(field))) {
        throw new ApiError(400, "INVALID_PERCENT");
      }
      const result = new Prisma.Decimal(String(field));
      if (result.greaterThan(100)) throw new ApiError(400, "INVALID_PERCENT");
      return result;
    };
    const date = required("effectiveFrom", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "INVALID_DATE");
    const effectiveFrom = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(effectiveFrom.getTime()) || effectiveFrom.toISOString().slice(0, 10) !== date) {
      throw new ApiError(400, "INVALID_DATE");
    }
    return { type, data: {
      companyId: id("companyId"), cardType, defaultRatePct: percent("defaultRatePct", 3),
      vatPct: percent("vatPct", 2, "15.00"), effectiveFrom,
    } };
  }
  const max = type === "banks" ? 150 : type === "expense-categories" ? 120 : 100;
  const nameEn = required("nameEn", max);
  const nameAr = required("nameAr", max);
  if (type === "banks") return { type, data: { nameEn, nameAr, wpsBankCode: optional("wpsBankCode", 20) } };
  if (type === "nationalities") return { type, data: { nameEn, nameAr, isoCode: optional("isoCode", 5) } };
  if (value.isActive !== undefined && typeof value.isActive !== "boolean") throw new ApiError(400, "INVALID_INPUT");
  const named = { nameEn, nameAr, isActive: value.isActive !== false };
  if (type === "expense-categories") return { type, data: { ...named, coaAccountId: id("coaAccountId") } };
  return { type, data: named };
}

const coaSelect = { id: true, accountCode: true, nameEn: true, nameAr: true } as const;
const companySelect = { id: true, companySlot: true, nameEn: true, nameAr: true } as const;

export async function listLookups(type: LookupType) {
  switch (type) {
    case "shop-categories": return prisma.shopCategory.findMany({ orderBy: { nameEn: "asc" } });
    case "expense-categories": return prisma.expenseCategory.findMany({ include: { coaAccount: { select: coaSelect } }, orderBy: { nameEn: "asc" } });
    case "job-positions": return prisma.jobPosition.findMany({ orderBy: { nameEn: "asc" } });
    case "departments": return prisma.department.findMany({ orderBy: { nameEn: "asc" } });
    case "banks": return prisma.bank.findMany({ orderBy: { nameEn: "asc" } });
    case "nationalities": return prisma.nationality.findMany({ orderBy: { nameEn: "asc" } });
    case "card-mdr-rates": return prisma.cardMdrRate.findMany({ include: { company: { select: companySelect } }, orderBy: [{ companyId: "asc" }, { effectiveFrom: "desc" }] });
    case "chart-of-accounts": return prisma.chartOfAccount.findMany({ select: { ...coaSelect, accountType: true, isSystemAccount: true, isActive: true }, orderBy: { accountCode: "asc" } });
  }
}

export async function findLookup(type: LookupType, id: bigint, db: Prisma.TransactionClient = prisma) {
  switch (type) {
    case "shop-categories": return db.shopCategory.findUnique({ where: { id } });
    case "expense-categories": return db.expenseCategory.findUnique({ where: { id }, include: { coaAccount: { select: coaSelect } } });
    case "job-positions": return db.jobPosition.findUnique({ where: { id } });
    case "departments": return db.department.findUnique({ where: { id } });
    case "banks": return db.bank.findUnique({ where: { id } });
    case "nationalities": return db.nationality.findUnique({ where: { id } });
    case "card-mdr-rates": return db.cardMdrRate.findUnique({ where: { id }, include: { company: { select: companySelect } } });
    case "chart-of-accounts": return db.chartOfAccount.findUnique({ where: { id }, select: { ...coaSelect, accountType: true, isSystemAccount: true, isActive: true } });
  }
}

async function validateReferences(tx: Prisma.TransactionClient, input: LookupInput) {
  if (input.type === "expense-categories") {
    if (!await tx.chartOfAccount.findUnique({ where: { id: input.data.coaAccountId }, select: { id: true } })) {
      throw new ApiError(400, "INVALID_REFERENCE");
    }
  }
  if (input.type === "card-mdr-rates") {
    if (!await tx.company.findUnique({ where: { id: input.data.companyId }, select: { id: true } })) {
      throw new ApiError(400, "INVALID_REFERENCE");
    }
  }
}

async function writeLookup(tx: Prisma.TransactionClient, input: LookupInput, id?: bigint) {
  await validateReferences(tx, input);
  switch (input.type) {
    case "shop-categories": return id ? tx.shopCategory.update({ where: { id }, data: input.data }) : tx.shopCategory.create({ data: input.data });
    case "expense-categories": return id ? tx.expenseCategory.update({ where: { id }, data: input.data }) : tx.expenseCategory.create({ data: input.data });
    case "job-positions": return id ? tx.jobPosition.update({ where: { id }, data: input.data }) : tx.jobPosition.create({ data: input.data });
    case "departments": return id ? tx.department.update({ where: { id }, data: input.data }) : tx.department.create({ data: input.data });
    case "banks": return id ? tx.bank.update({ where: { id }, data: input.data }) : tx.bank.create({ data: input.data });
    case "nationalities": return id ? tx.nationality.update({ where: { id }, data: input.data }) : tx.nationality.create({ data: input.data });
    case "card-mdr-rates": return id ? tx.cardMdrRate.update({ where: { id }, data: input.data }) : tx.cardMdrRate.create({ data: input.data });
  }
}

export async function saveLookup(input: LookupInput) {
  return prisma.$transaction((tx) => writeLookup(tx, input), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function updateLookup(type: WritableLookupType, id: bigint, patch: unknown) {
  const changes = object(patch);
  return prisma.$transaction(async (tx) => {
    const existing = await findLookup(type, id, tx);
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    const previous: Record<string, unknown> = serializeForJson(existing);
    if (type === "card-mdr-rates" && typeof previous.effectiveFrom === "string") {
      previous.effectiveFrom = previous.effectiveFrom.slice(0, 10);
    }
    return writeLookup(tx, parseLookupInput(type, { ...previous, ...changes }), id);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function deleteLookup(type: WritableLookupType, id: bigint) {
  return prisma.$transaction(async (tx) => {
    if (type === "departments" || type === "banks") {
      await tx.$executeRaw`LOCK TABLE "employees" IN SHARE MODE`;
      if (type === "banks") await tx.$executeRaw`LOCK TABLE "partners" IN SHARE MODE`;
      const employees = await tx.employee.count({ where: type === "banks" ? { bankId: id } : { departmentId: id } });
      const partners = type === "banks" ? await tx.partner.count({ where: { bankId: id } }) : 0;
      if (employees || partners) throw new ApiError(409, "LOOKUP_IN_USE");
    }
    switch (type) {
      case "shop-categories": return tx.shopCategory.delete({ where: { id } });
      case "expense-categories": return tx.expenseCategory.delete({ where: { id } });
      case "job-positions": return tx.jobPosition.delete({ where: { id } });
      case "departments": return tx.department.delete({ where: { id } });
      case "banks": return tx.bank.delete({ where: { id } });
      case "nationalities": return tx.nationality.delete({ where: { id } });
      case "card-mdr-rates": return tx.cardMdrRate.delete({ where: { id } });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export function lookupError(error: unknown): Response {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return conflict("DUPLICATE_LOOKUP");
    if (error.code === "P2003") return conflict("LOOKUP_IN_USE");
  }
  if (error instanceof ApiError && error.code === "LOOKUP_IN_USE") return conflict(error.code);
  return apiError(error);
}

function conflict(code: "DUPLICATE_LOOKUP" | "LOOKUP_IN_USE"): Response {
  const message = code === "DUPLICATE_LOOKUP"
    ? { en: "A record with this unique value already exists.", ar: "يوجد سجل بهذه القيمة الفريدة بالفعل." }
    : { en: "This record is referenced and cannot be deleted.", ar: "هذا السجل مستخدم ولا يمكن حذفه." };
  return Response.json({ error: code, message }, { status: 409 });
}
