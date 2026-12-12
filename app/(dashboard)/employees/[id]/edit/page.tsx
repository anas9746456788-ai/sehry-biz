import { Suspense } from "react";
import { redirect } from "next/navigation";
import { EmployeeForm } from "@/components/employee-form";
import { getCurrentSession } from "@/lib/auth";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <EmployeeForm manager={false} id={(await params).id} />;
}
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={null}><Content params={params} /></Suspense>;
}
