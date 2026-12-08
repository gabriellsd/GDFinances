"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowDownRight,
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CreditCard,
  Eye,
  Loader2,
  Filter,
  MoreVertical,
  Pencil,
  PiggyBank,
  Copy,
  Landmark,
  Search,
  Tags,
  Trash2,
  Upload,
  Wallet,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { MoneyAmount } from "@/components/shared/money-amount";
import { BankIcon } from "@/components/shared/bank-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCurrency, formatDate } from "@/utils/format";
import { useFinanceMonthState } from "@/components/layout/finance-month-provider";
import { useUIStore } from "@/store/ui-store";
import {
  asOfDateForFinanceMonth,
  computeCashBalanceAsOf,
} from "@/lib/cash-balance";
import {
  expandRecurringForMonth,
  isProjectedTransactionId,
  parseProjectedTransactionId,
  withProjectedRecurringForCycle,
  type DisplayTransaction as RecurringDisplay,
} from "@/lib/recurring-transactions";
import {
  deleteTransaction,
  materializeRecurringOccurrence,
  setTransactionPaid,
  updateTransaction,
  type TransactionWithRelations,
} from "@/features/transactions/actions";
import { TransactionCreateDialog } from "@/features/create/components/transaction-create-dialog";
import { StatementImportDialog } from "@/features/accounts/components/statement-import-dialog";
import { InvoiceImportDialog } from "@/features/credit-cards/components/invoice-import-dialog";
import { InvoiceDetailsDialog } from "@/features/credit-cards/components/invoice-details-dialog";
import {
  cycleForDueMonth,
  listInvoiceExpenses,
  toISODate,
  type InvoiceCycle,
  type InvoiceExpense,
} from "@/lib/credit-invoice";
import { isCreditInvoicePaymentDescription } from "@/lib/invoice-import";
import {
  getPaymentMethodColor,
  getPaymentMethodLabel,
} from "@/lib/payment-methods";
import {
  parseCounterpartyBankNotes,
  transactionDisplayTitle,
  type CounterpartyBankDetails,
} from "@/lib/transaction-description";
import type { PaymentMethodListItem } from "@/features/payment-methods/actions";
import type { AccountWithCredit, Category, PaymentMethod } from "@/types";

type DisplayTransaction = RecurringDisplay<TransactionWithRelations>;

type FilterType = "all" | "scheduled" | "income" | "expense" | "pending";

function isScheduledTransaction(tx: {
  is_recurring?: boolean | null;
  is_projected?: boolean;
  installment_count?: number | null;
}) {
  return (
    Boolean(tx.is_recurring) ||
    Boolean(tx.is_projected) ||
    Number(tx.installment_count ?? 0) >= 2
  );
}

type AccountRel = {
  id?: string;
  name?: string;
  color?: string;
  icon?: string | null;
  bank_name?: string | null;
  type?: string;
} | null;

type CategoryRel = {
  id?: string;
  name?: string;
  color?: string;
} | null;

