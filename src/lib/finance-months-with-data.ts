import { createClient } from "@/lib/supabase/server";
import {
  currentFinanceMonth,
  type FinanceMonth,
} from "@/lib/finance-month";
import { isPreviousImportedInstallment } from "@/lib/invoice-import";
import { sortFinanceMonths } from "@/lib/finance-month-options";

export async function getFinanceMonthsWithData(): Promise<FinanceMonth[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [currentFinanceMonth()];

  const pageSize = 1000;
  const seen = new Set<string>();
  const months: FinanceMonth[] = [];

  for (let from = 0; ; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from("transactions")
      .select("date, notes")
      .eq("user_id", user.id)
      .order("date", { ascending: true })
      .range(from, to);

    if (error) return months.length > 0 ? sortFinanceMonths(months) : [currentFinanceMonth()];
    const chunk = data ?? [];

    for (const row of chunk) {
      // Parcelas anteriores só preenchem histórico e não contam como mês com dados.
      if (isPreviousImportedInstallment(row.notes)) continue;

      const raw = String(row.date ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) continue;
      const year = Number(raw.slice(0, 4));
      const month = Number(raw.slice(5, 7)) - 1;
      const key = `${year}-${month}`;
      if (seen.has(key)) continue;
      seen.add(key);
      months.push({ year, month });
    }

    if (chunk.length < pageSize) break;
  }

  return months.length > 0 ? sortFinanceMonths(months) : [currentFinanceMonth()];
}
