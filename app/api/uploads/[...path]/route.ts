import { connection } from "next/server";
import { apiError, ApiError } from "@/lib/api";
import { isFinanceRole, requireAuth, requireFinanceAccess, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readImage } from "@/lib/storage";
import { assertDownloadCompanyScope, parseDownloadPath, PDF_FOLDERS } from "@/lib/upload-paths";

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  await connection();
  try {
    const user = await requireAuth();
    const parts = (await context.params).path;
    // Explicit allowlist: unknown folders and malformed paths fail closed.
    const target = parseDownloadPath(parts);
    if (!target) throw new ApiError(404, "NOT_FOUND");
    const url = target.url;
    const scoped = scopedCompanyId(user);
    // Shop managers see their assigned shops; scoped accountants see their company only.
    const shopScope = user.role === "SHOP_MANAGER" ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } }
      : scoped !== null ? { shop: { companyId: scoped } } : {};
    const rowScope = user.role === "SHOP_MANAGER" ? shopScope : scoped !== null ? { companyId: scoped } : {};
    switch (target.folder) {
      case "settlements": {
        await requireFinanceAccess();
        const settlement = await prisma.channelSettlement.findFirst({ where: { slipImageUrl: url }, select: { companyId: true } });
        if (!settlement) throw new ApiError(404, "NOT_FOUND");
        if (scoped !== null && settlement.companyId !== scoped) throw new ApiError(403, "ACCESS_DENIED");
        break;
      }
      case "deposits": {
        const deposit = await prisma.cashDeposit.findFirst({ where: { slipImageUrl: url }, select: { shopId: true, companyId: true } });
        if (!deposit) throw new ApiError(404, "NOT_FOUND");
        if (scoped !== null && deposit.companyId !== scoped) throw new ApiError(403, "ACCESS_DENIED");
        if (!isFinanceRole(user.role) && !(await prisma.userShopAssignment.count({
          where: { userId: BigInt(user.id), shopId: deposit.shopId },
        }))) throw new ApiError(403, "ACCESS_DENIED");
        break;
      }
      case "vehicles": {
        if (user.role !== "FULL_ACCESS_ADMIN") throw new ApiError(403, "ACCESS_DENIED");
        const vehicle = await prisma.vehicle.findFirst({ where: { OR: [
          { istimaraDocUrl: url }, { tameenDocUrl: url }, { fahasDocUrl: url }, { operatingCardDocUrl: url },
        ] }, select: { id: true } });
        if (!vehicle) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "shops": {
        const shop = await prisma.shop.findFirst({
          where: { photoUrl: url,
            ...(user.role === "SHOP_MANAGER" ? { userAssignments: { some: { userId: BigInt(user.id) } } } : scoped !== null ? { companyId: scoped } : {}) },
          select: { id: true },
        });
        if (!shop) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "company-logos": {
        // Logos appear on every role's print letterheads; only referenced logos are served.
        const company = await prisma.company.findFirst({ where: { logoUrl: url, ...(scoped !== null ? { id: scoped } : {}) }, select: { id: true } });
        if (!company) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "employees": {
        const employee = await prisma.employee.findFirst({
          where: { OR: [{ photoUrl: url }, { saudiIdImgUrl: url }, { baladiyaImgUrl: url }, { passportImgUrl: url }], ...shopScope },
          select: { id: true },
        });
        if (!employee) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "sales":
        if (!(await prisma.dailyPosSale.findFirst({ where: { zReportPdfUrl: url, ...rowScope }, select: { id: true } }))) throw new ApiError(404, "NOT_FOUND");
        break;
      case "bills":
        if (!(await prisma.purchaseBill.findFirst({ where: { billPhotoUrl: url, ...rowScope }, select: { id: true } }))) throw new ApiError(404, "NOT_FOUND");
        break;
      case "expenses":
        if (!(await prisma.companyExpense.findFirst({ where: { receiptUrl: url, ...rowScope }, select: { id: true } }))) throw new ApiError(404, "NOT_FOUND");
        break;
      case "party": {
        // Legacy unscoped A/P and A/R uploads: served only when referenced by an in-scope record.
        await requireFinanceAccess();
        const payment = await prisma.partyPayment.findFirst({ where: { receiptImageUrl: url, ...rowScope }, select: { id: true } });
        const invoice = payment ? null : await prisma.creditInvoice.findFirst({ where: { attachmentUrl: url, ...rowScope }, select: { id: true } });
        if (!payment && !invoice) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "party-payments": {
        await requireFinanceAccess();
        assertDownloadCompanyScope(user, target);
        const payment = await prisma.partyPayment.findFirst({ where: { receiptImageUrl: url, companyId: target.companyId! }, select: { id: true } });
        if (!payment) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      case "credit-invoices": {
        await requireFinanceAccess();
        assertDownloadCompanyScope(user, target);
        const invoice = await prisma.creditInvoice.findFirst({ where: { attachmentUrl: url, companyId: target.companyId! }, select: { id: true } });
        if (!invoice) throw new ApiError(404, "NOT_FOUND");
        break;
      }
      default: {
        const unhandled: never = target.folder;
        void unhandled;
        throw new ApiError(404, "NOT_FOUND");
      }
    }
    const image = await readImage(parts);
    return new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": PDF_FOLDERS.includes(target.folder) && parts[parts.length - 1].endsWith(".pdf") ? "application/pdf" : "image/webp",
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
