import { Prisma } from "@prisma/client";
import type { DashboardScope } from "@/lib/dashboard-types";

export type OperationalAlert = {
  id: string;
  priority: "Critical" | "Attention" | "Pending";
  category: "MISSING_SALES" | "OVERDUE_COD" | "CASH_VARIANCE" | "UNVERIFIED_DEPOSIT" | "OVERDUE_AP" | "OVERDUE_AR" | "PENDING_APPROVAL";
  titleEn: string;
  titleAr: string;
  detailEn: string;
  detailAr: string;
  companyId: string;
  shopId: string | null;
  detailUrl: string;
};

export async function getOperationalAlerts(
  tx: Prisma.TransactionClient,
  scope: DashboardScope,
  companyScopeId: bigint | null,
  now = new Date(),
) {
  const slot = scope === "slot1" ? 1 : scope === "slot2" ? 2 : null;
  const companyWhere = companyScopeId ? { id: companyScopeId } : slot ? { companySlot: slot } : {};
  const companies = await tx.company.findMany({ where: companyWhere, select: { id:true, companySlot:true, nameEn:true, nameAr:true } });
  const companyIds = companies.map((company) => company.id);
  if (!companyIds.length) return { alerts: [] as OperationalAlert[], summary: { critical:0, attention:0, pending:0 }, companies };

  const rules = await tx.operationalAlertRule.findMany({ where: { companyId: { in: companyIds } } });
  const ruleByCompany = new Map(rules.map((rule) => [rule.companyId.toString(), rule]));
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const tomorrow = new Date(yesterday); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const alerts: OperationalAlert[] = [];
  for (const company of companies) {
    const rule = ruleByCompany.get(company.id.toString());
    const threshold = rule?.cashVarianceThreshold ?? new Prisma.Decimal(50);
    const codHours = rule?.codPendingMaxHours ?? 24;
    const depositHours = rule?.depositVerifyMaxHours ?? 48;
    const overdueDays = rule?.overdueBillAlertDays ?? 0;

    if (rule?.missingSalesAlertEnabled !== false) {
      const activeShops = await tx.shop.findMany({ where: { companyId: company.id, status:"ACTIVE" }, select:{id:true,nameEn:true,nameAr:true} });
      for (const shop of activeShops) {
        const sale = await tx.dailyPosSale.findFirst({ where:{shopId:shop.id,saleDate:{gte:yesterday,lt:tomorrow}}, select:{id:true} });
        if (!sale) alerts.push({
          id:`missing-${shop.id}-${yesterday.toISOString().slice(0,10)}`,priority:"Attention",category:"MISSING_SALES",
          titleEn:"Missing daily sales",titleAr:"المبيعات اليومية مفقودة",
          detailEn:`No sales submission for ${shop.nameEn}`,detailAr:`لا يوجد إدخال مبيعات لـ ${shop.nameAr}`,
          companyId:company.id.toString(),shopId:shop.id.toString(),detailUrl:"/sales",
        });
      }
    }

    const codCutoff = new Date(now.getTime() - codHours * 3600000);
    const cod = await tx.dailySaleChannelBreakdown.findMany({
      where:{settlementStatus:{in:["PENDING","PARTIAL"]},salesChannel:{companyId:company.id,channelType:"OWN_COD"},createdAt:{lt:codCutoff}},
      include:{dailySale:{select:{saleDate:true,shopId:true}},salesChannel:{select:{nameEn:true,nameAr:true}}},
    });
    for (const row of cod) alerts.push({
      id:`cod-${row.id}`,priority:"Critical",category:"OVERDUE_COD",
      titleEn:"Pending COD cash",titleAr:"نقد الاستلام عند التسليم معلق",
      detailEn:`COD settlement has been pending beyond ${codHours} hours`,detailAr:`تأخر تسوية الدفع عند الاستليم لأكثر من ${codHours} ساعة`,
      companyId:company.id.toString(),shopId:row.dailySale.shopId.toString(),detailUrl:"/settlements",
    });

    const variance = await tx.dailyPosSale.findMany({
      where:{companyId:company.id,cashVariance:{not:null}},
      select:{id:true,shopId:true,cashVariance:true,saleDate:true},
    });
    for (const row of variance) {
      if (row.cashVariance && row.cashVariance.abs().gte(threshold)) alerts.push({
        id:`variance-${row.id}`,priority:"Critical",category:"CASH_VARIANCE",
        titleEn:"High cash variance",titleAr:"فرق نقدي مرتفع",
        detailEn:`Cash variance ${row.cashVariance.toFixed(2)} SAR`,detailAr:`فرق النقد ${row.cashVariance.toFixed(2)} ر.س`,
        companyId:company.id.toString(),shopId:row.shopId.toString(),detailUrl:"/cash-control",
      });
    }

    const depositCutoff = new Date(now.getTime() - depositHours * 3600000);
    const deposits = await tx.cashDeposit.findMany({
      where:{companyId:company.id,status:"SUBMITTED",createdAt:{lt:depositCutoff}},
      select:{id:true,shopId:true,amount:true,depositDate:true},
    });
    for (const row of deposits) alerts.push({
      id:`deposit-${row.id}`,priority:"Attention",category:"UNVERIFIED_DEPOSIT",
      titleEn:"Deposit awaiting verification",titleAr:"إيداع ينتظر المراجعة",
      detailEn:`Unverified deposit ${row.amount.toFixed(2)} SAR`,detailAr:`إيداع غير مراجع بقيمة ${row.amount.toFixed(2)} ر.س`,
      companyId:company.id.toString(),shopId:row.shopId.toString(),detailUrl:"/cash-control",
    });

    const overdueDate = new Date(now); overdueDate.setUTCDate(overdueDate.getUTCDate() - overdueDays);
    const ap = await tx.purchaseBill.findMany({
      where:{companyId:company.id,paymentStatus:{in:["UNPAID","PARTIAL"]},dueDate:{lt:overdueDate}},
      select:{id:true,shopId:true,totalAmount:true,paidAmount:true,dueDate:true,billNumber:true},
    });
    for (const row of ap) alerts.push({
      id:`ap-${row.id}`,priority:"Attention",category:"OVERDUE_AP",
      titleEn:"Overdue payable",titleAr:"ذمة دائنة متأخرة",
      detailEn:`Bill ${row.billNumber}`,detailAr:`فاتورة ${row.billNumber}`,
      companyId:company.id.toString(),shopId:row.shopId.toString(),detailUrl:"/receivables-payables",
    });
    const ar = await tx.creditInvoice.findMany({
      where:{companyId:company.id,status:{in:["POSTED","PARTIAL"]},dueDate:{lt:overdueDate}},
      select:{id:true,shopId:true,totalAmount:true,paidAmount:true,invoiceNo:true},
    });
    for (const row of ar) alerts.push({
      id:`ar-${row.id}`,priority:"Attention",category:"OVERDUE_AR",
      titleEn:"Overdue receivable",titleAr:"ذمة مدينة متأخرة",
      detailEn:`Invoice ${row.invoiceNo}`,detailAr:`فاتورة ${row.invoiceNo}`,
      companyId:company.id.toString(),shopId:row.shopId.toString(),detailUrl:"/receivables-payables",
    });

    const pending = await tx.approvalRequest.count({ where:{ companyId:company.id, status:{in:["PENDING_ACCOUNTANT","PENDING_ADMIN"]} } });
    if (pending) alerts.push({
      id:`approval-${company.id}`,priority:"Pending",category:"PENDING_APPROVAL",
      titleEn:"Pending approvals",titleAr:"موافقات معلقة",
      detailEn:`${pending} requests await action`,detailAr:`${pending} طلبات تنتظر الإجراء`,
      companyId:company.id.toString(),shopId:null,detailUrl:"/approvals",
    });
  }
  const summary = {
    critical: alerts.filter((alert) => alert.priority==="Critical").length,
    attention: alerts.filter((alert) => alert.priority==="Attention").length,
    pending: alerts.filter((alert) => alert.priority==="Pending").length,
  };
  return { alerts, summary, companies };
}
