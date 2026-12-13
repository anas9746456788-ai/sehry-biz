import { redirect } from "next/navigation";
import { StaffLedgerPage } from "@/components/staff-ledger-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

export default async function Page() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <StaffLedgerPage />;
}
