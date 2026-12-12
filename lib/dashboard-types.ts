import type { JsonSafe } from "@/lib/serialize";
import type { AdminDashboardData, ManagerShopData } from "@/lib/dashboard";

export type DashboardScope = "all" | "slot1" | "slot2";
export type AdminDashboard = JsonSafe<AdminDashboardData>;
export type ManagerShop = JsonSafe<ManagerShopData>;
