import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import { ShopsPage } from "@/components/shops-page";

async function AdminShops() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <ShopsPage />;
}

export default function Page() {
  return <Suspense fallback={null}><AdminShops /></Suspense>;
}
