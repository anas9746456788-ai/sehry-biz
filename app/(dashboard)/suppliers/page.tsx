import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SuppliersPage } from "@/components/suppliers-page";
import { getCurrentSession, isFinanceRole } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (!isFinanceRole(user.role)) redirect("/");
  return <SuppliersPage />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
