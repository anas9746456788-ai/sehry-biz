import { redirect } from "next/navigation";
import { EmployeeLabelsPage } from "@/components/employee-labels-page";
import { AuthError, requireAdmin } from "@/lib/auth";

export default async function Page() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof AuthError) redirect(error.status === 401 ? "/login" : "/");
    throw error;
  }
  return <EmployeeLabelsPage />;
}
