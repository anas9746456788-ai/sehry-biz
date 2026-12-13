import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BillsPage } from "@/components/bills-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <BillsPage manager={false} />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
