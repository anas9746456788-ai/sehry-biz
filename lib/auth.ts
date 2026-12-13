import { createHmac, timingSafeEqual } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { jwtVerify, SignJWT, errors } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";

export const COOKIE_NAME = "shehry_session";
const SESSION_SECONDS = 60 * 60 * 8;
const MAX_ID = BigInt("9223372036854775807");

export type RoleCode = "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
export type SessionUser = {
  id: string;
  username: string;
  fullName: string;
  role: RoleCode;
  preferredLang: "en" | "ar";
  /** Accountant single-company scope; null means all companies. */
  companyScopeId: string | null;
  companyScopeSlot: number | null;
};

const ROLE_CODES: readonly string[] = ["FULL_ACCESS_ADMIN", "ACCOUNTANT", "SHOP_MANAGER"];
export function isRoleCode(value: string): value is RoleCode {
  return ROLE_CODES.includes(value);
}

export class AuthError extends Error {
  constructor(public status: 401 | 403, message: string) {
    super(message);
  }
}

function secret(): Uint8Array {
  const value = process.env.AUTH_SECRET;
  if (!value && process.env.NODE_ENV !== "production") {
    return new TextEncoder().encode("shehry-biz-local-development-only-secret");
  }
  if (!value || Buffer.byteLength(value, "utf8") < 32) {
    throw new Error("AUTH_SECRET must contain at least 32 bytes in production.");
  }
  return new TextEncoder().encode(value);
}

function passwordFingerprint(passwordHash: string): string {
  return createHmac("sha256", secret()).update(passwordHash).digest("hex");
}

export function parseId(value: string): bigint | null {
  if (!/^[1-9]\d{0,18}$/.test(value)) return null;
  const id = BigInt(value);
  return id <= MAX_ID ? id : null;
}

export function validPassword(password: string): boolean {
  return password.length >= 8 && Buffer.byteLength(password, "utf8") <= 72;
}

export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new Error("Password must be at least 8 characters and at most 72 UTF-8 bytes.");
  return hash(password, 12);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  if (!validPassword(password)) return false;
  return compare(password, passwordHash);
}

export async function createSession(user: { id: bigint; passwordHash: string }): Promise<void> {
  const token = await new SignJWT({ pwd: passwordFingerprint(user.passwordHash) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id.toString())
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(secret());
  (await cookies()).set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).set(COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  return getSessionFromToken(token);
}

export async function getSessionFromToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;

  let payload;
  try {
    ({ payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] }));
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
  const id = typeof payload.sub === "string" ? parseId(payload.sub) : null;
  if (!id || typeof payload.pwd !== "string" || !/^[a-f0-9]{64}$/.test(payload.pwd)) return null;
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true, username: true, fullName: true, preferredLang: true,
      isActive: true, passwordHash: true, role: { select: { roleCode: true } },
      allowedCompanyId: true, allowedCompany: { select: { companySlot: true } },
    },
  });
  if (!user || !user.isActive || !isRoleCode(user.role.roleCode)) return null;
  const expected = Buffer.from(passwordFingerprint(user.passwordHash), "hex");
  const actual = Buffer.from(payload.pwd, "hex");
  if (!timingSafeEqual(expected, actual)) return null;
  const scoped = user.role.roleCode === "ACCOUNTANT" && user.allowedCompanyId !== null;
  return {
    id: user.id.toString(),
    username: user.username,
    fullName: user.fullName,
    role: user.role.roleCode,
    preferredLang: user.preferredLang === "ar" ? "ar" : "en",
    companyScopeId: scoped ? user.allowedCompanyId!.toString() : null,
    companyScopeSlot: scoped ? user.allowedCompany?.companySlot ?? null : null,
  };
}

export async function requireAuth(): Promise<SessionUser> {
  const user = await getCurrentSession();
  if (!user) throw new AuthError(401, "Authentication required.");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireAuth();
  if (user.role !== "FULL_ACCESS_ADMIN") throw new AuthError(403, "Administrator access required.");
  return user;
}

export function isFinanceRole(role: RoleCode): boolean {
  return role === "FULL_ACCESS_ADMIN" || role === "ACCOUNTANT";
}

/** ADMIN and ACCOUNTANT; SHOP_MANAGER is always rejected with 403. */
export async function requireFinanceAccess(): Promise<SessionUser> {
  const user = await requireAuth();
  if (!isFinanceRole(user.role)) throw new AuthError(403, "Finance access required.");
  return user;
}

