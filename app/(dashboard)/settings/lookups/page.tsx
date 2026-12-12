import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import { LookupsPage } from "@/components/lookups-page";

type Query = { section?: string | string[]; employeeId?: string | string[] };

async function AdminLookups({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  const query = await searchParams;
  const initialSection = query.section === "users" ? "users" : "companies";
  const employeeId = initialSection === "users" && typeof query.employeeId === "string" ? query.employeeId : undefined;
  return <LookupsPage key={`${initialSection}-${employeeId ?? ""}`} currentUserId={session.id} initialSection={initialSection} initialEmployeeId={employeeId} />;
}

export default function Page({ searchParams }: { searchParams: Promise<Query> }) {
  return <Suspense fallback={null}><AdminLookups searchParams={searchParams} /></Suspense>;
}
