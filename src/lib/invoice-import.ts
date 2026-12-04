import {
  extractCounterpartyBankDetails,
  formatBankImportNotes,
  inferPaymentMethodFromDescription,
  shortenTransactionDescription,
} from "@/lib/transaction-description";
import type { PaymentMethod } from "@/types";

export type InvoiceLine = {
  date: string;
  description: string;
  amount: number;
};

/** Parcela já vencida, criada só para histórico. Não entra nos totais. */
export const PREVIOUS_INSTALLMENT_NOTE = "Parcela anterior importada";

/** Lançamento importado do OFX da fatura. */
export const IMPORTED_INVOICE_NOTE = "Importado da fatura";

export type InstallmentSlot = "previous" | "current" | "future";

export type ExpandedInvoiceLine = InvoiceLine & {
  slot: InstallmentSlot;
  installmentCurrent: number | null;
  installmentCount: number | null;
};

export function isPreviousImportedInstallment(notes: string | null | undefined) {
  return (notes ?? "").includes(PREVIOUS_INSTALLMENT_NOTE);
}

/** Não deve descontar de novo na conta corrente ao sincronizar saldo. */
export function isImportedInvoiceNote(notes: string | null | undefined) {
  return String(notes ?? "").trim() === IMPORTED_INVOICE_NOTE;
}

export function expandInvoiceInstallments(lines: InvoiceLine[]): ExpandedInvoiceLine[] {
  const seen = new Set<string>();
  const expanded: ExpandedInvoiceLine[] = [];

  for (const line of lines) {
    const marker = findInstallmentMarker(line.description);
    if (!marker) {
      pushExpanded(expanded, seen, {
        ...line,
        slot: "current",
        installmentCurrent: null,
        installmentCount: null,
      });
      continue;
    }

    for (let number = 1; number <= marker.total; number += 1) {
      const slot: InstallmentSlot =
        number < marker.current
          ? "previous"
          : number > marker.current
            ? "future"
            : "current";
      pushExpanded(expanded, seen, {
        date: addMonthsISO(line.date, number - marker.current),
        description: rewriteInstallment(line.description, marker, number),
        amount: line.amount,
        slot,
        installmentCurrent: number,
        installmentCount: marker.total,
      });
    }
  }

  return expanded.slice(0, 2000);
}

type RawLine = {
  date: string;
  description: string;
  amount: number;
  credit: boolean;
};

/** Ruído de fatura/extrato que não vira lançamento. */
const SKIP_DESCRIPTION =
  /^(pagamento recebido|saldo(\s+(anterior|devedor))?|total da fatura|fatura anterior)\b/i;

/** Pagamento da fatura do cartão no extrato da conta corrente. */
const INVOICE_PAYMENT_DESCRIPTION =
  /^(pagamento(\s+de)?\s+fatura|pagto(\s+de)?\s+fatura)\b/i;

export function isCreditInvoicePaymentDescription(
  description: string | null | undefined
) {
  return INVOICE_PAYMENT_DESCRIPTION.test((description ?? "").trim());
}

export type BankStatementLine = InvoiceLine & {
  type: "income" | "expense";
  paymentMethod: PaymentMethod | null;
  notes?: string | null;
};

export function parseInvoiceStatement(raw: string): InvoiceLine[] {
  return toExpenses(parseRawStatement(raw)).slice(0, 400);
}

export function parseBankStatement(raw: string): BankStatementLine[] {
  const seen = new Set<string>();
  const result: BankStatementLine[] = [];

  for (const line of parseRawStatement(raw)) {
    if (line.amount === 0) continue;
    const rawDescription = line.description.trim();
    if (SKIP_DESCRIPTION.test(rawDescription)) continue;

    const amount = roundMoney(Math.abs(line.amount));
    if (amount <= 0 || amount > 10_000_000) continue;

    const originalDescription = line.description || "Lançamento";
    // Pagamento de fatura: mantém o rótulo canônico p/ o import quitar o cartão.
    if (isCreditInvoicePaymentDescription(originalDescription)) {
      const key = `${line.date}|expense|pagamento de fatura|${amount.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        date: line.date,
        description: "Pagamento de fatura",
        amount,
        type: "expense",
        paymentMethod: "debit",
        notes: "Pagamento de fatura (extrato)",
      });
      continue;
    }

    const type: "income" | "expense" =
      line.credit || line.amount > 0 ? "income" : "expense";
    const description =
      shortenTransactionDescription(originalDescription, {
        keepBank: type === "income",
      }) || "Lançamento";
    const paymentMethod = inferPaymentMethodFromDescription(originalDescription);
    const bankDetails =
      type === "income"
        ? extractCounterpartyBankDetails(originalDescription)
        : null;
    const notes =
      type === "income" ? formatBankImportNotes(bankDetails) : null;
    const key = `${line.date}|${type}|${description.toLowerCase()}|${amount.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      date: line.date,
      description,
      amount,
      type,
      paymentMethod,
      notes,
    });
  }

  return result.slice(0, 400);
}

