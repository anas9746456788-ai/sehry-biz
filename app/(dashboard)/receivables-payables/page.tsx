import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";
import { ReceivablesPayablesPage } from "@/components/receivables-payables-page";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <ReceivablesPayablesPage />;
}

export default function Page() {
  return <Suspense fallback={null}><Content /></Suspense>;
}
