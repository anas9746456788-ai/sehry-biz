import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin-dashboard";
import { ManagerDashboard } from "@/components/manager-dashboard";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function HomeContent() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return isFinanceRole(session.role) ? <AdminDashboard /> : <ManagerDashboard />;
}

export default function Home() {
  return <Suspense fallback={null}><HomeContent /></Suspense>;
}
