"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { DashboardView } from "@/features/dashboard/components/dashboard-view";
import { getDashboardStats } from "@/features/transactions/actions";
import type { FinanceMonth } from "@/lib/finance-month";
import { useFinanceMonthState } from "@/components/layout/finance-month-provider";

type DashboardStats = Awaited<ReturnType<typeof getDashboardStats>>;

function sameMonth(a: FinanceMonth, b: FinanceMonth) {
  return a.year === b.year && a.month === b.month;
}

export function DashboardClient({
  initialStats,
  initialMonth,
}: {
  initialStats: DashboardStats;
  initialMonth: FinanceMonth;
}) {
  const { month, ready } = useFinanceMonthState();
  const [stats, setStats] = useState(initialStats);
  const [loadedMonth, setLoadedMonth] = useState(initialMonth);

  useEffect(() => {
    if (sameMonth(month, loadedMonth)) return;

    let cancelled = false;

    void (async () => {
      const next = await getDashboardStats({
        year: month.year,
        month: month.month,
      });
      if (!cancelled) {
        setStats(next);
        setLoadedMonth({ year: month.year, month: month.month });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [month, loadedMonth]);

  if (!ready || !sameMonth(month, loadedMonth)) {
    return (
      <div className="flex min-h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return <DashboardView stats={stats} />;
}
