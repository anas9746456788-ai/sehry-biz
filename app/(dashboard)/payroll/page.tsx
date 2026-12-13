import { redirect } from "next/navigation";
import { PayrollPage } from "@/components/payroll-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

export default async function Page() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <PayrollPage />;
}
