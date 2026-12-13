import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AlertsPage } from "@/components/alerts-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (!isFinanceRole(session.role)) redirect("/");
  return <AlertsPage />;
}

export default function Page() {
  return <Suspense fallback={null}><Content /></Suspense>;
}
