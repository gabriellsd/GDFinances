import { isPreviousImportedInstallment } from "@/lib/invoice-import";

export type InvoiceCycle = {
  start: Date;
  end: Date;
  dueDate: Date;
};

export type InvoiceExpense = {
  id: string;
  date: string;
  description: string;
  category: string | null;
  amount: number;
  isPaid: boolean;
};

type InvoiceSource = {
  id: string;
  account_id: string;
  type: string;
  date: string;
  amount: number | string;
  description: string | null;
  notes?: string | null;
  is_paid: boolean;
  categories?: { name?: string | null } | { name?: string | null }[] | null;
};

export function lastDayOfMonth(year: number, monthIndex0: number) {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function dateAtDay(year: number, monthIndex0: number, day: number) {
  const clamped = Math.min(Math.max(day, 1), lastDayOfMonth(year, monthIndex0));
  return new Date(year, monthIndex0, clamped, 12, 0, 0, 0);
}

export function toISODate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(date: Date, days: number) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    12,
    0,
    0,
    0
  );
}

/**
 * O dia de fechamento já entra na fatura seguinte.
 * Ex.: fecha dia 5 → a fatura que vence em dezembro vai de 5/nov a 4/dez.
 */
export function getInvoiceCycles(closingDay: number, dueDay: number, now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  const openStart =
    day >= closingDay
      ? dateAtDay(year, month, closingDay)
      : dateAtDay(year, month - 1, closingDay);
  const nextClosing = dateAtDay(
    openStart.getFullYear(),
    openStart.getMonth() + 1,
    closingDay
  );
  const openEnd = addDays(nextClosing, -1);

  const closedStart = dateAtDay(
    openStart.getFullYear(),
    openStart.getMonth() - 1,
    closingDay
  );
  const closedEnd = addDays(openStart, -1);

  return {
    closed: {
      start: closedStart,
      end: closedEnd,
      dueDate: dueDateForClosing(addDays(closedEnd, 1), closingDay, dueDay),
    },
    open: {
      start: openStart,
      end: openEnd,
      dueDate: dueDateForClosing(nextClosing, closingDay, dueDay),
    },
  };
}

export function cycleForDueMonth(
  closingDay: number,
  dueDay: number,
  year: number,
  monthIndex: number
): InvoiceCycle {
  const closingMonth = dueDay >= closingDay ? monthIndex : monthIndex - 1;
  const closing = dateAtDay(year, closingMonth, closingDay);
  return {
    start: dateAtDay(closing.getFullYear(), closing.getMonth() - 1, closingDay),
    end: addDays(closing, -1),
    dueDate: dateAtDay(year, monthIndex, dueDay),
  };
}

export function shiftInvoiceCycle(
  cycle: InvoiceCycle,
  closingDay: number,
  dueDay: number,
  deltaMonths: number
): InvoiceCycle {
  return cycleForDueMonth(
    closingDay,
    dueDay,
    cycle.dueDate.getFullYear(),
    cycle.dueDate.getMonth() + deltaMonths
  );
}

export function listInvoiceExpenses(
  transactions: InvoiceSource[],
  accountId: string,
  cycle: Pick<InvoiceCycle, "start" | "end">
): InvoiceExpense[] {
  const from = toISODate(cycle.start);
  const to = toISODate(cycle.end);

  return transactions
    .filter((tx) => {
      if (tx.account_id !== accountId || tx.type !== "expense") return false;
      if (isPreviousImportedInstallment(tx.notes)) return false;
      const date = tx.date.slice(0, 10);
      return date >= from && date <= to;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .map((tx) => {
      const category = Array.isArray(tx.categories)
        ? tx.categories[0]
        : tx.categories;
      return {
        id: tx.id,
        date: tx.date,
        description: tx.description?.trim() || "Lançamento",
        category: category?.name ?? null,
        amount: Number(tx.amount),
        isPaid: tx.is_paid,
      };
    });
}

function dueDateForClosing(closing: Date, closingDay: number, dueDay: number) {
  if (dueDay >= closingDay) {
    return dateAtDay(closing.getFullYear(), closing.getMonth(), dueDay);
  }
  return dateAtDay(closing.getFullYear(), closing.getMonth() + 1, dueDay);
}
