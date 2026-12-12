import { redirect } from "next/navigation";
import { PayrollPage } from "@/components/payroll-page";
import { getCurrentSession } from "@/lib/auth";

export default async function Page() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <PayrollPage />;
}
