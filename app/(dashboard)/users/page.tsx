import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";

async function AdminUsers() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return redirect("/settings/lookups?section=users");
}

export default function Page() {
  return <Suspense fallback={null}><AdminUsers /></Suspense>;
}
