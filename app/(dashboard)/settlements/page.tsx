import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SettlementsPage } from "@/components/settlements-page";
import { getCurrentSession } from "@/lib/auth";

async function Content() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <SettlementsPage />;
}
export default function Page() { return <Suspense fallback={null}><Content /></Suspense>; }
