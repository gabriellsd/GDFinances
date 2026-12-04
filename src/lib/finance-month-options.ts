import type { FinanceMonth } from "@/lib/finance-month";

function monthKey(year: number, month: number) {
  return year * 12 + month;
}

export function sortFinanceMonths(months: FinanceMonth[]) {
  return [...months].sort(
    (a, b) => monthKey(a.year, a.month) - monthKey(b.year, b.month)
  );
}

export function nearestFinanceMonth(
  months: FinanceMonth[],
  current: FinanceMonth
): FinanceMonth | null {
  const sorted = sortFinanceMonths(months);
  if (sorted.length === 0) return null;

  const currentKey = monthKey(current.year, current.month);
  let best = sorted[0]!;
  let bestDistance = Math.abs(monthKey(best.year, best.month) - currentKey);

  for (const item of sorted) {
    if (item.year === current.year && item.month === current.month) return item;
    const distance = Math.abs(monthKey(item.year, item.month) - currentKey);
    if (distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }

  return best;
}

export function shiftFinanceMonthAmong(
  months: FinanceMonth[],
  current: FinanceMonth,
  delta: number
): FinanceMonth | null {
  const sorted = sortFinanceMonths(months);
  if (sorted.length === 0) return null;

  const currentKey = monthKey(current.year, current.month);
  let index = sorted.findIndex(
    (item) => item.year === current.year && item.month === current.month
  );

  if (index < 0) {
    if (delta < 0) {
      for (let i = sorted.length - 1; i >= 0; i -= 1) {
        const item = sorted[i]!;
        if (monthKey(item.year, item.month) < currentKey) return item;
      }
      return null;
    }
    index = sorted.findIndex(
      (item) => monthKey(item.year, item.month) > currentKey
    );
    return index >= 0 ? sorted[index]! : null;
  }

  return sorted[index + delta] ?? null;
}
