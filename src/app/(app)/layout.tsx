import { AppShell } from "@/components/layout/app-shell";
import { FinanceMonthProvider } from "@/components/layout/finance-month-provider";
import { readFinanceMonthCookie } from "@/lib/finance-month";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initialMonth = await readFinanceMonthCookie();

  return (
    <FinanceMonthProvider initialMonth={initialMonth}>
      <AppShell>{children}</AppShell>
    </FinanceMonthProvider>
  );
}
