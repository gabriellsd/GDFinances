import {
  isPixCreditDescription,
  pixCreditMirrorKey,
  stripPixCreditPrefix,
} from "@/lib/credit-invoice";
import type { ExpandedInvoiceLine } from "@/lib/invoice-import";
import { normalizeRecurringTitle } from "@/lib/recurring-transactions";
import { stripInstallmentSuffix } from "@/lib/transaction-description";

export type CreditInvoiceExistingRow = {
  id: string;
  date: string;
  description: string | null;
  amount: number | string;
  is_paid: boolean | null;
  installment_count?: number | null;
  installment_current?: number | null;
};

export type CreditInvoicePlanItem =
  | {
      status: "skip";
      line: ExpandedInvoiceLine;
      reason: "duplicate";
    }
  | {
      status: "skip_covered";
      line: ExpandedInvoiceLine;
      reason: "pix_mirror" | "near_duplicate";
    }
  | {
      status: "insert";
      line: ExpandedInvoiceLine;
    };

export type CreditInvoiceImportPlan = {
  items: CreditInvoicePlanItem[];
  stats: {
    total: number;
    skip: number;
    confirm: number;
    insert: number;
  };
};

function lineKey(date: string, description: string | null, amount: number) {
  return `${date.slice(0, 10)}|${(description ?? "").trim().toLowerCase()}|${amount.toFixed(2)}`;
}

function softMonthKey(date: string, description: string | null, amount: number) {
  return `${date.slice(0, 7)}|${normalizeRecurringTitle(description)}|${amount.toFixed(2)}`;
}

function installmentIdentityKey(
  description: string | null,
  amount: number
): string | null {
  const raw = stripPixCreditPrefix((description ?? "").trim());
  const parcel =
    /parcela\s+(\d+)\s*\/\s*(\d+)/i.exec(raw) ??
    /(?:^|[\s\-])(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/.exec(raw);
  if (!parcel) return null;
  const current = Number(parcel[1]);
  const total = Number(parcel[2]);
  if (
    !Number.isInteger(current) ||
    !Number.isInteger(total) ||
    current < 1 ||
    total < 2 ||
    current > total
  ) {
    return null;
  }
  const base = raw
    .replace(/\s*-\s*parcela\s+\d+\s*\/\s*\d+/i, "")
    .replace(/\s*-\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/i, "")
    .trim()
    .toLowerCase();
  return `${base}|${current}/${total}|${amount.toFixed(2)}`;
}

/**
 * Mesma ideia do extrato da corrente: pular o que já existe (exato/frouxo/Pix),
 * inserir só o que é novo — sem duplicar na fatura.
 */
export function planCreditInvoiceImport(input: {
  existing: CreditInvoiceExistingRow[];
  lines: ExpandedInvoiceLine[];
}): CreditInvoiceImportPlan {
  const existingKeys = new Set<string>();
  const softKeys = new Set<string>();
  const installmentKeys = new Set<string>();
  const mirrorKeys = new Set<string>();

  for (const row of input.existing) {
    const amount = Number(row.amount);
    const descriptions = [
      row.description,
      stripInstallmentSuffix(row.description),
      stripPixCreditPrefix(row.description ?? ""),
    ].filter((value, index, all) => value && all.indexOf(value) === index);

    for (const description of descriptions) {
      existingKeys.add(lineKey(String(row.date), description, amount));
      softKeys.add(softMonthKey(String(row.date), description, amount));
      mirrorKeys.add(
        pixCreditMirrorKey(String(row.date), description ?? "", amount)
      );
      const installmentKey = installmentIdentityKey(description, amount);
      if (installmentKey) installmentKeys.add(installmentKey);
    }
  }

  // 1) Dentro do arquivo: remove espelhos Pix no Crédito (fica a linha sem prefixo).
  const preferred: ExpandedInvoiceLine[] = [];
  const fileMirrorKeys = new Map<string, number>();
  for (const line of input.lines) {
    const key = pixCreditMirrorKey(line.date, line.description, line.amount);
    const prev = fileMirrorKeys.get(key);
    if (prev == null) {
      fileMirrorKeys.set(key, preferred.length);
      preferred.push(line);
      continue;
    }
    const current = preferred[prev];
    if (
      isPixCreditDescription(current.description) &&
      !isPixCreditDescription(line.description)
    ) {
      preferred[prev] = line;
    }
  }

  const planned: CreditInvoicePlanItem[] = [];
  const seenInPlan = new Set<string>();
  const seenSoft = new Set<string>();
  const seenInstallment = new Set<string>();
  const seenMirror = new Set<string>();

  for (const line of preferred) {
    const exact = lineKey(line.date, line.description, line.amount);
    const soft = softMonthKey(line.date, line.description, line.amount);
    const installment = installmentIdentityKey(line.description, line.amount);
    const mirror = pixCreditMirrorKey(line.date, line.description, line.amount);

    if (
      existingKeys.has(exact) ||
      softKeys.has(soft) ||
      (installment && installmentKeys.has(installment)) ||
      mirrorKeys.has(mirror)
    ) {
      planned.push({ status: "skip", line, reason: "duplicate" });
      continue;
    }

    if (
      seenInPlan.has(exact) ||
      seenSoft.has(soft) ||
      (installment && seenInstallment.has(installment)) ||
      seenMirror.has(mirror)
    ) {
      planned.push({
        status: "skip_covered",
        line,
        reason: isPixCreditDescription(line.description)
          ? "pix_mirror"
          : "near_duplicate",
      });
      continue;
    }

    // Espelho Pix de algo que já existe no banco → coberto, não inserir.
    if (isPixCreditDescription(line.description) && mirrorKeys.has(mirror)) {
      planned.push({
        status: "skip_covered",
        line,
        reason: "pix_mirror",
      });
      continue;
    }

    seenInPlan.add(exact);
    seenSoft.add(soft);
    seenMirror.add(mirror);
    if (installment) seenInstallment.add(installment);

    planned.push({ status: "insert", line });
  }

  // Linhas descartadas no merge Pix do arquivo (a versão Pix quando havia as duas).
  const preferredSet = new Set(preferred);
  for (const line of input.lines) {
    if (preferredSet.has(line)) continue;
    planned.push({
      status: "skip_covered",
      line,
      reason: "pix_mirror",
    });
  }

  const insert = planned.filter((item) => item.status === "insert").length;
  const skip = planned.length - insert;

  return {
    items: planned,
    stats: {
      total: planned.length,
      skip,
      confirm: 0,
      insert,
    },
  };
}
