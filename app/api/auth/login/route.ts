import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { createSession, validPassword, verifyPassword } from "@/lib/auth";
import { clearLoginFailures, loginRetryAfter, recordLoginFailure } from "@/lib/login-rate-limit";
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
    const username = body.username.trim();
    const retryAfter = loginRetryAfter(request, username);
    if (retryAfter) return rateLimited(retryAfter);
    const user = await prisma.user.findUnique({
      where: { username },
      select: { id: true, passwordHash: true, isActive: true, role: { select: { roleCode: true } } },
    });
    if (!user || !user.isActive ||
        (user.role.roleCode !== "FULL_ACCESS_ADMIN" && user.role.roleCode !== "SHOP_MANAGER") ||
        !(await verifyPassword(body.password, user.passwordHash))) {
      const blockedFor = recordLoginFailure(request, username);
      if (blockedFor) return rateLimited(blockedFor);
      throw new ApiError(401, "INVALID_CREDENTIALS");
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await createSession(user);
    clearLoginFailures(request, username);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

function rateLimited(seconds: number): Response {
  return Response.json({ error: "TOO_MANY_ATTEMPTS" }, {
    status: 429,
    headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" },
  });
}
