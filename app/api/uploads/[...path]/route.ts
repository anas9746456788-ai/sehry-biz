import { connection } from "next/server";
import { apiError, ApiError } from "@/lib/api";
import { requireAdmin, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readImage } from "@/lib/storage";

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  await connection();
  try {
    const user = await requireAuth();
    const parts = (await context.params).path;
    if (parts[0] === "settlements") {
      await requireAdmin();
      const settlement = await prisma.channelSettlement.findFirst({
        where: { slipImageUrl: `/api/uploads/${parts.join("/")}` }, select: { id: true },
      });
      if (!settlement) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "deposits") {
      const deposit = await prisma.cashDeposit.findFirst({
        where: { slipImageUrl: `/api/uploads/${parts.join("/")}` }, select: { shopId: true },
      });
      if (!deposit) throw new ApiError(404, "NOT_FOUND");
      if (user.role !== "FULL_ACCESS_ADMIN" && !(await prisma.userShopAssignment.count({
        where: { userId: BigInt(user.id), shopId: deposit.shopId },
      }))) throw new ApiError(403, "ACCESS_DENIED");
    }
    if (parts[0] === "vehicles") {
      if (user.role !== "FULL_ACCESS_ADMIN") throw new ApiError(403, "ACCESS_DENIED");
      const url = `/api/uploads/${parts.join("/")}`;
      const vehicle = await prisma.vehicle.findFirst({ where: { OR: [
        { istimaraDocUrl: url }, { tameenDocUrl: url }, { fahasDocUrl: url }, { operatingCardDocUrl: url },
      ] }, select: { id: true } });
      if (!vehicle) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "shops" && user.role !== "FULL_ACCESS_ADMIN") {
      const shop = await prisma.shop.findFirst({
        where: { photoUrl: `/api/uploads/${parts.join("/")}`, userAssignments: { some: { userId: BigInt(user.id) } } },
        select: { id: true },
      });
      if (!shop) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "employees") {
      const url = `/api/uploads/${parts.join("/")}`;
      const employee = await prisma.employee.findFirst({
        where: {
          OR: [{ photoUrl: url }, { saudiIdImgUrl: url }, { baladiyaImgUrl: url }, { passportImgUrl: url }],
          ...(user.role === "SHOP_MANAGER" ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
        }, select: { id: true },
      });
      if (!employee) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "sales") {
      const sale = await prisma.dailyPosSale.findFirst({
        where: {
          zReportPdfUrl: `/api/uploads/${parts.join("/")}`,
          ...(user.role === "SHOP_MANAGER" ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
        },
        select: { id: true },
      });
      if (!sale) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "bills") {
      const bill = await prisma.purchaseBill.findFirst({
        where: { billPhotoUrl: `/api/uploads/${parts.join("/")}`,
          ...(user.role === "SHOP_MANAGER" ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}) },
        select: { id: true },
      });
      if (!bill) throw new ApiError(404, "NOT_FOUND");
    }
    if (parts[0] === "expenses") {
      const expense = await prisma.companyExpense.findFirst({
        where: { receiptUrl: `/api/uploads/${parts.join("/")}`,
          ...(user.role === "SHOP_MANAGER" ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}) },
        select: { id: true },
      });
      if (!expense) throw new ApiError(404, "NOT_FOUND");
    }
    const image = await readImage(parts);
    return new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": ["vehicles", "sales", "bills", "expenses"].includes(parts[0]) && parts[1]?.endsWith(".pdf") ? "application/pdf" : "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return apiError(new ApiError(404, "NOT_FOUND"));
    }
    return apiError(error);
  }
}
