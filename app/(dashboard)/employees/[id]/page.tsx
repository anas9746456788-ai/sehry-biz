import { Suspense } from "react";
import { redirect } from "next/navigation";
import { EmployeeDetail } from "@/components/employee-detail";
import { getCurrentSession } from "@/lib/auth";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return <EmployeeDetail id={(await params).id} admin={session.role === "FULL_ACCESS_ADMIN"} />;
}
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={null}><Content params={params} /></Suspense>;
}
