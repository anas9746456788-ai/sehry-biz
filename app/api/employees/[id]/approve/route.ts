import { changeEmployeeApproval } from "@/lib/employee-approval";
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return changeEmployeeApproval(request, context, "approve");
}
