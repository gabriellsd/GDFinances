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
  | "description"
  | "institution"
  | "method"
  | "category"
  | "account"
  | "amount"
  | "actions";

export const DEFAULT_TRANSACTION_COLUMN_WIDTHS: Record<
  TransactionColumnKey,
  number
> = {
  status: 48,
  date: 96,
  description: 160,
  institution: 112,
  method: 80,
  category: 112,
  account: 140,
  amount: 96,
  actions: 64,
};

interface UIState {
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  commandOpen: boolean;
  createIntent: CreateIntent;
  financeMonth: FinanceMonth;
  transactionColumnWidths: Record<TransactionColumnKey, number>;
  toggleSidebar: () => void;
  setSidebarCollapsed: (value: boolean) => void;
  setMobileNavOpen: (value: boolean) => void;
  setCommandOpen: (value: boolean) => void;
  openCreate: (intent: Exclude<CreateIntent, null>) => void;
  closeCreate: () => void;
  setFinanceMonth: (year: number, month: number) => void;
  shiftFinanceMonth: (delta: number) => void;
  setTransactionColumnWidth: (
    key: TransactionColumnKey,
    width: number
  ) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      commandOpen: false,
      createIntent: null,
      financeMonth: currentFinanceMonth(),
      transactionColumnWidths: { ...DEFAULT_TRANSACTION_COLUMN_WIDTHS },
      toggleSidebar: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (value) => set({ sidebarCollapsed: value }),
      setMobileNavOpen: (value) => set({ mobileNavOpen: value }),
      setCommandOpen: (value) => set({ commandOpen: value }),
      openCreate: (intent) => set({ createIntent: intent }),
      closeCreate: () => set({ createIntent: null }),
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
      setTransactionColumnWidth: (key, width) =>
        set((state) => ({
          transactionColumnWidths: {
            ...state.transactionColumnWidths,
            [key]: width,
          },
        })),
    }),
    {
      name: "gdfinances-ui",
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        financeMonth: state.financeMonth,
        transactionColumnWidths: state.transactionColumnWidths,
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<UIState>;
        return {
          ...current,
          ...stored,
          transactionColumnWidths: {
            ...DEFAULT_TRANSACTION_COLUMN_WIDTHS,
            ...(stored.transactionColumnWidths ?? {}),
          },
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
  const text = `${label} ${year}`;
  return capitalized ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}
