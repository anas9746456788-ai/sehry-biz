import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ExpensesPage } from "@/components/expenses-page";
import { getCurrentSession } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "SHOP_MANAGER") redirect("/expenses");
  return <ExpensesPage manager />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
