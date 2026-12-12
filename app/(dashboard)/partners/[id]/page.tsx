import { redirect } from "next/navigation";
import { PartnersPage } from "@/components/partners-page";
import { getCurrentSession } from "@/lib/auth";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role !== "FULL_ACCESS_ADMIN") redirect("/");
  return <PartnersPage id={(await params).id} />;
}
