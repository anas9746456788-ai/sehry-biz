import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin-dashboard";
import { ManagerDashboard } from "@/components/manager-dashboard";
import { getCurrentSession } from "@/lib/auth";

async function HomeContent() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return session.role === "FULL_ACCESS_ADMIN" ? <AdminDashboard /> : <ManagerDashboard />;
}

export default function Home() {
  return <Suspense fallback={null}><HomeContent /></Suspense>;
}
