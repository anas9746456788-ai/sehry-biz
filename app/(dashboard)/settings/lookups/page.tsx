import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import { LookupsPage } from "@/components/lookups-page";

async function AdminLookups() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <LookupsPage />;
}

export default function Page() {
  return <Suspense fallback={null}><AdminLookups /></Suspense>;
}
