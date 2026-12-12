import { redirect } from "next/navigation";
import { ManagerAdvancesPage } from "@/components/manager-advances-page";
import { getCurrentSession } from "@/lib/auth";

export default async function Page() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "SHOP_MANAGER") redirect("/");
  return <ManagerAdvancesPage />;
}
