import { Prisma, type ApprovalModule, type ApprovalRequestStatus } from "@prisma/client";
import { ApiError } from "@/lib/api";

export type ApprovalSubmission = {
  submitterRole: "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
  companyId: bigint;
  shopId: bigint | null;
  module: ApprovalModule;
  recordId: bigint;
  amount: Prisma.Decimal;
  summaryText: string;
  requestedById: bigint;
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
      newValuesJson: { module: input.module, amount: input.amount.toFixed(2), status },
    },
  });
  const recordStatus = status === "PENDING_ACCOUNTANT"
    ? ("PENDING_ACCOUNTANT" as const)
    : ("PENDING_ADMIN" as const);
  return { status: recordStatus, requestId: request.id };
}