/** Company the user is restricted to, or null when the user may see every company. */
export function scopedCompanyId(user: SessionUser): bigint | null {
  return user.role === "ACCOUNTANT" && user.companyScopeId ? BigInt(user.companyScopeId) : null;
}

/** Applies the server-side company scope to an optional client-requested company filter. */
export function enforceCompanyId(user: SessionUser, requested?: bigint | null): bigint | undefined {
  const scoped = scopedCompanyId(user);
  if (scoped === null) return requested ?? undefined;
  if (requested && requested !== scoped) throw new AuthError(403, "Access denied.");
  return scoped;
}

export function assertCompanyAccess(user: SessionUser, companyId: bigint | null | undefined): void {
  const scoped = scopedCompanyId(user);
  if (scoped !== null && companyId !== scoped) throw new AuthError(403, "Access denied.");
}

/** Maps a company-switcher scope (all/slot1/slot2) onto the user's allowed company. */
export function enforceSlotScope<T extends string>(user: SessionUser, scope: T): T | "slot1" | "slot2" {
  if (!scopedCompanyId(user)) return scope;
  const own = user.companyScopeSlot === 2 ? "slot2" : "slot1";
  if (scope !== "all" && scope !== own) throw new AuthError(403, "Access denied.");
  return own;
}

/** Numeric-slot variant of enforceSlotScope (null = all companies). */
export function enforceSlotNumber(user: SessionUser, slot: number | null): number | null {
  if (!scopedCompanyId(user)) return slot;
  const own = user.companyScopeSlot === 2 ? 2 : 1;
  if (slot !== null && slot !== own) throw new AuthError(403, "Access denied.");
  return own;
}

export async function assertShopAccess(user: SessionUser, shopId: bigint | null | undefined): Promise<void> {
  const scoped = scopedCompanyId(user);
  if (scoped === null || !shopId) return;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
  if (!shop || shop.companyId !== scoped) throw new AuthError(403, "Access denied.");
}

/** Prisma `where` fragment limiting company-owned rows to the user's scope. */
export function companyScopeWhere(user: SessionUser): { companyId?: bigint } {
  const scoped = scopedCompanyId(user);
  return scoped === null ? {} : { companyId: scoped };
}

/** Hides companies outside the user's scope from switcher/letterhead lists. */
export function visibleCompanies<T extends { id?: bigint | string; companySlot?: number }>(user: SessionUser, companies: T[]): T[] {
  const scoped = scopedCompanyId(user);
  if (scoped === null) return companies;
  return companies.filter((company) => company.id !== undefined
    ? company.id.toString() === scoped.toString()
    : company.companySlot === user.companyScopeSlot);
}

/** Accountants have read-only access to HR master data; block their mutations. */
export function rejectAccountant(user: SessionUser): void {
  if (user.role === "ACCOUNTANT") throw new AuthError(403, "Access denied.");
}

/** Shop restriction list for managers and single-company accountants; null = unrestricted. */
export async function restrictedShopIds(user: SessionUser): Promise<bigint[] | null> {
  return user.role === "SHOP_MANAGER" || scopedCompanyId(user) ? getAuthorizedShopIds(BigInt(user.id)) : null;
}

export async function getAuthorizedShopIds(userId: bigint): Promise<bigint[]> {
  const session = await requireAuth();
  if (session.role !== "FULL_ACCESS_ADMIN" && session.id !== userId.toString()) {
    throw new AuthError(403, "Access denied.");
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, allowedCompanyId: true, role: { select: { roleCode: true } } },
  });
  if (!user?.isActive) return [];
  if (user.role.roleCode === "FULL_ACCESS_ADMIN") {
    return (await prisma.shop.findMany({ select: { id: true } })).map((shop) => shop.id);
  }
  if (user.role.roleCode === "ACCOUNTANT") {
    return (await prisma.shop.findMany({
      where: user.allowedCompanyId === null ? {} : { companyId: user.allowedCompanyId }, select: { id: true },
    })).map((shop) => shop.id);
  }
  if (user.role.roleCode !== "SHOP_MANAGER") return [];
  return (await prisma.userShopAssignment.findMany({
    where: { userId }, select: { shopId: true },
  })).map((assignment) => assignment.shopId);
}
