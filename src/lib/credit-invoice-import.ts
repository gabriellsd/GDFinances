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
  // Cada linha existente cobre no máximo uma linha do arquivo: três cobranças
  // iguais no mês (ex.: Apple 59,90) com uma só no banco → insere as outras duas.
  const strongIndex = new Map<string, number[]>();
  const softIndex = new Map<string, number[]>();
  const mirrorKeys = new Set<string>();

  const indexRow = (map: Map<string, number[]>, key: string, rowIndex: number) => {
    const list = map.get(key);
    if (!list) map.set(key, [rowIndex]);
    else if (!list.includes(rowIndex)) list.push(rowIndex);
  };

  input.existing.forEach((row, rowIndex) => {
    const amount = Number(row.amount);
    const descriptions = [
      row.description,
      stripInstallmentSuffix(row.description),
      stripPixCreditPrefix(row.description ?? ""),
    ].filter((value, index, all) => value && all.indexOf(value) === index);

    for (const description of descriptions) {
      indexRow(strongIndex, `e|${lineKey(String(row.date), description, amount)}`, rowIndex);
      indexRow(softIndex, softMonthKey(String(row.date), description, amount), rowIndex);
      const mirror = pixCreditMirrorKey(String(row.date), description ?? "", amount);
      mirrorKeys.add(mirror);
      indexRow(strongIndex, `m|${mirror}`, rowIndex);
      const installmentKey = installmentIdentityKey(description, amount);
      if (installmentKey) indexRow(strongIndex, `i|${installmentKey}`, rowIndex);
    }
  });

  const consumedRows = new Set<number>();
  const takeRow = (map: Map<string, number[]>, keys: string[]) => {
    for (const key of keys) {
      const rowIndex = map.get(key)?.find((index) => !consumedRows.has(index));
      if (rowIndex != null) {
        consumedRows.add(rowIndex);
        return true;
      }
    }
    return false;
  };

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

  const lineKeys = preferred.map((line) => {
    const installment = installmentIdentityKey(line.description, line.amount);
    const mirror = pixCreditMirrorKey(line.date, line.description, line.amount);
    return {
      exact: lineKey(line.date, line.description, line.amount),
      soft: softMonthKey(line.date, line.description, line.amount),
      installment,
      mirror,
      strong: [
        `e|${lineKey(line.date, line.description, line.amount)}`,
        ...(installment ? [`i|${installment}`] : []),
        `m|${mirror}`,
      ],
    };
  });

  const matchedExisting = new Set<number>();
  lineKeys.forEach((keys, index) => {
    if (takeRow(strongIndex, keys.strong)) matchedExisting.add(index);
  });
  lineKeys.forEach((keys, index) => {
    if (matchedExisting.has(index)) return;
    if (takeRow(softIndex, [keys.soft])) matchedExisting.add(index);
  });

  const planned: CreditInvoicePlanItem[] = [];
  const seenInPlan = new Set<string>();
  const seenInstallment = new Set<string>();
  const seenMirror = new Set<string>();

  preferred.forEach((line, index) => {
    const { exact, installment, mirror } = lineKeys[index];

    if (matchedExisting.has(index)) {
      planned.push({ status: "skip", line, reason: "duplicate" });
      return;
    }

    if (
      seenInPlan.has(exact) ||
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
      return;
    }

    // Espelho Pix de algo que já existe no banco → coberto, não inserir.
    if (isPixCreditDescription(line.description) && mirrorKeys.has(mirror)) {
      planned.push({
        status: "skip_covered",
        line,
        reason: "pix_mirror",
      });
      return;
    }

    seenInPlan.add(exact);
    seenMirror.add(mirror);
    if (installment) seenInstallment.add(installment);

    planned.push({ status: "insert", line });
  });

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
