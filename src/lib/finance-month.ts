export type FinanceMonth = {
  year: number;
  month: number; // 0-11
};

export const FINANCE_MONTH_COOKIE = "gdfinances-month";

export function currentFinanceMonth(): FinanceMonth {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

export function parseFinanceMonth(value: string | undefined | null): FinanceMonth {
  if (!value) return currentFinanceMonth();
  const match = /^(\d{4})-(\d{1,2})$/.exec(value);
  if (!match) return currentFinanceMonth();
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month)) return currentFinanceMonth();
  if (year < 2000 || year > 2100 || month < 0 || month > 11) return currentFinanceMonth();
  return { year, month };
}

export function serializeFinanceMonth(month: FinanceMonth) {
  return `${month.year}-${month.month}`;
}

export function writeFinanceMonthCookie(month: FinanceMonth) {
  if (typeof document === "undefined") return;
  document.cookie = `${FINANCE_MONTH_COOKIE}=${serializeFinanceMonth(month)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export async function readFinanceMonthCookie(): Promise<FinanceMonth> {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  return parseFinanceMonth(jar.get(FINANCE_MONTH_COOKIE)?.value);
}
