"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { FinanceMonth } from "@/lib/finance-month";
import {
  nearestFinanceMonth,
  sortFinanceMonths,
} from "@/lib/finance-month-options";
import { useUIStore } from "@/store/ui-store";

type FinanceMonthState = {
  month: FinanceMonth;
  ready: boolean;
  monthsWithData: FinanceMonth[];
};

const FinanceMonthContext = createContext<FinanceMonthState | null>(null);

export function FinanceMonthProvider({
  initialMonth,
  monthsWithData = [],
  children,
}: {
  initialMonth: FinanceMonth;
  monthsWithData?: FinanceMonth[];
  children: React.ReactNode;
}) {
  const stored = useUIStore((s) => s.financeMonth);
  const setFinanceMonth = useUIStore((s) => s.setFinanceMonth);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const finish = () => setHydrated(true);
    if (useUIStore.persist.hasHydrated()) {
      finish();
      return;
    }
    const unsub = useUIStore.persist.onFinishHydration(finish);
    void useUIStore.persist.rehydrate();
    return unsub;
  }, []);

  const sortedMonths = useMemo(
    () => sortFinanceMonths(monthsWithData),
    [monthsWithData]
  );

  useEffect(() => {
    if (!hydrated || sortedMonths.length === 0) return;
    const hasCurrent = sortedMonths.some(
      (item) => item.year === stored.year && item.month === stored.month
    );
    if (hasCurrent) return;
    const nearest = nearestFinanceMonth(sortedMonths, stored);
    if (!nearest) return;
    setFinanceMonth(nearest.year, nearest.month);
  }, [hydrated, sortedMonths, stored, setFinanceMonth]);

  const month = hydrated ? stored : initialMonth;

  return (
    <FinanceMonthContext.Provider
      value={{ month, ready: hydrated, monthsWithData: sortedMonths }}
    >
      {children}
    </FinanceMonthContext.Provider>
  );
}

export function useFinanceMonthState() {
  const value = useContext(FinanceMonthContext);
  const stored = useUIStore((s) => s.financeMonth);
  return (
    value ?? {
      month: stored,
      ready: true,
      monthsWithData: [] as FinanceMonth[],
    }
  );
}

export function useFinanceMonth() {
  return useFinanceMonthState().month;
}
