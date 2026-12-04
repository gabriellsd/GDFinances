import { AppShell } from "@/components/layout/app-shell";
import { FinanceMonthProvider } from "@/components/layout/finance-month-provider";
import { readFinanceMonthCookie } from "@/lib/finance-month";
import { getFinanceMonthsWithData } from "@/lib/finance-months-with-data";

export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [initialMonth, monthsWithData] = await Promise.all([
    readFinanceMonthCookie(),
    getFinanceMonthsWithData(),
  ]);

  return (
    <FinanceMonthProvider
      initialMonth={initialMonth}
      monthsWithData={monthsWithData}
    >
      <AppShell>{children}</AppShell>
    </FinanceMonthProvider>
  );
}
