import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ExpenseDetail } from "@/components/expense-detail";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <ExpenseDetail id={(await params).id} />;
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Suspense fallback={null}><Content params={params} /></Suspense>; }
