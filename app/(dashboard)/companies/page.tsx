import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import { CompaniesPage } from "@/components/companies-page";

async function AdminCompanies() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <CompaniesPage />;
}

export default function Page() {
  return <Suspense fallback={null}><AdminCompanies /></Suspense>;
}
