import { Suspense } from "react";
import { redirect } from "next/navigation";
import { CashControlPage } from "@/components/cash-control-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <CashControlPage />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
