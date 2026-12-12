import { redirect } from "next/navigation";
import { EmployeeCardsPage } from "@/components/employee-cards-page";
import { AuthError, requireAdmin } from "@/lib/auth";

export default async function Page() {
  try { await requireAdmin(); }
  catch (error) {
    if (error instanceof AuthError) redirect(error.status === 401 ? "/login" : "/");
    throw error;
  }
  return <EmployeeCardsPage />;
}
