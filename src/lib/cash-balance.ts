import {
  isImportedInvoiceNote,
  isPreviousImportedInstallment,
} from "@/lib/invoice-import";
import { lastDayOfMonth, toISODate } from "@/lib/credit-invoice";

type CashAccount = {
  id: string;
  type: string;
  initial_balance: number | string;
};

type BalanceTransaction = {
  account_id: string;
  type: string;
  amount: number | string;
  is_paid: boolean;
  date: string;
  payment_date?: string | null;
  description?: string | null;
  notes?: string | null;
};

/** Data que move o caixa: pagamento efetivo, senão o vencimento. */
export function cashMovementDate(tx: {
  date: string;
  payment_date?: string | null;
  is_paid?: boolean;
}) {
  if (tx.payment_date) return tx.payment_date.slice(0, 10);
  return tx.date.slice(0, 10);
}

/** Data-limite inclusiva para o saldo do mês financeiro selecionado. */
export function asOfDateForFinanceMonth(year: number, monthIndex0: number) {
  const end = toISODate(
    new Date(year, monthIndex0, lastDayOfMonth(year, monthIndex0), 12)
  );
  const now = new Date();
  const today = toISODate(now);

  if (now.getFullYear() === year && now.getMonth() === monthIndex0) {
    return today < end ? today : end;
  }

  if (
    year > now.getFullYear() ||
    (year === now.getFullYear() && monthIndex0 > now.getMonth())
  ) {
    return today;
  }

  return end;
}

/**
 * Saldo inicial da Nubank corrente vale como abertura de dezembro/2026.
 * Meses anteriores somam só os lançamentos; a partir de dezembro soma
 * initial_balance + movimentos desde 01/12 (sem recontar novembro).
 */
export const CASH_INITIAL_BALANCE_FROM = "2026-12-01";

/**
 * Saldo das contas-caixa no fim de `asOfDate` (mesma regra do sync de saldo).
 * Não usa current_balance ao vivo — assim um mês passado não “puxa” receitas futuras.
 */
export function computeCashBalanceAsOf(
  accounts: CashAccount[],
  transactions: BalanceTransaction[],
  asOfDate: string
) {
  const cashAccounts = accounts.filter((account) => account.type !== "credit");
  const creditIds = new Set(
    accounts.filter((account) => account.type === "credit").map((account) => account.id)
  );
  const cashIds = new Set(cashAccounts.map((account) => account.id));
  const paymentAccountId = cashAccounts[0]?.id ?? null;
  const useInitial = asOfDate >= CASH_INITIAL_BALANCE_FROM;

  const deltaByAccount = new Map<string, number>();
  let paidCreditExpenses = 0;

  for (const tx of transactions) {
    if (!tx.is_paid) continue;
    const txDate = cashMovementDate(tx);
    if (txDate > asOfDate) continue;
    // Com saldo inicial de dezembro, movimentos anteriores já estão “dentro” dele.
    if (useInitial && txDate < CASH_INITIAL_BALANCE_FROM) continue;
    if (tx.type !== "income" && tx.type !== "expense" && tx.type !== "transfer") {
      continue;
    }

    const amount = Number(tx.amount);

    if (creditIds.has(tx.account_id)) {
      if (
        tx.type === "expense" &&
        !isPreviousImportedInstallment(tx.notes) &&
        !isImportedInvoiceNote(tx.notes)
      ) {
        paidCreditExpenses += amount;
      }
      continue;
    }

    if (!cashIds.has(tx.account_id)) continue;

    if (
      tx.type === "transfer" &&
      String(tx.description ?? "").toLowerCase().startsWith("pagamento fatura")
    ) {
      continue;
    }

    const current = deltaByAccount.get(tx.account_id) ?? 0;
    if (tx.type === "income") {
      deltaByAccount.set(tx.account_id, current + amount);
    } else {
      deltaByAccount.set(tx.account_id, current - amount);
    }
  }

  if (paymentAccountId && paidCreditExpenses > 0) {
    const current = deltaByAccount.get(paymentAccountId) ?? 0;
    deltaByAccount.set(paymentAccountId, current - paidCreditExpenses);
  }

  return cashAccounts.reduce((sum, account) => {
    const initial = useInitial ? Number(account.initial_balance) : 0;
    return sum + initial + (deltaByAccount.get(account.id) ?? 0);
  }, 0);
}