function parseRawStatement(raw: string): RawLine[] {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  return text.includes("<STMTTRN") || text.includes("<OFX")
    ? parseOfx(text)
    : parseTable(text);
}

function toExpenses(lines: RawLine[]): InvoiceLine[] {
  const usable = lines.filter(
    (line) =>
      line.amount !== 0 &&
      !line.credit &&
      !SKIP_DESCRIPTION.test(line.description.trim()) &&
      !isCreditInvoicePaymentDescription(line.description)
  );

  const negatives = usable.filter((line) => line.amount < 0);
  const positives = usable.filter((line) => line.amount > 0);
  const chosen =
    negatives.length > positives.length
      ? negatives
      : positives.length > 0
        ? positives
        : negatives;

  const seen = new Set<string>();
  const result: InvoiceLine[] = [];

  for (const line of chosen) {
    const amount = roundMoney(Math.abs(line.amount));
    if (amount <= 0 || amount > 10_000_000) continue;
    const description = (line.description || "Lançamento").slice(0, 180);
    const key = `${line.date}|${description.toLowerCase()}|${amount.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ date: line.date, description, amount });
  }

  return result;
}

function parseOfx(text: string): RawLine[] {
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const lines: RawLine[] = [];

  for (const block of blocks) {
    const body = block.split(/<\/STMTTRN>/i)[0] ?? block;
    const date = parseDate(tagValue(body, "DTPOSTED") ?? "");
    const amount = parseAmount(tagValue(body, "TRNAMT") ?? "");
    if (!date || amount == null) continue;
    const description = (
      tagValue(body, "MEMO") ||
      tagValue(body, "NAME") ||
      "Lançamento"
    )
      .replace(/\s+/g, " ")
      .trim();
    const trnType = (tagValue(body, "TRNTYPE") ?? "").toUpperCase();
    lines.push({
      date,
      description,
      amount,
      credit: trnType === "CREDIT",
    });
  }

  return lines;
}

function tagValue(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
  return match?.[1]?.trim() ?? null;
}

function parseTable(text: string): RawLine[] {
  const rows = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (rows.length === 0) return [];

  const delimiter = detectDelimiter(rows[0]);
  const lines: RawLine[] = [];

  for (const row of rows) {
    const cells = splitDelimited(row, delimiter).filter((cell) => cell.length > 0);
    const parsed = cells.length > 1 ? parseRow(cells) : null;
    const line = parsed ?? parseLooseLine(row);
    if (line) lines.push(line);
  }

  return lines;
}

function detectDelimiter(line: string) {
  const candidates = [";", ",", "\t", "|"] as const;
  let best: (typeof candidates)[number] = ",";
  let bestCount = 1;

  for (const candidate of candidates) {
    const count = splitDelimited(line, candidate).length;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }

  return best;
}

function splitDelimited(line: string, delimiter: string) {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  cells.push(current.trim());
  return cells;
}

function parseRow(cells: string[]): RawLine | null {
  let date: string | null = null;
  let dateIndex = -1;
  const amountIndexes: number[] = [];

  cells.forEach((cell, index) => {
    if (!date) {
      const parsedDate = parseDate(cell);
      if (parsedDate) {
        date = parsedDate;
        dateIndex = index;
        return;
      }
    }
    if (parseAmount(cell) != null) amountIndexes.push(index);
  });

  if (!date || amountIndexes.length === 0) return null;

  const amountIndex = amountIndexes[amountIndexes.length - 1];
  const amount = parseAmount(cells[amountIndex]);
  if (amount == null) return null;

  const description = cells
    .filter((_, index) => index !== dateIndex && index !== amountIndex)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return { date, description, amount, credit: false };
}

function parseLooseLine(line: string): RawLine | null {
  const dateMatch = line.match(
    /^(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}-\d{2}-\d{2})\b/
  );
  const amountMatch = line.match(/(R\$\s*)?-?\(?\d[\d.\s]*,\d{2}\)?\s*$/i);
  if (!dateMatch || !amountMatch || amountMatch.index == null) return null;

  const date = parseDate(dateMatch[1]);
  const amount = parseAmount(amountMatch[0]);
  if (!date || amount == null) return null;

  const description = line
    .slice(dateMatch[0].length, amountMatch.index)
    .replace(/\s+/g, " ")
    .trim();

  return { date, description, amount, credit: false };
}

function parseDate(raw: string): string | null {
  const value = raw.trim().replace(/^\[|\]$/g, "");
  if (!value) return null;

  if (/^\d{8}/.test(value)) {
    const compact = value.match(/^(\d{4})(\d{2})(\d{2})/);
    if (compact) {
      return isoDate(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    }
  }

  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  const local = value.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (!local) return null;

  const year = expandYear(Number(local[3]));
  return isoDate(year, Number(local[2]), Number(local[1]));
}

function expandYear(year: number) {
  if (year >= 100) return year;
  return year >= 70 ? 1900 + year : 2000 + year;
}

function isoDate(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseAmount(raw: string): number | null {
  let value = raw.trim();
  if (!value || parseDate(value)) return null;
  if (!/\d/.test(value)) return null;

  const withoutCurrency = value.replace(/R\$/gi, "").trim();
  if (/[a-zA-Z]/.test(withoutCurrency)) return null;

  const negative = /^\(.*\)$/.test(withoutCurrency) || withoutCurrency.startsWith("-");
  value = withoutCurrency.replace(/[()\s]/g, "").replace(/^-/, "");
  if (!value) return null;

  const lastComma = value.lastIndexOf(",");
  const lastDot = value.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    value =
      lastComma > lastDot
        ? value.replace(/\./g, "").replace(",", ".")
        : value.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const [, decimals = ""] = value.split(",");
    value =
      value.split(",").length === 2 && decimals.length <= 2
        ? `${value.slice(0, lastComma).replace(/\./g, "")}.${decimals}`
        : value.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const parts = value.split(".");
    const decimals = parts[parts.length - 1] ?? "";
    value =
      parts.length === 2 && decimals.length <= 2
        ? value
        : value.replace(/\./g, "");
  }

  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return negative ? -Math.abs(amount) : amount;
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function findInstallmentMarker(description: string) {
  const matches = description.matchAll(/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/g);
  let found: { current: number; total: number; start: number; end: number } | null =
    null;

  for (const match of matches) {
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (
      !Number.isInteger(current) ||
      !Number.isInteger(total) ||
      current < 1 ||
      total < 2 ||
      total > 48 ||
      current > total ||
      match.index == null
    ) {
      continue;
    }
    found = {
      current,
      total,
      start: match.index,
      end: match.index + match[0].length,
    };
  }

  return found;
}

function rewriteInstallment(
  description: string,
  marker: { start: number; end: number; total: number },
  current: number
) {
  return `${description.slice(0, marker.start)}${current}/${marker.total}${description.slice(marker.end)}`
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function addMonthsISO(iso: string, months: number) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const target = new Date(year, month - 1 + months, 1, 12);
  const lastDay = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0
  ).getDate();
  target.setDate(Math.min(day, lastDay));
  const nextYear = target.getFullYear();
  const nextMonth = String(target.getMonth() + 1).padStart(2, "0");
  const nextDay = String(target.getDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

function pushExpanded(
  expanded: ExpandedInvoiceLine[],
  seen: Set<string>,
  line: ExpandedInvoiceLine
) {
  const key = `${line.date}|${line.description.toLowerCase()}|${line.amount.toFixed(2)}`;
  if (seen.has(key)) return;
  seen.add(key);
  expanded.push(line);
}
