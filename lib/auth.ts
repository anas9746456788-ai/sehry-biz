import { createHmac, timingSafeEqual } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { jwtVerify, SignJWT, errors } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";

export const COOKIE_NAME = "shehry_session";
const SESSION_SECONDS = 60 * 60 * 8;
const MAX_ID = BigInt("9223372036854775807");

export type RoleCode = "FULL_ACCESS_ADMIN" | "SHOP_MANAGER";
export type SessionUser = {
  id: string;
  username: string;
  fullName: string;
  role: RoleCode;
  preferredLang: "en" | "ar";
};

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
    },
  });
  if (!user || !user.isActive ||
      (user.role.roleCode !== "FULL_ACCESS_ADMIN" && user.role.roleCode !== "SHOP_MANAGER")) return null;
  const expected = Buffer.from(passwordFingerprint(user.passwordHash), "hex");
  const actual = Buffer.from(payload.pwd, "hex");
  if (!timingSafeEqual(expected, actual)) return null;
  return {
    id: user.id.toString(),
    username: user.username,
    fullName: user.fullName,
    role: user.role.roleCode,
    preferredLang: user.preferredLang === "ar" ? "ar" : "en",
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

export async function getAuthorizedShopIds(userId: bigint): Promise<bigint[]> {
  const session = await requireAuth();
  if (session.role !== "FULL_ACCESS_ADMIN" && session.id !== userId.toString()) {
    throw new AuthError(403, "Access denied.");
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, role: { select: { roleCode: true } } },
  });
  if (!user?.isActive) return [];
  if (user.role.roleCode === "FULL_ACCESS_ADMIN") {
    return (await prisma.shop.findMany({ select: { id: true } })).map((shop) => shop.id);
  }
  if (user.role.roleCode !== "SHOP_MANAGER") return [];
  return (await prisma.userShopAssignment.findMany({
    where: { userId }, select: { shopId: true },
  })).map((assignment) => assignment.shopId);
}
