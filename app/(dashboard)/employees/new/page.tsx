import { Suspense } from "react";
import { redirect } from "next/navigation";
import { EmployeeForm } from "@/components/employee-form";
import { getCurrentSession } from "@/lib/auth";

async function Content({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return <EmployeeForm manager={session.role === "SHOP_MANAGER"} initialShopId={(await searchParams).shopId} />;
}
export default function Page({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  return <Suspense fallback={null}><Content searchParams={searchParams} /></Suspense>;
}
