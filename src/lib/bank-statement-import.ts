import { applyDefaultDueDay } from "@/lib/credit-invoice";
import {
  normalizeRecurringTitle,
  recurringSeriesKey,
  recurringTitlesLooselyMatch,
} from "@/lib/recurring-transactions";
import { isCreditInvoicePaymentDescription } from "@/lib/invoice-import";
import {
  isPaymentActionLabel,
  stripInstallmentSuffix,
} from "@/lib/transaction-description";
import type { PaymentMethod } from "@/types";

export type StatementImportExistingRow = {
  id: string;
  date: string;
  payment_date?: string | null;
  description: string | null;
  amount: number | string;
  type: string;
  is_recurring: boolean | null;
  is_paid: boolean | null;
  category_id: string | null;
  installment_count?: number | null;
  installment_current?: number | null;
};

export type StatementImportLine = {
  date: string;
  description: string;
  categorizeFrom?: string;
  amount: number;
  type: "income" | "expense";
  paymentMethod?: PaymentMethod | null;
  notes?: string | null;
};

export type StatementImportPlanItem =
  | {
      status: "skip";
      line: StatementImportLine;
      reason: "duplicate";
    }
  | {
      status: "confirm_unpaid";
      line: StatementImportLine;
      unpaidId: string;
      kind: "fixed" | "installment";
      seriesKey: string;
      keepDescription: string | null;
      categoryId: string | null;
      previousAmount: number;
      dueDate: string;
      dueMonth: string;
    }
  | {
      status: "confirm_series";
      line: StatementImportLine;
      seriesKey: string;
      keepDescription: string | null;
      categoryId: string | null;
      dueDate: string;
      dueMonth: string;
    }
  | {
      status: "skip_covered";
      line: StatementImportLine;
      reason: "already_paid_series" | "generic_paid_cover" | "near_duplicate";
      dueDate: string;
      dueMonth: string;
    }
  | {
      status: "pay_invoice";
      line: StatementImportLine;
      dueDate: string;
      dueMonth: string;
    }
  | {
      status: "insert";
      line: StatementImportLine;
      asRecurring: boolean;
      seriesKey: string;
      keepDescription: string | null;
      categoryId: string | null;
      dueDate: string;
      dueMonth: string;
    };

export type StatementImportPlan = {
  items: StatementImportPlanItem[];
  stats: {
    total: number;
    skip: number;
    confirm: number;
    insert: number;
  };
};

/** Nome casado: permite pequena variação (tarifas/centavos). */
const MAX_NAMED_AMOUNT_REL = 0.08;
/** Rótulo genérico / valor único: quase igualdade. */
const MAX_GENERIC_AMOUNT_REL = 0.02;
/** Near-dup no mesmo arquivo/mês após confirmar uma fixa. */
const MAX_NEAR_DUP_AMOUNT_REL = 0.02;

function invoiceLineKey(
  date: string,
  description: string | null,
  amount: number
) {
  return `${date.slice(0, 10)}|${(description ?? "").trim().toLowerCase()}|${amount.toFixed(2)}`;
}

function amountRelDiff(a: number, b: number) {
  return Math.abs(a - b) / Math.max(a, b, 0.01);
}

function isInstallmentRow(row: { installment_count?: number | null }) {
  return Number(row.installment_count ?? 0) >= 2;
}

function canonicalDescription(description: string | null | undefined) {
  const stripped = stripInstallmentSuffix(description);
  return (stripped || description || "").trim() || null;
}

function softIdentityKey(
  type: string,
  month: string,
  description: string | null | undefined,
  amount: number
) {
  return `${type}|${month}|${normalizeRecurringTitle(description)}|${amount.toFixed(2)}`;
}

function ofxNotes(
  line: StatementImportLine,
  keptDescription: string | null | undefined
) {
  const base = line.notes?.trim() || "Importado do extrato";
  const ofxName = line.description.trim();
  const kept = (keptDescription ?? "").trim();
  if (!ofxName || !kept) return base;
  if (ofxName.toLowerCase() === kept.toLowerCase()) return base;
  if (base.toLowerCase().includes(ofxName.toLowerCase())) return base;
  return `${base} · OFX: ${ofxName}`.slice(0, 240);
}

