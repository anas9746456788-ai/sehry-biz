import { Prisma, type ApprovalModule, type ApprovalRequestStatus } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { billStatus, lockCreditInvoiceRow, parseMoney } from "@/lib/ap-ar";

export type PendingPaymentAllocation = { billId?: string; creditInvoiceId?: string; allocatedAmount: string };

export function paymentApprovalSummary(paymentId: bigint, allocations: PendingPaymentAllocation[]): string {
  const legacy = JSON.stringify({ description: `Party payment ${paymentId}`, allocations });
  return legacy.length <= 500 ? legacy : JSON.stringify({ description: `Party payment ${paymentId}`,
    allocations: [{ allocatedAmount: "0" }] });
}

export function parsePendingPaymentAllocations(payload: unknown, direction: "OUTGOING_AP" | "INCOMING_AR", total: Prisma.Decimal): PendingPaymentAllocation[] {
  try {
    const parsed: unknown = typeof payload === "string" ? JSON.parse(payload) : payload;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid payload");
    const allocations = (parsed as Record<string, unknown>).allocations;
    if (!Array.isArray(allocations) || allocations.length === 0) throw new Error("Missing allocations");
    let sum = new Prisma.Decimal(0);
    const result = allocations.map((item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid allocation");
      const row = item as Record<string, unknown>;
      const target = direction === "OUTGOING_AP" ? row.billId : row.creditInvoiceId;
      const other = direction === "OUTGOING_AP" ? row.creditInvoiceId : row.billId;
      if (typeof target !== "string" || !/^[1-9]\d{0,18}$/.test(target) || BigInt(target) > BigInt("9223372036854775807") || (other !== undefined && other !== null && other !== "")) throw new Error("Invalid allocation target");
      const amount = parseMoney(row.allocatedAmount, "allocation");
      sum = sum.plus(amount);
      return direction === "OUTGOING_AP" ? { billId: target, allocatedAmount: amount.toFixed(2) }
        : { creditInvoiceId: target, allocatedAmount: amount.toFixed(2) };
    });
    if (!sum.equals(total)) throw new Error("Allocation total mismatch");
    return result;
  } catch {
    throw new ApiError(409, "INVALID_PENDING_ALLOCATIONS");
  }
}

export async function applyPendingPaymentAllocations(
  tx: Prisma.TransactionClient,
  request: { id: bigint; companyId: bigint; summaryText: string },
  payment: { id: bigint; direction: "OUTGOING_AP" | "INCOMING_AR"; amount: Prisma.Decimal; companyId: bigint; supplierId: bigint | null; creditCustomerId: bigint | null },
): Promise<void> {
  if (payment.companyId !== request.companyId) throw new ApiError(403, "ACCESS_DENIED");
  const submission = await tx.auditLog.findFirst({ where: { tableName: "approval_requests", recordId: request.id, action: "APPR_SUBMIT" },
    orderBy: { id: "asc" }, select: { newValuesJson: true } });
  const details = submission?.newValuesJson;
  const payload = details && typeof details === "object" && !Array.isArray(details) && "allocations" in details ? details : request.summaryText;
  const allocations = parsePendingPaymentAllocations(payload, payment.direction, payment.amount);
  for (const item of allocations) {
    const allocated = new Prisma.Decimal(item.allocatedAmount);
    if (item.billId) {
      const billId = BigInt(item.billId);
      const bill = await tx.purchaseBill.findUnique({ where: { id: billId }, select: { id: true, companyId: true, supplierId: true, totalAmount: true, paidAmount: true } });
      if (!bill || bill.companyId !== request.companyId || bill.supplierId !== payment.supplierId) throw new ApiError(403, "ACCESS_DENIED");
      if (bill.paidAmount.plus(allocated).gt(bill.totalAmount)) throw new ApiError(400, "OVERPAYMENT");
      const paid = bill.paidAmount.plus(allocated);
      await tx.partyPaymentAllocation.create({ data: { partyPaymentId: payment.id, billId, allocatedAmount: allocated } });
      await tx.purchaseBill.update({ where: { id: billId }, data: { paidAmount: paid, balanceDue: bill.totalAmount.minus(paid), paymentStatus: billStatus(paid, bill.totalAmount) } });
    } else if (item.creditInvoiceId) {
      const invoiceId = BigInt(item.creditInvoiceId);
      await lockCreditInvoiceRow(tx, invoiceId);
      const invoice = await tx.creditInvoice.findUnique({ where: { id: invoiceId }, select: { id: true, companyId: true, creditCustomerId: true, totalAmount: true, paidAmount: true, status: true } });
      if (!invoice || invoice.companyId !== request.companyId || invoice.creditCustomerId !== payment.creditCustomerId) throw new ApiError(403, "ACCESS_DENIED");
      if (invoice.status === "DRAFT" || invoice.status === "VOID") throw new ApiError(409, "INVOICE_NOT_POSTED");
      if (invoice.paidAmount.plus(allocated).gt(invoice.totalAmount)) throw new ApiError(400, "OVERPAYMENT");
      const paid = invoice.paidAmount.plus(allocated);
      await tx.partyPaymentAllocation.create({ data: { partyPaymentId: payment.id, creditInvoiceId: invoiceId, allocatedAmount: allocated } });
      await tx.creditInvoice.update({ where: { id: invoiceId }, data: { paidAmount: paid, status: paid.gte(invoice.totalAmount) ? "PAID" : "PARTIAL" } });
    }
  }
}