export function TransactionsManager({
  transactions,
  accounts,
  categories,
  paymentMethods = [],
  initialFilter = "scheduled",
}: {
  transactions: TransactionWithRelations[];
  accounts: AccountWithCredit[];
  categories: Category[];
  paymentMethods?: PaymentMethodListItem[];
  defaultType?: "income" | "expense";
  initialFilter?: FilterType;
}) {
  const router = useRouter();
  const openCreate = useUIStore((s) => s.openCreate);
  const columnWidths = useUIStore((s) => s.transactionColumnWidths);
  const { month: financeMonth, ready: monthReady } = useFinanceMonthState();

  // Descrição fica fluida e absorve o espaço extra; as demais colunas têm largura fixa.
  const tableMinWidth =
    columnWidths.status +
    columnWidths.date +
    columnWidths.paymentDate +
    columnWidths.description +
    columnWidths.method +
    columnWidths.category +
    columnWidths.account +
    columnWidths.installments +
    columnWidths.amount +
    columnWidths.actions;
  const [pending, startTransition] = useTransition();
  const [pendingDelete, setPendingDelete] =
    useState<TransactionWithRelations | null>(null);
  const [editing, setEditing] = useState<DisplayTransaction | null>(null);
  const [duplicating, setDuplicating] = useState<DisplayTransaction | null>(
    null
  );
  const [filter, setFilter] = useState<FilterType>(initialFilter ?? "all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [methodFilter, setMethodFilter] = useState<string | null>(null);

  useEffect(() => {
    setFilter(initialFilter ?? "all");
  }, [initialFilter]);
  const [search, setSearch] = useState("");
  const [invoiceAccountId, setInvoiceAccountId] = useState<string | null>(null);
  const [expandedInvoiceIds, setExpandedInvoiceIds] = useState<string[]>([]);
  type ListSortColumn = "due" | "amount" | "payment";
  const [listSort, setListSort] = useState<{
    column: ListSortColumn;
    dir: "asc" | "desc";
  }>({ column: "due", dir: "desc" });
  const [statementImportTarget, setStatementImportTarget] =
    useState<AccountWithCredit | null>(null);
  const [invoiceImportTarget, setInvoiceImportTarget] =
    useState<AccountWithCredit | null>(null);

  const cashAccounts = useMemo(
    () => accounts.filter((account) => account.type !== "credit"),
    [accounts]
  );
  const creditAccounts = useMemo(
    () => accounts.filter((account) => account.type === "credit"),
    [accounts]
  );

  const categoryFilterLabel = categoryFilter
    ? categories.find((category) => category.id === categoryFilter)?.name ??
      "Categoria"
    : "Categoria";

  const methodFilterLabel = methodFilter
    ? getPaymentMethodLabel(methodFilter, paymentMethods)
    : "Forma";

  const monthTransactions = useMemo(() => {
    return expandRecurringForMonth(
      transactions,
      financeMonth.year,
      financeMonth.month
    );
  }, [transactions, financeMonth.year, financeMonth.month]);

  const creditAccountIds = useMemo(
    () =>
      new Set(
        accounts.filter((account) => account.type === "credit").map((account) => account.id)
      ),
    [accounts]
  );

  const categoryOptions = useMemo(() => {
    const usedIds = new Set<string>();
    for (const tx of monthTransactions) {
      if (filter === "income" && tx.type !== "income") continue;
      if (filter === "expense" && tx.type !== "expense") continue;
      if (filter === "pending" && tx.is_paid) continue;
      if (tx.type === "expense" && creditAccountIds.has(tx.account_id)) continue;
      if (tx.category_id) usedIds.add(tx.category_id);
    }

    return categories
      .filter((category) => usedIds.has(category.id))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [categories, monthTransactions, filter, creditAccountIds]);

  useEffect(() => {
    if (!categoryFilter) return;
    if (!categoryOptions.some((category) => category.id === categoryFilter)) {
      setCategoryFilter(null);
    }
  }, [categoryFilter, categoryOptions]);

  /** Reais + fixas projetadas nos ciclos de fatura do mês (p/ lookup e linhas). */
  const ledgerTransactions = useMemo(() => {
    const byId = new Map(
      transactions.map((tx) => [tx.id, tx as DisplayTransaction])
    );
    for (const account of accounts) {
      if (account.type !== "credit") continue;
      const cycle = cycleForDueMonth(
        account.credit_card?.closing_day ?? 1,
        account.credit_card?.due_day ?? 10,
        financeMonth.year,
        financeMonth.month
      );
      for (const tx of withProjectedRecurringForCycle(transactions, cycle)) {
        byId.set(tx.id, tx as DisplayTransaction);
      }
    }
    return Array.from(byId.values());
  }, [transactions, accounts, financeMonth.year, financeMonth.month]);

  /** Há fatura de cartão no mês (aparece na lista como "Crédito"). */
  const hasCreditInvoice = useMemo(() => {
    if (filter === "income" || categoryFilter) return false;
    for (const account of accounts) {
      if (account.type !== "credit") continue;
      const cycle = cycleForDueMonth(
        account.credit_card?.closing_day ?? 1,
        account.credit_card?.due_day ?? 10,
        financeMonth.year,
        financeMonth.month
      );
      const lines = listInvoiceExpenses(ledgerTransactions, account.id, cycle);
      if (lines.length === 0) continue;
      if (filter === "pending" && lines.every((line) => line.isPaid)) continue;
      return true;
    }
    return false;
  }, [
    accounts,
    ledgerTransactions,
    financeMonth.year,
    financeMonth.month,
    filter,
    categoryFilter,
  ]);

  const methodOptions = useMemo(() => {
    const used = new Set<string>();
    for (const tx of monthTransactions) {
      if (filter === "income" && tx.type !== "income") continue;
      if (filter === "expense" && tx.type !== "expense") continue;
      if (filter === "pending" && tx.is_paid) continue;
      if (tx.type === "expense" && creditAccountIds.has(tx.account_id)) continue;
      if (categoryFilter && tx.category_id !== categoryFilter) continue;
      const method = tx.payment_method as string | null;
      if (method) used.add(method);
    }
    if (hasCreditInvoice) used.add("credit");

    const fromCatalog = paymentMethods.filter((method) => used.has(method.slug));
    const known = new Set(fromCatalog.map((method) => method.slug));
    const extras = [...used]
      .filter((slug) => !known.has(slug))
      .map((slug) => ({
        id: slug,
        slug,
        name: getPaymentMethodLabel(slug),
        color: getPaymentMethodColor(slug),
      }));

    return [...fromCatalog, ...extras].sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR")
    );
  }, [
    monthTransactions,
    filter,
    creditAccountIds,
    categoryFilter,
    paymentMethods,
    hasCreditInvoice,
  ]);

  useEffect(() => {
    if (!methodFilter) return;
    if (!methodOptions.some((method) => method.slug === methodFilter)) {
      setMethodFilter(null);
    }
  }, [methodFilter, methodOptions]);

  const invoiceRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows: {
      id: string;
      account: AccountWithCredit;
      cycle: InvoiceCycle;
      total: number;
      paidTotal: number;
      outstanding: number;
      date: string;
      lineCount: number;
      lines: InvoiceExpense[];
    }[] = [];

    if (categoryFilter) return rows;
    if (methodFilter && methodFilter !== "credit") return rows;

    for (const account of accounts) {
      if (account.type !== "credit") continue;
      const closingDay = account.credit_card?.closing_day ?? 1;
      const dueDay = account.credit_card?.due_day ?? 10;
      // Fatura do mês = ciclo cujo vencimento cai no mês financeiro (não o ciclo
      // "aberto" relativo a cada lançamento do calendário).
      const cycle = cycleForDueMonth(
        closingDay,
        dueDay,
        financeMonth.year,
        financeMonth.month
      );
      const allLines = listInvoiceExpenses(
        ledgerTransactions,
        account.id,
        cycle
      );
      if (allLines.length === 0) continue;

      // Totais da fatura = ciclo inteiro (igual ao OFX). O filtro "Fixas e
      // parcelas" só restringe quais linhas aparecem ao expandir.
      const outstanding = allLines
        .filter((line) => !line.isPaid)
        .reduce((sum, line) => sum + line.amount, 0);
      if (filter === "income") continue;
      if (filter === "pending" && outstanding <= 0) continue;

      const total = allLines.reduce((sum, line) => sum + line.amount, 0);
      const lines =
        filter === "scheduled"
          ? allLines.filter(
              (line) =>
                Boolean(line.isRecurring) ||
                Number(line.installmentCount ?? 0) >= 2 ||
                /parcela\s+\d+\s*\/\s*\d+/i.test(line.description) ||
                /\(\d+\s*\/\s*\d+\)/.test(line.description)
            )
          : allLines;

      if (query) {
        const haystack = [
          account.name,
          "fatura",
          ...allLines.map((line) => line.description),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) continue;
      }

      rows.push({
        id: `invoice-${account.id}-${toISODate(cycle.start)}`,
        account,
        cycle,
        total,
        paidTotal: total - outstanding,
        outstanding,
        date: toISODate(cycle.dueDate),
        lineCount: allLines.length,
        lines: lines.length > 0 ? lines : allLines,
      });
    }

    return rows;
  }, [
    accounts,
    ledgerTransactions,
    financeMonth.year,
    financeMonth.month,
    filter,
    search,
    categoryFilter,
    methodFilter,
  ]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return monthTransactions.filter((tx) => {
      // Já aparece na linha "Fatura …"; não listar de novo na corrente.
      if (
        tx.type === "expense" &&
        isCreditInvoicePaymentDescription(tx.description)
      ) {
        return false;
      }
      if (filter === "income" && tx.type !== "income") return false;
      if (filter === "expense" && tx.type !== "expense") return false;
      if (filter === "pending" && tx.is_paid) return false;
      if (filter === "scheduled" && !isScheduledTransaction(tx)) return false;
      if (categoryFilter && tx.category_id !== categoryFilter) return false;
      if (methodFilter && tx.payment_method !== methodFilter) return false;
      if (!query) return true;
      const category = tx.categories as CategoryRel;
      const account = tx.accounts as AccountRel;
      const haystack = [tx.description, category?.name, account?.name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    }).filter((tx) => !(tx.type === "expense" && creditAccountIds.has(tx.account_id)));
  }, [
    monthTransactions,
    filter,
    search,
    creditAccountIds,
    categoryFilter,
    methodFilter,
  ]);

  const stats = useMemo(() => {
    const isCashExpense = (tx: DisplayTransaction) =>
      tx.type === "expense" &&
      !creditAccountIds.has(tx.account_id) &&
      !isCreditInvoicePaymentDescription(tx.description);

    const income = monthTransactions
      .filter((tx) => tx.type === "income")
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const expense =
      monthTransactions
        .filter(isCashExpense)
        .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.total, 0);
    const pendingIncome = monthTransactions
      .filter((tx) => tx.type === "income" && !tx.is_paid)
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const receivedIncome = monthTransactions
      .filter((tx) => tx.type === "income" && tx.is_paid)
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const pendingExpense =
      monthTransactions
        .filter((tx) => isCashExpense(tx) && !tx.is_paid)
        .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.outstanding, 0);
    const paidExpense =
      monthTransactions
        .filter((tx) => isCashExpense(tx) && tx.is_paid)
        .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.paidTotal, 0);

    // Saldo no fim do mês financeiro selecionado (referência).
    const totalBalance = computeCashBalanceAsOf(
      accounts,
      transactions,
      asOfDateForFinanceMonth(financeMonth.year, financeMonth.month)
    );

    // Saldo atual de caixa (hoje) — o rodapé fixo não muda ao trocar o mês.
    const currentCashBalance = computeCashBalanceAsOf(
      accounts,
      transactions,
      toISODate(new Date())
    );

    // Estimativa da conta = saldo de hoje + pendências do mês (a receber − a pagar).
    const projectedBalance =
      currentCashBalance + pendingIncome - pendingExpense;

    return {
      totalBalance,
      currentCashBalance,
      income,
      receivedIncome,
      pendingIncome,
      expense,
      paidExpense,
      pendingExpense,
      balance: income - expense,
      projectedBalance,
      projectedDelta: pendingIncome - pendingExpense,
    };
  }, [
    monthTransactions,
    accounts,
    creditAccountIds,
    invoiceRows,
    transactions,
    financeMonth.year,
    financeMonth.month,
  ]);

  type ListSortItem =
    | {
        kind: "tx";
        id: string;
        date: string;
        amount: number;
        payment: string;
        tx: DisplayTransaction;
      }
    | {
        kind: "invoice";
        id: string;
        date: string;
        amount: number;
        payment: string;
        invoice: (typeof invoiceRows)[number];
      }
    | {
        kind: "invoice-line";
        id: string;
        date: string;
        amount: number;
        payment: string;
        invoice: (typeof invoiceRows)[number];
        line: InvoiceExpense;
      };

  const listSortedItems = useMemo(() => {
    const txById = new Map(transactions.map((tx) => [tx.id, tx]));
    const paymentKeyForLine = (line: InvoiceExpense) => {
      if (!line.isPaid) return "";
      const source = txById.get(line.id);
      return (source?.payment_date ?? line.date).slice(0, 10);
    };
    const paymentKeyForInvoice = (invoice: (typeof invoiceRows)[number]) => {
      if (invoice.outstanding > 0) return "";
      let latest = "";
      for (const line of invoice.lines) {
        const key = paymentKeyForLine(line);
        if (key > latest) latest = key;
      }
      return latest;
    };

    const expanded = new Set(expandedInvoiceIds);
    const items: ListSortItem[] = filtered.map((tx) => ({
      kind: "tx" as const,
      id: tx.id,
      date: tx.date.slice(0, 10),
      amount: Number(tx.amount),
      payment:
        tx.is_paid && tx.payment_date
          ? tx.payment_date.slice(0, 10)
          : tx.is_paid
            ? tx.date.slice(0, 10)
            : "",
      tx,
    }));

    for (const invoice of invoiceRows) {
      if (expanded.has(invoice.id)) {
        for (const line of invoice.lines) {
          items.push({
            kind: "invoice-line",
            id: `${invoice.id}-${line.id}`,
            date: line.date,
            amount: line.amount,
            payment: paymentKeyForLine(line),
            invoice,
            line,
          });
        }
      } else {
        items.push({
          kind: "invoice",
          id: invoice.id,
          date: invoice.date,
          amount: invoice.total,
          payment: paymentKeyForInvoice(invoice),
          invoice,
        });
      }
    }

    const dir = listSort.dir;
    return items.sort((a, b) => {
      if (listSort.column === "amount") {
        return dir === "asc" ? a.amount - b.amount : b.amount - a.amount;
      }
      if (listSort.column === "due") {
        const cmp = a.date.localeCompare(b.date);
        if (cmp !== 0) return dir === "asc" ? cmp : -cmp;
        return b.amount - a.amount;
      }
      // Pendentes (sem pagamento) ficam no fim.
      if (!a.payment && !b.payment) return b.date.localeCompare(a.date);
      if (!a.payment) return 1;
      if (!b.payment) return -1;
      const cmp = a.payment.localeCompare(b.payment);
      return dir === "asc" ? cmp : -cmp;
    });
  }, [listSort, filtered, invoiceRows, expandedInvoiceIds, transactions]);

  function cycleListSort(column: ListSortColumn) {
    setListSort((current) => {
      if (current.column !== column) {
        return { column, dir: "desc" };
      }
      return { column, dir: current.dir === "desc" ? "asc" : "desc" };
    });
  }

  function SortHeaderButton({
    column,
    label,
    align = "center",
  }: {
    column: ListSortColumn;
    label: string;
    align?: "center" | "right";
  }) {
    const active = listSort.column === column;
    const dir = active ? listSort.dir : null;
    return (
      <button
        type="button"
        onClick={() => cycleListSort(column)}
        className={cn(
          "inline-flex items-center gap-1 uppercase tracking-wide transition hover:text-foreground",
          align === "right" ? "justify-end" : "justify-center",
          active ? "text-foreground" : "text-muted-foreground"
        )}
        title={
          dir === "desc"
            ? "Decrescente (clique para inverter)"
            : dir === "asc"
              ? "Crescente (clique para inverter)"
              : `Ordenar por ${label.toLowerCase()}`
        }
      >
        {label}
        {dir === "asc" ? (
          <ArrowUp className="h-3.5 w-3.5" />
        ) : (
          <ArrowDown
            className={cn("h-3.5 w-3.5", !active && "opacity-70")}
          />
        )}
      </button>
    );
  }

  function togglePaid(tx: DisplayTransaction) {
    if (tx.type === "transfer") return;

    startTransition(async () => {
      if (isProjectedTransactionId(tx.id) || tx.is_projected) {
        const parsed = parseProjectedTransactionId(tx.id);
        if (!parsed) {
          toast.error("Ocorrência inválida");
          return;
        }
        const result = await materializeRecurringOccurrence({
          sourceId: parsed.sourceId,
          date: tx.date.slice(0, 10),
          is_paid: true,
        });
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(
          tx.type === "income" ? "Receita fixa confirmada" : "Despesa fixa paga"
        );
        router.refresh();
        return;
      }

      const nextPaid = !tx.is_paid;
      const due = tx.date.slice(0, 10);
      const result = await setTransactionPaid(
        tx.id,
        nextPaid,
        nextPaid ? (tx.payment_date ?? due).slice(0, 10) : null
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(tx.is_paid ? "Marcada como pendente" : "Marcada como paga");
      router.refresh();
    });
  }

  function requestEdit(tx: DisplayTransaction) {
    if (tx.type === "transfer") {
      toast.message("Transferências não podem ser editadas por aqui.");
      return;
    }
    if (tx.is_projected || isProjectedTransactionId(tx.id)) {
      toast.message(
        "Essa é uma ocorrência prevista da série fixa. Confirme/pague ela antes de editar, ou edite o lançamento original."
      );
      return;
    }
    setEditing(tx);
  }

  function requestDuplicate(tx: DisplayTransaction) {
    if (tx.type === "transfer") {
      toast.message("Transferências não podem ser duplicadas por aqui.");
      return;
    }
    if (tx.is_projected || isProjectedTransactionId(tx.id)) {
      toast.message(
        "Confirme a ocorrência prevista antes de duplicar, ou duplique o lançamento original."
      );
      return;
    }
    setDuplicating(tx);
  }

  function requestDelete(tx: DisplayTransaction) {
    if (tx.is_projected || isProjectedTransactionId(tx.id)) {
      toast.message(
        "Essa é uma ocorrência futura da série fixa. Exclua o lançamento original para remover dos próximos meses."
      );
      return;
    }
    setPendingDelete(tx);
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    const tx = pendingDelete;
    startTransition(async () => {
      const result = await deleteTransaction(tx.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Transação excluída");
      setPendingDelete(null);
      router.refresh();
    });
  }

  const metrics =
    filter === "income"
      ? [
          {
            label: "Receitas pendentes",
            value: stats.pendingIncome,
            icon: CircleAlert,
            iconWrap:
              "bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300",
            tone: "income" as const,
            signed: false,
          },
          {
            label: "Receitas recebidas",
            value: stats.receivedIncome,
            icon: CheckCircle2,
            iconWrap:
              "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
            tone: "income" as const,
            signed: false,
          },
          {
            label: "Total",
            value: stats.income,
            icon: ArrowUpRight,
            iconWrap:
              "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
            tone: "income" as const,
            signed: false,
          },
        ]
      : filter === "expense"
        ? [
            {
              label: "Despesas pendentes",
              value: stats.pendingExpense,
              icon: CircleAlert,
              iconWrap:
                "bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300",
              tone: "expense" as const,
              signed: false,
            },
            {
              label: "Despesas pagas",
              value: stats.paidExpense,
              icon: CheckCircle2,
              iconWrap:
                "bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
              tone: "expense" as const,
              signed: false,
            },
            {
              label: "Total",
              value: stats.expense,
              icon: ArrowDownRight,
              iconWrap:
                "bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
              tone: "expense" as const,
              signed: false,
            },
          ]
        : [
            {
              label: "Saldo atual",
              value: stats.currentCashBalance,
              icon: Wallet,
              iconWrap:
                "bg-sky-100 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300",
              tone: "auto" as const,
              signed: false,
            },
            {
              label: "Estimativa",
              value: stats.projectedBalance,
              icon: Sparkles,
              iconWrap:
                "bg-violet-100 text-violet-600 dark:bg-violet-500/20 dark:text-violet-300",
              tone: "auto" as const,
              signed: false,
              hint:
                Math.abs(stats.projectedDelta) > 0.004
                  ? `atual ${stats.projectedDelta >= 0 ? "+" : "−"} ${formatCurrency(Math.abs(stats.projectedDelta))} pendente`
                  : "igual ao saldo atual",
              hintTone:
                stats.projectedDelta > 0.004
                  ? ("income" as const)
                  : stats.projectedDelta < -0.004
                    ? ("expense" as const)
                    : ("muted" as const),
            },
            {
              label: "Receitas",
              // Só o já recebido; pendente vai na linha de baixo.
              value: stats.receivedIncome,
              icon: ArrowUpRight,
              iconWrap:
                "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
              tone: "income" as const,
              signed: false,
              pending: stats.pendingIncome,
            },
            {
              label: "Despesas",
              // Só o já pago; pendente vai na linha de baixo.
              value: stats.paidExpense,
              icon: ArrowDownRight,
              iconWrap:
                "bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
              tone: "expense" as const,
              signed: false,
              pending: stats.pendingExpense,
            },
            {
              label: "Balanço mensal",
              value: stats.receivedIncome - stats.paidExpense,
              icon: PiggyBank,
              iconWrap:
                "bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300",
              tone: "auto" as const,
              signed: true,
            },
          ];

  function applyFilter(next: FilterType) {
    setFilter(next);
    const tipo =
      next === "income"
        ? "receitas"
        : next === "expense"
          ? "despesas"
          : next === "pending"
            ? "pendentes"
            : next === "all"
              ? "todas"
              : "agendadas";
    router.replace(`/transactions?tipo=${tipo}`, {
      scroll: false,
    });
  }

  const filterLabel =
    filter === "all"
      ? "Todas"
      : filter === "scheduled"
        ? "Fixas e parcelas"
        : filter === "income"
          ? "Receitas"
          : filter === "expense"
            ? "Despesas"
            : "Pendentes";

  if (!monthReady) {
    return (
      <div className="flex min-h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  const showTable =
    accounts.length > 0 && (filtered.length > 0 || invoiceRows.length > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <div className="shrink-0 space-y-4 p-1">
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-3xl font-bold tracking-tight">Transações</h1>
        </div>

        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="rounded-full border-primary/30 text-primary focus-visible:ring-offset-0"
                >
                  <Filter className="h-4 w-4" />
                  {filterLabel}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => applyFilter("scheduled")}>
                  Fixas e parcelas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => applyFilter("all")}>
                  Todas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => applyFilter("income")}>
                  Receitas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => applyFilter("expense")}>
                  Despesas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => applyFilter("pending")}>
                  Pendentes
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "rounded-full focus-visible:ring-offset-0",
                    categoryFilter
                      ? "border-primary/30 text-primary"
                      : "text-muted-foreground"
                  )}
                >
                  <Tags className="h-4 w-4" />
                  <span className="max-w-[10rem] truncate">
                    {categoryFilterLabel}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                <DropdownMenuItem onSelect={() => setCategoryFilter(null)}>
                  Todas as categorias
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {categoryOptions.map((category) => (
                  <DropdownMenuItem
                    key={category.id}
                    onSelect={() => setCategoryFilter(category.id)}
                  >
                    <span
                      className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: category.color }}
                    />
                    {category.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "rounded-full focus-visible:ring-offset-0",
                    methodFilter
                      ? "border-primary/30 text-primary"
                      : "text-muted-foreground"
                  )}
                >
                  <CreditCard className="h-4 w-4" />
                  <span className="max-w-[10rem] truncate">
                    {methodFilterLabel}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                <DropdownMenuItem onSelect={() => setMethodFilter(null)}>
                  Todas as formas
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {methodOptions.map((method) => (
                  <DropdownMenuItem
                    key={method.slug}
                    onSelect={() => setMethodFilter(method.slug)}
                  >
                    <span
                      className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: method.color }}
                    />
                    {method.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {invoiceRows.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-full border-primary/30 text-primary focus-visible:ring-offset-0"
                onClick={() =>
                  setExpandedInvoiceIds((current) =>
                    current.length > 0
                      ? []
                      : invoiceRows.map((row) => row.id)
                  )
                }
              >
                {expandedInvoiceIds.length > 0 ? (
                  <>
                    <ChevronUp className="h-4 w-4" />
                    Recolher fatura
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-4 w-4" />
                    Listar fatura
                  </>
                )}
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar transação"
                className="pl-9"
              />
            </div>
            {cashAccounts.length > 0 || creditAccounts.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0 rounded-xl"
                    title="Importar"
                    aria-label="Importar extrato ou fatura"
                  >
                    <Upload className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[14rem]">
                  {cashAccounts.length > 0 ? (
                    <>
                      <DropdownMenuLabel>Conta corrente</DropdownMenuLabel>
                      {cashAccounts.map((account) => (
                        <DropdownMenuItem
                          key={account.id}
                          onSelect={() => setStatementImportTarget(account)}
                        >
                          <BankIcon
                            bank={account.icon}
                            bankName={account.bank_name}
                            size={18}
                            rounded="full"
                          />
                          Extrato · {account.name}
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                  {cashAccounts.length > 0 && creditAccounts.length > 0 ? (
                    <DropdownMenuSeparator />
                  ) : null}
                  {creditAccounts.length > 0 ? (
                    <>
                      <DropdownMenuLabel>Cartão</DropdownMenuLabel>
                      {creditAccounts.map((account) => (
                        <DropdownMenuItem
                          key={account.id}
                          onSelect={() => setInvoiceImportTarget(account)}
                        >
                          <BankIcon
                            bank={account.icon}
                            bankName={account.bank_name}
                            size={18}
                            rounded="full"
                          />
                          Fatura · {account.name}
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>

        <div
          className={cn(
            "grid gap-4 sm:grid-cols-2",
            filter === "income" || filter === "expense"
              ? "xl:grid-cols-3"
              : "xl:grid-cols-5"
          )}
        >
          {metrics.map((metric) => {
            const Icon = metric.icon;
            const pending =
              "pending" in metric && typeof metric.pending === "number"
                ? metric.pending
                : 0;
            const hint =
              "hint" in metric && typeof metric.hint === "string"
                ? metric.hint
                : null;
            const hintTone =
              "hintTone" in metric ? metric.hintTone : undefined;
            return (
              <Card key={metric.label} className="border-border/70">
                <CardContent className="flex items-center gap-3 p-4">
                  <div
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
                      metric.iconWrap
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {metric.label}
                    </p>
                    <MoneyAmount
                      value={metric.value}
                      tone={metric.tone}
                      signed={metric.signed}
                      className="text-lg font-bold tracking-tight"
                    />
                    {pending > 0.004 ? (
                      <p
                        className={cn(
                          "truncate text-[11px]",
                          metric.tone === "expense"
                            ? "text-destructive"
                            : metric.tone === "income"
                              ? "text-success"
                              : "text-amber-600 dark:text-amber-300"
                        )}
                      >
                        {formatCurrency(pending)} pendente
                      </p>
                    ) : null}
                    {hint ? (
                      <p
                        className={cn(
                          "truncate text-[11px]",
                          hintTone === "expense"
                            ? "text-destructive"
                            : hintTone === "income"
                              ? "text-success"
                              : "text-muted-foreground"
                        )}
                      >
                        {hint}
                      </p>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {!accounts.length ? (
        <EmptyState
          title="Cadastre uma conta primeiro"
          description="Sem conta não dá para lançar movimentações."
          actionLabel="Nova conta"
          onAction={() => openCreate("account")}
        />
      ) : showTable ? (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden border-border/70">
          <div className="scrollbar-subtle min-h-0 flex-1 overflow-auto">
            <table
              className="w-full table-fixed text-sm"
              style={{ minWidth: tableMinWidth }}
            >
              <colgroup>
                <col style={{ width: columnWidths.status }} />
                <col style={{ width: columnWidths.date }} />
                <col style={{ width: columnWidths.paymentDate }} />
                <col style={{ width: columnWidths.description }} />
                <col style={{ width: columnWidths.method }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: columnWidths.installments }} />
                <col style={{ width: columnWidths.amount }} />
                <col style={{ width: columnWidths.actions }} />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-secondary/95 text-left text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr className="border-b border-border/70">
                  <th className="overflow-hidden px-2 py-3 text-center font-medium">
                    <span className="sr-only">Situação</span>
                    <CircleAlert className="mx-auto h-3.5 w-3.5 opacity-70" aria-hidden />
                  </th>
                  <th className="overflow-hidden whitespace-nowrap px-2 py-3 text-center font-medium">
                    <SortHeaderButton column="due" label="Vencimento" />
                  </th>
                  <th className="overflow-hidden whitespace-nowrap px-2 py-3 text-center font-medium">
                    <SortHeaderButton column="payment" label="Pagamento" />
                  </th>
                  <th className="overflow-hidden px-2 py-3 font-medium">Descrição</th>
                  <th className="overflow-hidden px-2 py-3 text-center font-medium">Forma</th>
                  <th className="overflow-hidden px-2 py-3 text-center font-medium">Categoria</th>
                  <th className="overflow-hidden px-2 py-3 font-medium">Conta</th>
                  <th className="overflow-hidden whitespace-nowrap px-2 py-3 text-center font-medium">
                    Parcelas
                  </th>
                  <th className="overflow-hidden whitespace-nowrap px-2 py-3 text-right font-medium">
                    <SortHeaderButton
                      column="amount"
                      label="Valor"
                      align="right"
                    />
                  </th>
                  <th className="overflow-hidden whitespace-nowrap px-2 py-3 text-center font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const groupByDue = listSort.column === "due";
                  type DayBucket = {
                    key: string;
                    date: string;
                    rows: DisplayTransaction[];
                    invoices: (typeof invoiceRows)[number][];
                  };

                  const buckets: DayBucket[] = [];
                  for (const item of listSortedItems) {
                    const canMerge =
                      groupByDue &&
                      buckets.length > 0 &&
                      buckets[buckets.length - 1].date === item.date;
                    const bucket = canMerge
                      ? buckets[buckets.length - 1]
                      : {
                          key: groupByDue ? item.date : item.id,
                          date: item.date,
                          rows: [] as DisplayTransaction[],
                          invoices: [] as (typeof invoiceRows)[number][],
                        };
                    if (!canMerge) buckets.push(bucket);

                    if (item.kind === "tx") {
                      bucket.rows.push(item.tx);
                    } else if (item.kind === "invoice-line") {
                      const existing = bucket.invoices.find(
                        (invoice) => invoice.id === item.invoice.id
                      );
                      if (existing) {
                        existing.lines = [...existing.lines, item.line];
                      } else {
                        bucket.invoices.push({
                          ...item.invoice,
                          lines: [item.line],
                        });
                      }
                    } else if (
                      !bucket.invoices.some(
                        (invoice) => invoice.id === item.invoice.id
                      )
                    ) {
                      bucket.invoices.push(item.invoice);
                    }
                  }

                  return buckets.map((bucket) => (
                    <DateGroup
                      key={bucket.key}
                      date={bucket.date}
                      rows={bucket.rows}
                      invoices={bucket.invoices}
                      transactions={ledgerTransactions}
                      expandedInvoiceIds={expandedInvoiceIds}
                      pending={pending}
                      paymentMethods={paymentMethods}
                      onTogglePaid={togglePaid}
                      onEdit={requestEdit}
                      onDuplicate={requestDuplicate}
                      onDelete={requestDelete}
                      onOpenInvoice={setInvoiceAccountId}
                    />
                  ));
                })()}
              </tbody>
            </table>
          </div>
          <div className="shrink-0 border-t border-border/70 bg-secondary/95 px-4 py-2.5 text-right text-xs text-muted-foreground">
            Saldo atual{" "}
            <span className="font-semibold text-foreground">
              {formatCurrency(stats.currentCashBalance)}
            </span>
          </div>
        </Card>
      ) : (
        <Card className="overflow-hidden border-border/70">
          <div className="p-8">
            <EmptyState
              title="Nenhuma transação neste mês"
              description="Lance uma receita ou despesa para começar."
              actionLabel="Nova despesa"
              onAction={() => openCreate("expense")}
            />
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Excluir transação?"
        description={
          pendingDelete
            ? `Tem certeza que deseja excluir "${
                pendingDelete.description ||
                (pendingDelete.categories as CategoryRel)?.name ||
                (pendingDelete.type === "income" ? "Receita" : "Despesa")
              }"? O saldo da conta será ajustado.`
            : ""
        }
        confirmLabel="Excluir transação"
        loading={pending}
        onConfirm={confirmDelete}
      />

      <TransactionCreateDialog
        open={Boolean(editing) || Boolean(duplicating)}
        type={
          (editing ?? duplicating)?.type === "income" ? "income" : "expense"
        }
        transaction={editing}
        duplicateFrom={duplicating}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
            setDuplicating(null);
          }
        }}
      />

      <StatementImportDialog
        account={statementImportTarget}
        open={Boolean(statementImportTarget)}
        onOpenChange={(open) => {
          if (!open) setStatementImportTarget(null);
        }}
      />

      <InvoiceImportDialog
        account={invoiceImportTarget}
        open={Boolean(invoiceImportTarget)}
        onOpenChange={(open) => {
          if (!open) setInvoiceImportTarget(null);
        }}
      />

      <InvoiceDetailsDialog
        open={Boolean(invoiceAccountId)}
        onOpenChange={(open) => {
          if (!open) setInvoiceAccountId(null);
        }}
        account={(() => {
          const account = accounts.find((item) => item.id === invoiceAccountId);
          if (!account) return null;
          return {
            id: account.id,
            name: account.name,
            currency: account.currency,
            closingDay: account.credit_card?.closing_day ?? 1,
            dueDay: account.credit_card?.due_day ?? 10,
          };
        })()}
        transactions={transactions}
        initialDueDate={
          invoiceRows.find((row) => row.account.id === invoiceAccountId)?.cycle
            .dueDate ??
          new Date(financeMonth.year, financeMonth.month, 12, 12)
        }
      />
    </div>
  );
}

function DateGroup({
  date,
  rows,
  invoices,
  transactions,
  expandedInvoiceIds,
  pending,
  paymentMethods,
  onTogglePaid,
  onEdit,
  onDuplicate,
  onDelete,
  onOpenInvoice,
}: {
  date: string;
  rows: DisplayTransaction[];
  invoices: {
    id: string;
    account: AccountWithCredit;
    total: number;
    outstanding: number;
    lineCount?: number;
    lines: InvoiceExpense[];
  }[];
  transactions: DisplayTransaction[];
  expandedInvoiceIds: string[];
  pending: boolean;
  paymentMethods: PaymentMethodListItem[];
  onTogglePaid: (tx: DisplayTransaction) => void;
  onEdit: (tx: DisplayTransaction) => void;
  onDuplicate: (tx: DisplayTransaction) => void;
  onDelete: (tx: DisplayTransaction) => void;
  onOpenInvoice: (accountId: string) => void;
}) {
  const transactionsById = useMemo(() => {
    const map = new Map<string, DisplayTransaction>();
    for (const tx of transactions) map.set(tx.id, tx);
    return map;
  }, [transactions]);
  const [bankDetails, setBankDetails] = useState<{
    title: string;
    details: CounterpartyBankDetails;
  } | null>(null);

  return (
    <>
      {invoices.map((invoice, invoiceIndex) => {
        const expanded = expandedInvoiceIds.includes(invoice.id);
        return (
          <Fragment
            key={`${invoice.id}:${invoice.lines.map((line) => line.id).join("-") || invoiceIndex}`}
          >
            {expanded ? null : (
              <tr className="border-b border-border/50 transition hover:bg-secondary/30">
                <td className="px-2 py-3 text-center">
                  {invoice.outstanding <= 0 ? (
                    <CheckCircle2 className="mx-auto h-5 w-5 text-success" />
                  ) : (
                    <CircleAlert className="mx-auto h-5 w-5 text-destructive" />
                  )}
                </td>
                <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
                  {formatDate(date, {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                  })}
                </td>
                <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
                  {invoice.outstanding <= 0 ? (
                    formatDate(date, {
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                    })
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-2 py-3">
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(invoice.account.id)}
                    className="block w-full truncate text-left font-medium hover:text-primary hover:underline"
                  >
                    Fatura {invoice.account.name}
                  </button>
                </td>
                <td className="px-2 py-3 text-center">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: getPaymentMethodColor(
                          "credit",
                          paymentMethods
                        ),
                      }}
                    />
                    {getPaymentMethodLabel("credit", paymentMethods)}
                  </span>
                </td>
                <td className="px-2 py-3 text-center">
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: "#94a3b8" }}
                    />
                    <span className="truncate">Fatura</span>
                  </span>
                </td>
                <td className="px-2 py-3">
                  <span className="inline-flex max-w-full items-center gap-2 text-sm">
                    <BankIcon
                      bank={invoice.account.icon}
                      bankName={invoice.account.bank_name}
                      size={20}
                      rounded="full"
                    />
                    <span className="truncate">{invoice.account.name}</span>
                  </span>
                </td>
                <td className="px-2 py-3 text-center">
                  <span className="inline-flex items-center rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                    {invoice.lineCount ?? invoice.lines.length}
                  </span>
                </td>
                <td className="whitespace-nowrap px-2 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(invoice.account.id)}
                  >
                    <MoneyAmount
                      value={invoice.total}
                      tone="expense"
                      signed
                      className="text-sm hover:underline"
                    />
                  </button>
                </td>
                <td className="px-2 py-3 text-center">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => onOpenInvoice(invoice.account.id)}
                      >
                        <Eye className="h-4 w-4" />
                        Ver fatura
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            )}
            {expanded
              ? invoice.lines.map((line) => {
                  const source = transactionsById.get(line.id);
                  const title =
                    transactionDisplayTitle(line.description) ||
                    line.description ||
                    `Fatura ${invoice.account.name}`;
                  const installmentMatch = /parcela\s+(\d+)\s*\/\s*(\d+)/i.exec(
                    line.description ?? ""
                  );
                  const installmentCurrent =
                    source?.installment_current ??
                    (installmentMatch ? Number(installmentMatch[1]) : null);
                  const installmentCount =
                    source?.installment_count ??
                    (installmentMatch ? Number(installmentMatch[2]) : null);
                  return (
                    <tr
                      key={`${invoice.id}-${line.id}`}
                      className="border-b border-border/40 bg-secondary/20 transition hover:bg-secondary/35"
                    >
                      <td className="px-2 py-3 text-center">
                        {source ? (
                          <button
                            type="button"
                            onClick={() => onTogglePaid(source)}
                            disabled={pending}
                            className="mx-auto rounded-full p-0.5"
                            title={line.isPaid ? "Paga" : "Pendente"}
                          >
                            {line.isPaid ? (
                              <CheckCircle2 className="h-5 w-5 text-success" />
                            ) : (
                              <CircleAlert className="h-5 w-5 text-destructive" />
                            )}
                          </button>
                        ) : line.isPaid ? (
                          <CheckCircle2 className="mx-auto h-5 w-5 text-success" />
                        ) : (
                          <CircleAlert className="mx-auto h-5 w-5 text-destructive" />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
                        {formatDate(line.date, {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                        })}
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
                        {line.isPaid && source?.payment_date ? (
                          formatDate(source.payment_date, {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                          })
                        ) : line.isPaid ? (
                          formatDate(line.date, {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                          })
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-3">
                        {source ? (
                          <button
                            type="button"
                            onClick={() => onEdit(source)}
                            className="block w-full truncate text-left font-medium hover:text-primary hover:underline"
                            title={title}
                          >
                            {title}
                          </button>
                        ) : (
                          <span className="block truncate font-medium" title={title}>
                            {title}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-3 text-center">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: getPaymentMethodColor(
                                "credit",
                                paymentMethods
                              ),
                            }}
                          />
                          {getPaymentMethodLabel("credit", paymentMethods)}
                        </span>
                      </td>
                      <td className="px-2 py-3 text-center">
                        {line.category ? (
                          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: "#94a3b8" }}
                            />
                            <span className="truncate">{line.category}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-3">
                        <span className="inline-flex max-w-full items-center gap-2 text-sm">
                          <BankIcon
                            bank={invoice.account.icon}
                            bankName={invoice.account.bank_name}
                            size={20}
                            rounded="full"
                          />
                          <span className="truncate">{invoice.account.name}</span>
                        </span>
                      </td>
                      <td className="px-2 py-3 text-center">
                        {installmentCount && installmentCurrent ? (
                          <span className="inline-flex items-center rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                            {installmentCurrent}/{installmentCount}
                          </span>
                        ) : source?.is_projected ? (
                          <span
                            className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-200"
                            title="Ocorrência prevista da série fixa — confirme no extrato ou marque como paga"
                          >
                            Prevista
                          </span>
                        ) : source?.is_recurring || line.isRecurring ? (
                          <span
                            className="inline-flex items-center rounded-full bg-sky-500/15 px-2 py-1 text-xs font-medium text-sky-700 dark:text-sky-300"
                            title="Despesa fixa"
                          >
                            Fixa
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-right">
                        <MoneyAmount
                          value={line.amount}
                          tone="expense"
                          signed
                          className="text-sm"
                        />
                      </td>
                      <td className="px-2 py-3 text-center">
                        {source ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={pending}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => onEdit(source)}>
                                <Pencil className="h-4 w-4" />
                                Editar
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => onDuplicate(source)}
                              >
                                <Copy className="h-4 w-4" />
                                Duplicar
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => onDelete(source)}
                                className="text-destructive focus:text-destructive"
                              >
                                <Trash2 className="h-4 w-4" />
                                Excluir
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              : null}
          </Fragment>
        );
      })}
      {rows.map((tx) => {
        const positive = tx.type === "income";
        const category = tx.categories as CategoryRel;
        const account = tx.accounts as AccountRel;
        const title =
          transactionDisplayTitle(tx.description) ||
          category?.name ||
          (positive ? "Receita" : "Despesa");
        const counterpartyBank = parseCounterpartyBankNotes(
          tx.notes,
          tx.description
        );
        const method = tx.payment_method as PaymentMethod | null;
        return (
          <tr
            key={tx.id}
            className="border-b border-border/50 transition hover:bg-secondary/30"
          >
            <td className="px-2 py-3 text-center">
              <button
                type="button"
                onClick={() => onTogglePaid(tx)}
                disabled={pending || tx.type === "transfer"}
                className="mx-auto rounded-full p-0.5"
                title={tx.is_paid ? "Paga" : "Pendente"}
              >
                {tx.is_paid ? (
                  <CheckCircle2 className="h-5 w-5 text-success" />
                ) : (
                  <CircleAlert className="h-5 w-5 text-destructive" />
                )}
              </button>
            </td>
            <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
              {formatDate(date, {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
              })}
            </td>
            <td className="whitespace-nowrap px-2 py-3 text-center text-muted-foreground">
              {tx.is_paid && tx.payment_date ? (
                formatDate(tx.payment_date, {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })
              ) : tx.is_paid ? (
                formatDate(date, {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3">
              <button
                type="button"
                onClick={() => onEdit(tx)}
                className="flex w-full min-w-0 items-center gap-1.5 text-left"
              >
                <span
                  className="truncate font-medium hover:text-primary hover:underline"
                  title={title}
                >
                  {title}
                </span>
              </button>
            </td>
            <td className="px-2 py-3 text-center">
              {method ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: getPaymentMethodColor(
                        method,
                        paymentMethods
                      ),
                    }}
                  />
                  {getPaymentMethodLabel(method, paymentMethods)}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3 text-center">
              {category?.name ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: category.color ?? "#94a3b8" }}
                  />
                  <span className="truncate">{category.name}</span>
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3">
              {account?.name ? (
                <span className="inline-flex max-w-full items-center gap-2 text-sm">
                  <BankIcon
                    bank={account.icon}
                    bankName={account.bank_name}
                    size={20}
                    rounded="full"
                  />
                  <span className="truncate">{account.name}</span>
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3 text-center">
              {tx.installment_count && tx.installment_current ? (
                <span className="inline-flex items-center rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                  {tx.installment_current}/{tx.installment_count}
                </span>
              ) : tx.is_projected ? (
                <span
                  className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-200"
                  title="Ocorrência prevista da série fixa. Ao importar o extrato (ou marcar como paga), ela é confirmada — não é um lançamento duplicado."
                >
                  Prevista
                </span>
              ) : tx.is_recurring ? (
                <span
                  className="inline-flex items-center rounded-full bg-secondary px-2 py-1 text-xs font-medium"
                  title={positive ? "Receita fixa" : "Despesa fixa"}
                >
                  Fixa
                </span>
              ) : (
                <span
                  className="inline-flex items-center rounded-full bg-secondary px-2 py-1 text-xs font-medium text-muted-foreground"
                  title="Lançamento avulso"
                >
                  Avulso
                </span>
              )}
            </td>
            <td className="whitespace-nowrap px-2 py-3 text-right">
              <MoneyAmount
                value={Number(tx.amount)}
                tone={positive ? "income" : "expense"}
                signed
                className="text-sm"
              />
            </td>
            <td className="px-2 py-3 text-center">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" disabled={pending}>
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onEdit(tx)}>
                    <Pencil className="h-4 w-4" />
                    Editar
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onDuplicate(tx)}>
                    <Copy className="h-4 w-4" />
                    Duplicar
                  </DropdownMenuItem>
                  {counterpartyBank ? (
                    <DropdownMenuItem
                      onSelect={() =>
                        setBankDetails({ title, details: counterpartyBank })
                      }
                    >
                      <Landmark className="h-4 w-4" />
                      Banco de origem
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onSelect={() => onDelete(tx)}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                    Excluir
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </td>
          </tr>
        );
      })}
      <Dialog
        open={Boolean(bankDetails)}
        onOpenChange={(open) => {
          if (!open) setBankDetails(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Banco de origem</DialogTitle>
            <DialogDescription>
              {bankDetails?.title
                ? `Recebido de ${bankDetails.title}`
                : "Dados do banco da contraparte"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-xl border border-border/70 bg-secondary/40 px-4 py-3">
            {(
              [
                ["Banco", bankDetails?.details.bankFull || bankDetails?.details.bank],
                ["Código", bankDetails?.details.compe],
                ["Agência", bankDetails?.details.agency],
                ["Conta", bankDetails?.details.account],
                ["Documento", bankDetails?.details.document],
              ] as const
            )
              .filter(([, value]) => Boolean(value))
              .map(([label, value]) => (
                <div key={label}>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    {label}
                  </p>
                  <p className="text-sm font-semibold">{value}</p>
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
