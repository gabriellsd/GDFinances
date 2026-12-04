import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  currentFinanceMonth,
  type FinanceMonth,
  writeFinanceMonthCookie,
} from "@/lib/finance-month";

export type { FinanceMonth };

export type CreateIntent =
  | "income"
  | "expense"
  | "account"
  | "category"
  | null;

export type TransactionColumnKey =
  | "status"
  | "date"
  | "paymentDate"
  | "description"
  | "method"
  | "category"
  | "account"
  | "installments"
  | "amount"
  | "actions";

export const DEFAULT_TRANSACTION_COLUMN_WIDTHS: Record<
  TransactionColumnKey,
  number
> = {
  status: 56,
  date: 110,
  paymentDate: 110,
  description: 360,
  method: 100,
  category: 140,
  account: 140,
  installments: 88,
  amount: 152,
  actions: 80,
};

interface UIState {
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  commandOpen: boolean;
  createIntent: CreateIntent;
  createAccountId: string | null;
  financeMonth: FinanceMonth;
  transactionColumnWidths: Record<TransactionColumnKey, number>;
  toggleSidebar: () => void;
  setSidebarCollapsed: (value: boolean) => void;
  setMobileNavOpen: (value: boolean) => void;
  setCommandOpen: (value: boolean) => void;
  openCreate: (
    intent: Exclude<CreateIntent, null>,
    accountId?: string | null
  ) => void;
  closeCreate: () => void;
  setFinanceMonth: (year: number, month: number) => void;
  shiftFinanceMonth: (delta: number) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      commandOpen: false,
      createIntent: null,
      createAccountId: null,
      financeMonth: currentFinanceMonth(),
      transactionColumnWidths: { ...DEFAULT_TRANSACTION_COLUMN_WIDTHS },
      toggleSidebar: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (value) => set({ sidebarCollapsed: value }),
      setMobileNavOpen: (value) => set({ mobileNavOpen: value }),
      setCommandOpen: (value) => set({ commandOpen: value }),
      openCreate: (intent, accountId = null) =>
        set({ createIntent: intent, createAccountId: accountId ?? null }),
      closeCreate: () => set({ createIntent: null, createAccountId: null }),
      setFinanceMonth: (year, month) => {
        const financeMonth = { year, month };
        writeFinanceMonthCookie(financeMonth);
        set({ financeMonth });
      },
      shiftFinanceMonth: (delta) =>
        set((state) => {
          const date = new Date(state.financeMonth.year, state.financeMonth.month + delta, 1);
          const financeMonth = {
            year: date.getFullYear(),
            month: date.getMonth(),
          };
          writeFinanceMonthCookie(financeMonth);
          return { financeMonth };
        }),
    }),
    {
      name: "gdfinances-ui",
      // Evita ler localStorage no 1º render do client (quebra useId do Radix no SSR).
      skipHydration: true,
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        financeMonth: state.financeMonth,
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<UIState>;
        return {
          ...current,
          ...stored,
          // Larguras travadas no código (resize removido); ignora valores antigos do localStorage.
          transactionColumnWidths: { ...DEFAULT_TRANSACTION_COLUMN_WIDTHS },
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state?.financeMonth) writeFinanceMonthCookie(state.financeMonth);
      },
    }
  )
);

export const MONTH_LABELS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

export function financeMonthLabel(year: number, month: number, capitalized = false) {
  const label = MONTH_LABELS[month] ?? "";
  const text =
    year === new Date().getFullYear() ? label : `${label} ${year}`;
  return capitalized ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}
