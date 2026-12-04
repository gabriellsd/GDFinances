import { normalizeCategoryKey } from "@/lib/auto-categorize";
import {
  stripInstallmentSuffix,
  transactionDisplayTitle,
} from "@/lib/transaction-description";

export type RecurringExpandableTransaction = {
  id: string;
  type: string;
  amount: number | string;
  account_id: string;
  category_id: string | null;
  description: string | null;
  date: string;
  is_paid: boolean;
  is_recurring: boolean;
  notes?: string | null;
  created_at?: string;
};

export type DisplayTransaction<
  T extends RecurringExpandableTransaction = RecurringExpandableTransaction,
> = T & {
  is_projected?: boolean;
  source_id?: string;
};

function monthKeyFromParts(year: number, monthIndex0: number) {
  return `${year}-${String(monthIndex0 + 1).padStart(2, "0")}`;
}

function lastDayOfMonth(year: number, monthIndex0: number) {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function occurrenceDateISO(
  templateDateISO: string,
  year: number,
  monthIndex0: number
) {
  const day = Number(templateDateISO.slice(8, 10)) || 1;
  const capped = Math.min(day, lastDayOfMonth(year, monthIndex0));
  return `${monthKeyFromParts(year, monthIndex0)}-${String(capped).padStart(2, "0")}`;
}

/** Sufixos jurídicos / ruído que não devem separar a mesma série. */
const SERIES_NOISE =
  /\b(ltda|l\.?t\.?d\.?a\.?|s\.?\s*a\.?|s\/a|eireli|me|epp|gmbh|inc|corp|company|co)\b/gi;

export function normalizeRecurringTitle(
  description: string | null | undefined
) {
  const title =
    transactionDisplayTitle(description) ||
    stripInstallmentSuffix(description) ||
    "";
  return normalizeCategoryKey(title.replace(SERIES_NOISE, " "));
}

/**
 * Identifica a série fixa sem o valor — salário/despesa variável
 * continua a mesma série entre os meses.
 */
export function recurringSeriesKey(tx: {
  type: string;
  account_id: string;
  description: string | null | undefined;
}) {
  return [
    tx.type,
    tx.account_id,
    normalizeRecurringTitle(tx.description),
  ].join("|");
}

/** Sobreposição de tokens p/ casar "DBUG SERVICOS" com "DBUG SERVICOS DIGITAIS LTDA". */
export function recurringTitlesLooselyMatch(
  a: string | null | undefined,
  b: string | null | undefined
) {
  const na = normalizeRecurringTitle(a);
  const nb = normalizeRecurringTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(" ").filter((t) => t.length >= 3));
  const tb = new Set(nb.split(" ").filter((t) => t.length >= 3));
  if (ta.size === 0 || tb.size === 0) return false;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const ratio = inter / Math.min(ta.size, tb.size);
  return inter >= 2 && ratio >= 0.7;
}

/**
 * Inclui lançamentos do mês + projeções de receitas/despesas fixas
 * a partir da data original, nos meses seguintes.
 */
export function expandRecurringForMonth<T extends RecurringExpandableTransaction>(
  transactions: T[],
  year: number,
  monthIndex0: number
): Array<T & { is_projected?: boolean; source_id?: string }> {
  const monthKey = monthKeyFromParts(year, monthIndex0);
  const realInMonth = transactions.filter(
    (tx) => tx.date.slice(0, 7) === monthKey
  );

  // Qualquer lançamento real da série no mês (mesmo com outro valor) cobre a prevista.
  const seriesCoveredInMonth = new Set(
    realInMonth.map((tx) => recurringSeriesKey(tx))
  );

  const projected: Array<T & { is_projected?: boolean; source_id?: string }> =
    [];

  // Template = ocorrência mais recente da série (melhor estimativa do valor).
  const templates = new Map<string, T>();
  for (const tx of transactions) {
    if (!tx.is_recurring) continue;
    if (tx.type !== "income" && tx.type !== "expense") continue;
    const key = recurringSeriesKey(tx);
    if (key.endsWith("|")) continue; // sem descrição útil
    const current = templates.get(key);
    if (!current || tx.date.slice(0, 10) > current.date.slice(0, 10)) {
      templates.set(key, tx);
    }
  }

  for (const tx of templates.values()) {
    const startKey = tx.date.slice(0, 7);
    if (monthKey < startKey) continue;
    if (monthKey === startKey) continue;

    const key = recurringSeriesKey(tx);
    if (seriesCoveredInMonth.has(key)) continue;

    const date = occurrenceDateISO(tx.date, year, monthIndex0);

    projected.push({
      ...tx,
      id: `projected:${tx.id}:${monthKey}`,
      date,
      is_paid: false,
      is_projected: true,
      source_id: tx.id,
    });
  }

  return [...realInMonth, ...projected].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate !== 0) return byDate;
    return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  });
}

/**
 * Meses civis cobertos por um intervalo (ex.: ciclo de fatura).
 */
export function eachMonthInRange(start: Date, end: Date) {
  const months: Array<{ year: number; month: number }> = [];
  let year = start.getFullYear();
  let month = start.getMonth();
  const endYear = end.getFullYear();
  const endMonth = end.getMonth();
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push({ year, month });
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return months;
}

/**
 * Transações reais + projeções de fixas nos meses do ciclo (p/ fatura de crédito).
 */
export function withProjectedRecurringForCycle<
  T extends RecurringExpandableTransaction,
>(transactions: T[], cycle: { start: Date; end: Date }) {
  const byId = new Map<string, T & { is_projected?: boolean; source_id?: string }>();
  for (const tx of transactions) byId.set(tx.id, tx);
  for (const { year, month } of eachMonthInRange(cycle.start, cycle.end)) {
    for (const tx of expandRecurringForMonth(transactions, year, month)) {
      if (tx.is_projected) byId.set(tx.id, tx);
    }
  }
  return Array.from(byId.values());
}

export function isProjectedTransactionId(id: string) {
  return id.startsWith("projected:");
}

export function parseProjectedTransactionId(id: string) {
  const match = /^projected:([0-9a-f-]{36}):(\d{4}-\d{2})$/i.exec(id);
  if (!match) return null;
  return { sourceId: match[1], monthKey: match[2] };
}
