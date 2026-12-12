import { redirect } from "next/navigation";
import { AccountingPage } from "@/components/accounting-page";
import { getCurrentSession } from "@/lib/auth";

export default async function Page() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <AccountingPage />;
}
