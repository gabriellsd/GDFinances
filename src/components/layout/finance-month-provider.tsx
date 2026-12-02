"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { FinanceMonth } from "@/lib/finance-month";
import { useUIStore } from "@/store/ui-store";

type FinanceMonthState = {
  month: FinanceMonth;
  ready: boolean;
};

const FinanceMonthContext = createContext<FinanceMonthState | null>(null);

export function FinanceMonthProvider({
  initialMonth,
  children,
}: {
  initialMonth: FinanceMonth;
  children: React.ReactNode;
}) {
  const stored = useUIStore((s) => s.financeMonth);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const finish = () => setHydrated(true);
    if (useUIStore.persist.hasHydrated()) {
      finish();
      return;
    }
    return useUIStore.persist.onFinishHydration(finish);
  }, []);

  const month = hydrated ? stored : initialMonth;

  return (
    <FinanceMonthContext.Provider value={{ month, ready: hydrated }}>
      {children}
    </FinanceMonthContext.Provider>
  );
}

export function useFinanceMonthState() {
  const value = useContext(FinanceMonthContext);
  const stored = useUIStore((s) => s.financeMonth);
  return value ?? { month: stored, ready: true };
}

export function useFinanceMonth() {
  return useFinanceMonthState().month;
}