export type ApprovalSubmission = {
  submitterRole: "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
  companyId: bigint;
  shopId: bigint | null;
  module: ApprovalModule;
  recordId: bigint;
  amount: Prisma.Decimal;
  summaryText: string;
  requestedById: bigint;
  paymentAllocations?: PendingPaymentAllocation[];
};

export function approvalTransition(status: ApprovalRequestStatus, action: "ENDORSE" | "APPROVE" | "REJECT", role: "FULL_ACCESS_ADMIN" | "ACCOUNTANT") {
  if (action === "REJECT") return "REJECTED" as ApprovalRequestStatus;
  if (role === "ACCOUNTANT" && action === "APPROVE") throw new ApiError(403, "ADMIN_APPROVAL_REQUIRED");
  if (role === "ACCOUNTANT" && action === "ENDORSE" && status === "PENDING_ACCOUNTANT") return "PENDING_ADMIN" as ApprovalRequestStatus;
  if (role === "FULL_ACCESS_ADMIN" && action === "APPROVE" && (status === "PENDING_ACCOUNTANT" || status === "PENDING_ADMIN")) {
    return "APPROVED" as ApprovalRequestStatus;
  }
  throw new ApiError(409, "INVALID_APPROVAL_TRANSITION");
}

// Row lock held until commit serializes concurrent decisions; callers must re-check status after it.
export async function lockApprovalRequest(tx: Prisma.TransactionClient, id: bigint) {
  await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${id} FOR UPDATE`;
  const request = await tx.approvalRequest.findUnique({ where: { id } });
  if (!request) throw new ApiError(404, "NOT_FOUND");
  return request;
}

export function assertApprovalStatus(status: ApprovalRequestStatus, allowed: readonly ApprovalRequestStatus[]) {
  if (allowed.includes(status)) return;
  if (status === "APPROVED" || status === "REJECTED" || status === "CANCELLED") throw new ApiError(409, "DOUBLE_APPROVAL");
  throw new ApiError(409, "INVALID_APPROVAL_TRANSITION");
}

export async function resolveApprovalSubmission(
  tx: Prisma.TransactionClient,
  input: ApprovalSubmission,
) {
  if (input.submitterRole === "FULL_ACCESS_ADMIN") return { status: "APPROVED" as const, requestId: null as bigint | null };
  const rule = await tx.approvalWorkflowRule.findUnique({
    where: { companyId_module: { companyId: input.companyId, module: input.module } },
  });
  if (!rule || !rule.isActive || input.amount.lt(rule.minAmountThreshold)) return { status: "APPROVED" as const, requestId: null as bigint | null };

  const status: ApprovalRequestStatus =
    input.submitterRole === "SHOP_MANAGER" && rule.requireAccountantStep
      ? "PENDING_ACCOUNTANT"
      : "PENDING_ADMIN";
  const request = await tx.approvalRequest.create({
    data: {
      companyId: input.companyId,
      shopId: input.shopId,
      module: input.module,
      recordId: input.recordId,
      amount: input.amount,
      summaryText: input.summaryText.slice(0, 500),
      requestedById: input.requestedById,
      status,
      currentStep: status === "PENDING_ACCOUNTANT" ? 1 : 2,
    },
  });
  await tx.approvalActionLog.create({
    data: {
      requestId: request.id,
      actorId: input.requestedById,
      actorRoleCode: input.submitterRole,
      action: "SUBMITTED",
      comment: null,
    },
  });
  await tx.auditLog.create({
    data: {
      userId: input.requestedById,
      tableName: "approval_requests",
      recordId: request.id,
      action: "APPR_SUBMIT",
      newValuesJson: { module: input.module, amount: input.amount.toFixed(2), status,
        ...(input.paymentAllocations ? { allocations: input.paymentAllocations } : {}) },
    },
  });
  const recordStatus = status === "PENDING_ACCOUNTANT"
    ? ("PENDING_ACCOUNTANT" as const)
    : ("PENDING_ADMIN" as const);
  return { status: recordStatus, requestId: request.id };
}
