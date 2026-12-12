import { Suspense } from "react";
import { redirect } from "next/navigation";
import { TransfersPage } from "@/components/transfers-page";
import { getCurrentSession } from "@/lib/auth";

async function Content() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <TransfersPage admin />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
