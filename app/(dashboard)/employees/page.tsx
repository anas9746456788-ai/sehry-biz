import { Suspense } from "react";
import { redirect } from "next/navigation";
import { EmployeesPage } from "@/components/employees-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content({ searchParams }: { searchParams: Promise<{ approvalStatus?: string; scope?: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (!isFinanceRole(session.role)) redirect("/");
  const query = await searchParams;
  return <EmployeesPage initialApproval={query.approvalStatus === "PENDING_ADMIN_APPROVAL" ? query.approvalStatus : ""}
    initialScope={query.scope === "1" || query.scope === "2" ? query.scope : ""} />;
}
export default function Page({ searchParams }: { searchParams: Promise<{ approvalStatus?: string; scope?: string }> }) {
  return <Suspense fallback={null}><Content searchParams={searchParams} /></Suspense>;
}
