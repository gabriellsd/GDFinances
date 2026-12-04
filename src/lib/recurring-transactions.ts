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

/** NuBank e afins usam rótulos diferentes p/ a mesma parcela de empréstimo. */
const LOAN_INSTALLMENT_ALIASES =
  /\b(resgate de emprestimo|pagamento de parcela de emprestimo|parcela de emprestimo|pagamento emprestimo)\b/g;

export function normalizeRecurringTitle(
  description: string | null | undefined
) {
  const title =
    transactionDisplayTitle(description) ||
    stripInstallmentSuffix(description) ||
    "";
  const normalized = normalizeCategoryKey(title.replace(SERIES_NOISE, " "));
  return normalized.replace(LOAN_INSTALLMENT_ALIASES, "emprestimo parcela");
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

/** Primeiras palavras genéricas demais p/ casar só pela marca. */
const GENERIC_SERIES_BRANDS = new Set([
  "mercado",
  "pagamento",
  "pag",
  "compra",
  "transferencia",
  "transferencias",
  "pix",
  "debito",
  "credito",
  "envio",
  "recebido",
  "recebimento",
  "fatura",
  "parcela",
  "servico",
  "servicos",
]);

/** Sobreposição de tokens p/ casar "DBUG SERVICOS" com "DBUG SERVICOS DIGITAIS LTDA". */
export function recurringTitlesLooselyMatch(
  a: string | null | undefined,
  b: string | null | undefined
) {
  const na = normalizeRecurringTitle(a);
  const nb = normalizeRecurringTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Contenção de frase (não de token curto): evita "tim" ⊂ "emprestimo".
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 6 && longer.includes(shorter)) return true;
  // Ambos são parcela de empréstimo (resgate ↔ pagamento de parcela).
  if (na.includes("emprestimo parcela") && nb.includes("emprestimo parcela")) {
    return true;
  }

  const wa = na.split(" ").filter(Boolean);
  const wb = nb.split(" ").filter(Boolean);
  // Extrato curto vs razão social: "DBUG Telecom" ≈ "DBUG SERVICOS DIGITAIS LTDA".
  if (
    wa[0] &&
    wa[0] === wb[0] &&
    wa[0].length >= 4 &&
    !GENERIC_SERIES_BRANDS.has(wa[0]) &&
    (wa.length <= 2 || wb.length <= 2)
  ) {
    return true;
  }

  const ta = new Set(wa.filter((t) => t.length >= 3));
  const tb = new Set(wb.filter((t) => t.length >= 3));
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

  // Qualquer lançamento real da série no mês (mesmo com outro valor / nome curto no extrato) cobre a prevista.
  const realSeriesKeys = new Set(realInMonth.map((tx) => recurringSeriesKey(tx)));

  function seriesCoveredByReal(template: T) {
    const key = recurringSeriesKey(template);
    if (realSeriesKeys.has(key)) return true;
    return realInMonth.some(
      (tx) =>
        tx.type === template.type &&
        tx.account_id === template.account_id &&
        recurringTitlesLooselyMatch(tx.description, template.description)
    );
  }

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

    if (seriesCoveredByReal(tx)) continue;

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
