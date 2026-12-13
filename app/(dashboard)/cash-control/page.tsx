import { Suspense } from "react";
import { redirect } from "next/navigation";
import { CashControlPage } from "@/components/cash-control-page";
import { getCurrentSession } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <CashControlPage />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
