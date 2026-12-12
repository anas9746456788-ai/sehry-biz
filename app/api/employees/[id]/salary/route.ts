import { changeEmployeeApproval } from "@/lib/employee-approval";
export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return changeEmployeeApproval(request, context, "salary");
}