/**
 * Planeja o que o import fará com cada linha do extrato:
 * confirmar fixa/parcela pendente, materializar série prevista, inserir novo ou pular.
 */
export function planBankStatementImport(input: {
  accountId: string;
  defaultDueDay: number | null;
  existing: StatementImportExistingRow[];
  lines: StatementImportLine[];
}): StatementImportPlan {
  const { accountId, defaultDueDay, existing, lines } = input;

  const existingKeys = new Set<string>();
  /** Mês + título normalizado + valor (pago ou pendente): evita "Novo" no reimport. */
  const softExistingKeys = new Set<string>();
  const softExistingRows: Array<{
    type: string;
    month: string;
    description: string | null;
    amount: number;
  }> = [];

  for (const row of existing) {
    const amount = Number(row.amount);
    const descriptions = [
      row.description,
      stripInstallmentSuffix(row.description),
    ].filter((value, index, all) => value && all.indexOf(value) === index);
    for (const description of descriptions) {
      existingKeys.add(
        `${row.type}|${invoiceLineKey(String(row.date), description, amount)}`
      );
      const paidOn = row.payment_date
        ? String(row.payment_date).slice(0, 10)
        : null;
      if (paidOn) {
        existingKeys.add(
          `${row.type}|${invoiceLineKey(paidOn, description, amount)}`
        );
      }
    }

    const month = String(row.date).slice(0, 7);
    softExistingKeys.add(
      softIdentityKey(row.type, month, row.description, amount)
    );
    softExistingRows.push({
      type: row.type,
      month,
      description: row.description,
      amount,
    });
    if (row.payment_date) {
      const payMonth = String(row.payment_date).slice(0, 7);
      softExistingKeys.add(
        softIdentityKey(row.type, payMonth, row.description, amount)
      );
      if (payMonth !== month) {
        softExistingRows.push({
          type: row.type,
          month: payMonth,
          description: row.description,
          amount,
        });
      }
    }
  }

  function softMonthExists(
    type: string,
    months: string[],
    description: string,
    amount: number
  ) {
    for (const month of months) {
      if (softExistingKeys.has(softIdentityKey(type, month, description, amount))) {
        return true;
      }
    }
    // Nome próximo + valor quase igual no mesmo mês (reimport com rótulo OFX diferente).
    return softExistingRows.some(
      (row) =>
        row.type === type &&
        months.includes(row.month) &&
        amountRelDiff(row.amount, amount) <= MAX_GENERIC_AMOUNT_REL &&
        recurringTitlesLooselyMatch(row.description, description)
    );
  }

  const recurringBySeries = new Map<
    string,
    { category_id: string | null; description: string | null }
  >();
  const seriesCoveredMonths = new Map<string, Set<string>>();
  type UnpaidScheduled = {
    id: string;
    type: string;
    description: string | null;
    amount: number;
    category_id: string | null;
    seriesKey: string;
    month: string;
    kind: "fixed" | "installment";
  };
  const unpaidScheduled: UnpaidScheduled[] = [];
  type PaidCover = {
    id: string;
    type: string;
    month: string;
    amount: number;
    seriesKey: string;
  };
  const paidScheduledCovers: PaidCover[] = [];

  for (const row of existing) {
    const key = recurringSeriesKey({
      type: row.type,
      account_id: accountId,
      description: row.description,
    });
    if (key.endsWith("|")) continue;
    const month = String(row.date).slice(0, 7);
    const installment = isInstallmentRow(row);
    const scheduled = Boolean(row.is_recurring) || installment;

    if (row.is_paid) {
      if (!seriesCoveredMonths.has(key)) {
        seriesCoveredMonths.set(key, new Set());
      }
      seriesCoveredMonths.get(key)!.add(month);
      if (scheduled) {
        paidScheduledCovers.push({
          id: row.id,
          type: row.type,
          month,
          amount: Number(row.amount),
          seriesKey: key,
        });
      }
    }

    if (scheduled && !row.is_paid) {
      unpaidScheduled.push({
        id: row.id,
        type: row.type,
        description: row.description,
        amount: Number(row.amount),
        category_id: row.category_id,
        seriesKey: key,
        month,
        kind: installment ? "installment" : "fixed",
      });
    }
  }

  // Template de fixa = ocorrência recorrente mais recente (parcelas casam só via unpaid).
  const latestTemplateDate = new Map<string, string>();
  for (const row of existing) {
    if (!row.is_recurring) continue;
    const key = recurringSeriesKey({
      type: row.type,
      account_id: accountId,
      description: row.description,
    });
    if (key.endsWith("|")) continue;
    const rowDate = String(row.date).slice(0, 10);
    const prev = latestTemplateDate.get(key);
    if (!prev || rowDate > prev) {
      latestTemplateDate.set(key, rowDate);
      recurringBySeries.set(key, {
        category_id: row.category_id,
        description: row.description,
      });
    }
  }

  function findRecurringSeries(description: string, exactKey: string) {
    const exact = recurringBySeries.get(exactKey);
    if (exact) return { key: exactKey, ...exact };
    for (const [key, meta] of recurringBySeries) {
      if (recurringTitlesLooselyMatch(meta.description, description)) {
        return { key, ...meta };
      }
    }
    return null;
  }

  function markSeriesCovered(seriesKey: string, month: string) {
    if (!seriesCoveredMonths.has(seriesKey)) {
      seriesCoveredMonths.set(seriesKey, new Set());
    }
    seriesCoveredMonths.get(seriesKey)!.add(month);
  }

  type FreshLine = StatementImportLine & { index: number };
  const fresh: FreshLine[] = [];
  const skipped: StatementImportPlanItem[] = [];

  lines.forEach((line, index) => {
    const dueDate = applyDefaultDueDay(line.date, defaultDueDay);
    const dueMonth = dueDate.slice(0, 7);
    const paymentMonth = line.date.slice(0, 7);
    const dupKey = `${line.type}|${invoiceLineKey(line.date, line.description, line.amount)}`;

    if (
      existingKeys.has(dupKey) ||
      softMonthExists(
        line.type,
        [dueMonth, paymentMonth],
        line.description,
        line.amount
      )
    ) {
      skipped.push({ status: "skip", line, reason: "duplicate" });
      return;
    }
    fresh.push({ ...line, index });
  });

  type Enriched = {
    index: number;
    line: StatementImportLine;
    seriesKey: string;
    series: ReturnType<typeof findRecurringSeries>;
    dueDate: string;
    dueMonth: string;
    paymentMonth: string;
  };

  const enriched: Enriched[] = fresh.map((line) => {
    const seriesKey = recurringSeriesKey({
      type: line.type,
      account_id: accountId,
      description: line.description,
    });
    const dueDate = applyDefaultDueDay(line.date, defaultDueDay);
    return {
      index: line.index,
      line,
      seriesKey,
      series: findRecurringSeries(line.description, seriesKey),
      dueDate,
      dueMonth: dueDate.slice(0, 7),
      paymentMonth: line.date.slice(0, 7),
    };
  });

  type MatchPair = {
    lineIndex: number;
    unpaidId: string;
    rel: number;
    priority: number; // 0 nome/série, 1 valor único no mês, 2 rótulo genérico
  };
  const pairs: MatchPair[] = [];

  for (const item of enriched) {
    if (isCreditInvoicePaymentDescription(item.line.description)) continue;
    const generic = isPaymentActionLabel(item.line.description);
    const monthUnpaid = unpaidScheduled.filter(
      (unpaid) =>
        unpaid.type === item.line.type &&
        (unpaid.month === item.dueMonth || unpaid.month === item.paymentMonth)
    );

    for (const unpaid of monthUnpaid) {
      const seriesHit =
        item.seriesKey === unpaid.seriesKey ||
        item.series?.key === unpaid.seriesKey ||
        recurringTitlesLooselyMatch(unpaid.description, item.line.description);

      const rel = amountRelDiff(unpaid.amount, item.line.amount);

      if (seriesHit) {
        if (rel > MAX_NAMED_AMOUNT_REL) continue;
        pairs.push({
          lineIndex: item.index,
          unpaidId: unpaid.id,
          rel,
          priority: 0,
        });
        continue;
      }

      if (generic) {
        if (rel > MAX_GENERIC_AMOUNT_REL) continue;
        pairs.push({
          lineIndex: item.index,
          unpaidId: unpaid.id,
          rel,
          priority: 2,
        });
      }
    }

    // Valor único entre as pendentes do mês: casa mesmo com nome diferente.
    const amountHits = monthUnpaid.filter(
      (unpaid) =>
        amountRelDiff(unpaid.amount, item.line.amount) <= MAX_GENERIC_AMOUNT_REL
    );
    if (amountHits.length === 1 && !generic) {
      const unpaid = amountHits[0];
      const rel = amountRelDiff(unpaid.amount, item.line.amount);
      pairs.push({
        lineIndex: item.index,
        unpaidId: unpaid.id,
        rel,
        priority: 1,
      });
    }
  }

  pairs.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.rel !== b.rel) return a.rel - b.rel;
    return a.lineIndex - b.lineIndex;
  });

  const lineToUnpaid = new Map<number, UnpaidScheduled>();
  const unpaidById = new Map(unpaidScheduled.map((row) => [row.id, row]));
  const consumedUnpaidIds = new Set<string>();

  for (const pair of pairs) {
    if (lineToUnpaid.has(pair.lineIndex)) continue;
    if (consumedUnpaidIds.has(pair.unpaidId)) continue;
    const unpaid = unpaidById.get(pair.unpaidId);
    if (!unpaid) continue;
    consumedUnpaidIds.add(pair.unpaidId);
    lineToUnpaid.set(pair.lineIndex, unpaid);
  }

  const consumedPaidCoverIds = new Set<string>();
  const planned: StatementImportPlanItem[] = [...skipped];
  const ordered = [...enriched].sort((a, b) => a.index - b.index);
  const confirmedInPlan: Array<{
    type: string;
    month: string;
    amount: number;
    seriesKey: string;
  }> = [];

  for (const item of ordered) {
    const { line, seriesKey, dueDate, dueMonth } = item;

    // Extrato da corrente: "Pagamento de fatura" quita o cartão (não vira despesa).
    if (isCreditInvoicePaymentDescription(line.description)) {
      planned.push({
        status: "pay_invoice",
        line,
        dueDate,
        dueMonth,
      });
      continue;
    }

    let series = item.series;
    const unpaidMatch = lineToUnpaid.get(item.index) ?? null;

    if (unpaidMatch && !series) {
      series = {
        key: unpaidMatch.seriesKey,
        ...(recurringBySeries.get(unpaidMatch.seriesKey) ?? {
          category_id: unpaidMatch.category_id,
          description: unpaidMatch.description,
        }),
      };
    }

    if (unpaidMatch) {
      markSeriesCovered(unpaidMatch.seriesKey, dueMonth);
      paidScheduledCovers.push({
        id: unpaidMatch.id,
        type: unpaidMatch.type,
        month: dueMonth,
        amount: line.amount,
        seriesKey: unpaidMatch.seriesKey,
      });
      confirmedInPlan.push({
        type: unpaidMatch.type,
        month: dueMonth,
        amount: line.amount,
        seriesKey: unpaidMatch.seriesKey,
      });
      planned.push({
        status: "confirm_unpaid",
        line,
        unpaidId: unpaidMatch.id,
        kind: unpaidMatch.kind,
        seriesKey: unpaidMatch.seriesKey,
        keepDescription: canonicalDescription(unpaidMatch.description),
        categoryId: unpaidMatch.category_id,
        previousAmount: unpaidMatch.amount,
        dueDate,
        dueMonth,
      });
      continue;
    }

    if (isPaymentActionLabel(line.description)) {
      let bestCover: PaidCover | null = null;
      let bestRel = Number.POSITIVE_INFINITY;
      for (const cover of paidScheduledCovers) {
        if (consumedPaidCoverIds.has(cover.id)) continue;
        if (cover.type !== line.type) continue;
        if (cover.month !== dueMonth && cover.month !== item.paymentMonth) {
          continue;
        }
        const rel = amountRelDiff(cover.amount, line.amount);
        if (rel > MAX_GENERIC_AMOUNT_REL) continue;
        if (rel < bestRel) {
          bestRel = rel;
          bestCover = cover;
        }
      }
      if (bestCover) {
        consumedPaidCoverIds.add(bestCover.id);
        planned.push({
          status: "skip_covered",
          line,
          reason: "generic_paid_cover",
          dueDate,
          dueMonth,
        });
        continue;
      }
    }

    const resolvedSeriesKey = series?.key ?? seriesKey;
    const alreadyCovered =
      seriesCoveredMonths.get(resolvedSeriesKey)?.has(dueMonth) ?? false;

    if (series && alreadyCovered) {
      planned.push({
        status: "skip_covered",
        line,
        reason: "already_paid_series",
        dueDate,
        dueMonth,
      });
      markSeriesCovered(resolvedSeriesKey, dueMonth);
      continue;
    }

    // Pago com mesmo valor + série frouxa no mês (reimport / nome alternativo).
    const paidTwin = paidScheduledCovers.find(
      (cover) =>
        cover.type === line.type &&
        (cover.month === dueMonth || cover.month === item.paymentMonth) &&
        amountRelDiff(cover.amount, line.amount) <= MAX_GENERIC_AMOUNT_REL &&
        (cover.seriesKey === resolvedSeriesKey ||
          recurringTitlesLooselyMatch(
            recurringBySeries.get(cover.seriesKey)?.description,
            line.description
          ))
    );
    if (paidTwin) {
      planned.push({
        status: "skip_covered",
        line,
        reason: "already_paid_series",
        dueDate,
        dueMonth,
      });
      continue;
    }

    if (series && !alreadyCovered) {
      // Materializa só fixa prevista (nome canônico). Parcelas pendentes já casaram acima.
      markSeriesCovered(resolvedSeriesKey, dueMonth);
      paidScheduledCovers.push({
        id: `series:${resolvedSeriesKey}:${dueMonth}`,
        type: line.type,
        month: dueMonth,
        amount: line.amount,
        seriesKey: resolvedSeriesKey,
      });
      confirmedInPlan.push({
        type: line.type,
        month: dueMonth,
        amount: line.amount,
        seriesKey: resolvedSeriesKey,
      });
      planned.push({
        status: "confirm_series",
        line,
        seriesKey: resolvedSeriesKey,
        keepDescription: canonicalDescription(series.description),
        categoryId: series.category_id,
        dueDate,
        dueMonth,
      });
      continue;
    }

    planned.push({
      status: "insert",
      line,
      asRecurring: false,
      seriesKey: resolvedSeriesKey,
      keepDescription: null,
      categoryId: null,
      dueDate,
      dueMonth,
    });
  }

  // Segunda passagem: inserts que espelham um confirm do mesmo arquivo.
  const finalized = planned.map((item) => {
    if (item.status !== "insert") return item;
    const twin = confirmedInPlan.find(
      (cover) =>
        cover.type === item.line.type &&
        (cover.month === item.dueMonth ||
          cover.month === item.line.date.slice(0, 7)) &&
        amountRelDiff(cover.amount, item.line.amount) <= MAX_NEAR_DUP_AMOUNT_REL
    );
    if (!twin) return item;
    return {
      status: "skip_covered" as const,
      line: item.line,
      reason: "near_duplicate" as const,
      dueDate: item.dueDate,
      dueMonth: item.dueMonth,
    };
  });

  const confirm = finalized.filter(
    (item) =>
      item.status === "confirm_unpaid" ||
      item.status === "confirm_series" ||
      item.status === "pay_invoice"
  ).length;
  const insert = finalized.filter((item) => item.status === "insert").length;
  const skip = finalized.filter(
    (item) => item.status === "skip" || item.status === "skip_covered"
  ).length;

  return {
    items: finalized,
    stats: {
      total: finalized.length,
      skip,
      confirm,
      insert,
    },
  };
}

export function notesForImportPlanItem(
  item: Extract<
    StatementImportPlanItem,
    { status: "confirm_unpaid" | "confirm_series" | "insert" }
  >
) {
  if (item.status === "insert") {
    return item.line.notes?.trim() || "Importado do extrato";
  }
  return ofxNotes(item.line, item.keepDescription);
}
