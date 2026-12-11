import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { createSession, validPassword, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || !("username" in body) || !("password" in body) ||
        typeof body.username !== "string" || typeof body.password !== "string" ||
        !body.username.trim() || body.username.length > 100 || !validPassword(body.password)) {
      throw new ApiError(400, "INVALID_INPUT");
    }
    const user = await prisma.user.findUnique({
      where: { username: body.username.trim() },
      select: { id: true, passwordHash: true, isActive: true, role: { select: { roleCode: true } } },
    });
    if (!user || !user.isActive ||
        (user.role.roleCode !== "FULL_ACCESS_ADMIN" && user.role.roleCode !== "SHOP_MANAGER") ||
        !(await verifyPassword(body.password, user.passwordHash))) {
      throw new ApiError(401, "INVALID_CREDENTIALS");
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await createSession(user);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
