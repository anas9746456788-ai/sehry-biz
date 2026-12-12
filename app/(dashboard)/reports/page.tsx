import { redirect } from "next/navigation";
import { FinancialReportsPage } from "@/components/financial-reports-page";
import { AuthError, requireAdmin } from "@/lib/auth";

export default async function Page() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof AuthError) redirect(error.status === 401 ? "/login" : "/");
    throw error;
  }
  return <FinancialReportsPage />;
}
