import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BillsPage } from "@/components/bills-page";
import { getCurrentSession } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "SHOP_MANAGER") redirect("/bills");
  return <BillsPage manager />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
