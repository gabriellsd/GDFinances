import { getDashboardStats } from "@/features/transactions/actions";
import { DashboardClient } from "@/features/dashboard/components/dashboard-client";
import { readFinanceMonthCookie } from "@/lib/finance-month";

export default async function DashboardPage() {
  const month = await readFinanceMonthCookie();
  const stats = await getDashboardStats(month);
  return <DashboardClient initialStats={stats} initialMonth={month} />;
}
