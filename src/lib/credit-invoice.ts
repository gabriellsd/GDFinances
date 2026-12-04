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
  isRecurring?: boolean;
  installmentCurrent?: number | null;
  installmentCount?: number | null;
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
  is_recurring?: boolean;
  is_projected?: boolean;
  installment_current?: number | null;
  installment_count?: number | null;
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

/** Vencimento no mês da data de referência, usando o dia padrão da conta. */
export function applyDefaultDueDay(
  referenceISO: string,
  dueDay: number | null | undefined
) {
  const ref = referenceISO.slice(0, 10);
  if (!dueDay || dueDay < 1 || dueDay > 31) return ref;
  const year = Number(ref.slice(0, 4));
  const monthIndex0 = Number(ref.slice(5, 7)) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex0)) return ref;
  return toISODate(dateAtDay(year, monthIndex0, dueDay));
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

  const candidates = transactions.filter((tx) => {
    if (tx.account_id !== accountId || tx.type !== "expense") return false;
    if (isPreviousImportedInstallment(tx.notes)) return false;
    const date = tx.date.slice(0, 10);
    return date >= from && date <= to;
  });

  // OFX às vezes repete a mesma parcela no fechamento com centavos diferentes.
  const groups = new Map<string, InvoiceSource[]>();
  for (const tx of candidates) {
    const key = invoiceLineGroupKey(tx);
    const list = groups.get(key) ?? [];
    list.push(tx);
    groups.set(key, list);
  }

  const deduped: InvoiceSource[] = [];
  for (const [key, txs] of groups) {
    if (key.startsWith("id:") || txs.length === 1) {
      deduped.push(...txs);
      continue;
    }

    const kept: InvoiceSource[] = [];
    for (const tx of txs) {
      const amount = Number(tx.amount);
      const nearIndex = kept.findIndex(
        (item) => Math.abs(Number(item.amount) - amount) <= 0.5
      );
      if (nearIndex < 0) {
        kept.push(tx);
        continue;
      }
      if (
        scoreInvoiceLine(tx, from) > scoreInvoiceLine(kept[nearIndex], from)
      ) {
        kept[nearIndex] = tx;
      }
    }
    deduped.push(...kept);
  }

  // Nubank lista "Pix no Crédito - X" e "X" no mesmo ciclo; a fatura cobra só um.
  const withoutPixMirrors = dedupePixCreditMirrors(deduped);

  return withoutPixMirrors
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
        isRecurring: Boolean(tx.is_recurring || tx.is_projected),
        installmentCurrent: tx.installment_current ?? null,
        installmentCount: tx.installment_count ?? null,
      };
    });
}

const PIX_CREDIT_PREFIX = /^pix no cr[eé]dito\s*-\s*/i;

export function stripPixCreditPrefix(description: string) {
  return description.replace(PIX_CREDIT_PREFIX, "").trim();
}

export function isPixCreditDescription(description: string) {
  return PIX_CREDIT_PREFIX.test(description.trim());
}

/** Chave estável p/ espelho Pix no Crédito (data + valor + nome sem prefixo). */
export function pixCreditMirrorKey(
  date: string,
  description: string,
  amount: number
) {
  const core = stripPixCreditPrefix(description).toLowerCase();
  return `${date.slice(0, 10)}|${amount.toFixed(2)}|${core}`;
}

/** Remove espelho "Pix no Crédito - X" quando "X" já está na fatura. */
function dedupePixCreditMirrors(items: InvoiceSource[]): InvoiceSource[] {
  const byMirrorKey = new Map<string, InvoiceSource>();

  for (const tx of items) {
    const raw = (tx.description ?? "").trim();
    const core = stripPixCreditPrefix(raw).toLowerCase();
    const key = `${tx.date.slice(0, 10)}|${Number(tx.amount).toFixed(2)}|${core}`;
    const existing = byMirrorKey.get(key);
    if (!existing) {
      byMirrorKey.set(key, tx);
      continue;
    }
    const existingIsPix = isPixCreditDescription(existing.description ?? "");
    const txIsPix = isPixCreditDescription(raw);
    // Prefere o lançamento sem o prefixo Pix no Crédito.
    if (existingIsPix && !txIsPix) byMirrorKey.set(key, tx);
  }

  return [...byMirrorKey.values()];
}

function invoiceLineGroupKey(tx: InvoiceSource) {
  const description = stripPixCreditPrefix((tx.description ?? "").trim());
  const parcel =
    /parcela\s+(\d+)\s*\/\s*(\d+)/i.exec(description) ??
    /(?:^|[\s\-])(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/.exec(description);
  if (!parcel) return `id:${tx.id}`;

  const current = Number(parcel[1]);
  const total = Number(parcel[2]);
  if (
    !Number.isInteger(current) ||
    !Number.isInteger(total) ||
    current < 1 ||
    total < 2 ||
    current > total
  ) {
    return `id:${tx.id}`;
  }

  const base = description
    .replace(/\s*-\s*parcela\s+\d+\s*\/\s*\d+/i, "")
    .replace(/\s*-\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/i, "")
    .trim()
    .toLowerCase();
  return `${base}|${current}/${total}`;
}

function scoreInvoiceLine(tx: InvoiceSource, cycleStart: string) {
  let score = 0;
  if (tx.installment_current != null) score += 4;
  if (tx.installment_count != null) score += 2;
  if (tx.date.slice(0, 10) !== cycleStart) score += 3;
  // Prefere a linha “normal” em vez do espelho Pix no Crédito.
  if (!isPixCreditDescription(tx.description ?? "")) score += 5;
  return score;
}

function dueDateForClosing(closing: Date, closingDay: number, dueDay: number) {
  if (dueDay >= closingDay) {
    return dateAtDay(closing.getFullYear(), closing.getMonth(), dueDay);
  }
  return dateAtDay(closing.getFullYear(), closing.getMonth() + 1, dueDay);
}
