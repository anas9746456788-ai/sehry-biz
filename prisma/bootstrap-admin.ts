import { Prisma, PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  const fullName = process.env.BOOTSTRAP_ADMIN_FULL_NAME?.trim();
  if (!username || username.length > 100 || !fullName || fullName.length > 150 ||
      !password || password.length < 14 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Provide a username, full name, and a 14-72 byte bootstrap password through environment variables.");
  }

  await prisma.$transaction(async (tx) => {
    const activeAdmins = await tx.user.count({ where: { isActive: true, role: { roleCode: "FULL_ACCESS_ADMIN" } } });
    if (activeAdmins) throw new Error("An active administrator already exists; use User Management instead.");
    const role = await tx.role.findUnique({ where: { roleCode: "FULL_ACCESS_ADMIN" }, select: { id: true } });
    if (!role) throw new Error("Run the production migrations and base seed before bootstrapping the administrator.");
    await tx.user.create({
      data: { username, fullName, passwordHash: await hash(password, 12), roleId: role.id },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  console.info("Initial production administrator created.");
}

main()
  .catch((error: unknown) => {
    console.error("Could not bootstrap the initial administrator:", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
