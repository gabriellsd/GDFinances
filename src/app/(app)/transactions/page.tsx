import {
  listAccounts,
  syncCashBalancesFromTransactions,
} from "@/features/accounts/actions";
import { listCategories } from "@/features/categories/actions";
import { listPaymentMethods } from "@/features/payment-methods/actions";
import { listTransactions } from "@/features/transactions/actions";
import { TransactionsManager } from "@/features/transactions/components/transactions-manager";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tipo?: string }>;
}) {
  const { tipo } = await searchParams;
  const initialFilter =
    tipo === "receitas"
      ? "income"
      : tipo === "despesas"
        ? "expense"
        : tipo === "pendentes"
          ? "pending"
          : tipo === "todas"
            ? "all"
            : "scheduled";

  await syncCashBalancesFromTransactions();
  const [transactions, accounts, categories, paymentMethods] =
    await Promise.all([
      listTransactions(),
      listAccounts(),
      listCategories(),
      listPaymentMethods(),
    ]);

  return (
    <TransactionsManager
      transactions={transactions}
      accounts={accounts}
      categories={categories}
      paymentMethods={paymentMethods}
      initialFilter={initialFilter}
    />
  );
}
