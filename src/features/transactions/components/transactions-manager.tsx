"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Loader2,
  Filter,
  MoreVertical,
  Pencil,
  PiggyBank,
  Search,
  Trash2,
  Wallet,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { MoneyAmount } from "@/components/shared/money-amount";
import { BankIcon } from "@/components/shared/bank-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatCurrency, formatDate } from "@/utils/format";
import { cn } from "@/lib/utils";
import { useFinanceMonthState } from "@/components/layout/finance-month-provider";
import {
  type TransactionColumnKey,
  useUIStore,
} from "@/store/ui-store";
import { ResizableColumnHeader } from "@/features/transactions/components/resizable-column-header";
import {
  expandRecurringForMonth,
  isProjectedTransactionId,
  parseProjectedTransactionId,
  type DisplayTransaction as RecurringDisplay,
} from "@/lib/recurring-transactions";
import {
  deleteTransaction,
  materializeRecurringOccurrence,
  updateTransaction,
  type TransactionWithRelations,
} from "@/features/transactions/actions";
import { TransactionCreateDialog } from "@/features/create/components/transaction-create-dialog";
import { InvoiceDetailsDialog } from "@/features/credit-cards/components/invoice-details-dialog";
import {
  getInvoiceCycles,
  listInvoiceExpenses,
  toISODate,
  type InvoiceCycle,
} from "@/lib/credit-invoice";
import { paymentMethodLabels } from "@/lib/labels";
import { splitTransactionDescription } from "@/lib/transaction-description";
import type { AccountWithCredit, Category, PaymentMethod } from "@/types";

type DisplayTransaction = RecurringDisplay<TransactionWithRelations>;

type FilterType = "all" | "income" | "expense" | "pending";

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
  categories: _categories,
  initialFilter = "all",
}: {
  transactions: TransactionWithRelations[];
  accounts: AccountWithCredit[];
  categories: Category[];
  defaultType?: "income" | "expense";
  initialFilter?: FilterType;
}) {
  void _categories;
  const router = useRouter();
  const openCreate = useUIStore((s) => s.openCreate);
  const storedColumnWidths = useUIStore((s) => s.transactionColumnWidths);
  const setTransactionColumnWidth = useUIStore(
    (s) => s.setTransactionColumnWidth
  );
  const [columnWidths, setColumnWidths] = useState(storedColumnWidths);
  const columnWidthsRef = useRef(columnWidths);
  const tableRef = useRef<HTMLTableElement>(null);
  const { month: financeMonth, ready: monthReady } = useFinanceMonthState();

  useEffect(() => {
    setColumnWidths(storedColumnWidths);
    columnWidthsRef.current = storedColumnWidths;
  }, [storedColumnWidths]);

  useEffect(() => {
    columnWidthsRef.current = columnWidths;
  }, [columnWidths]);

  const columnOrder: TransactionColumnKey[] = [
    "status",
    "date",
    "description",
    "institution",
    "method",
    "category",
    "account",
    "amount",
    "actions",
  ];

  function applyColumnWidth(key: TransactionColumnKey, width: number) {
    const next = { ...columnWidthsRef.current, [key]: width };
    columnWidthsRef.current = next;

    const table = tableRef.current;
    if (table) {
      const index = columnOrder.indexOf(key);
      const col = table.querySelectorAll("col")[index] as
        | HTMLTableColElement
        | undefined;
      if (col) col.style.width = `${width}px`;
      const total = columnOrder.reduce(
        (sum, columnKey) => sum + next[columnKey],
        0
      );
      table.style.width = `${total}px`;
      table.style.minWidth = `${total}px`;
    }
  }

  function resizeColumnLive(key: TransactionColumnKey, width: number) {
    applyColumnWidth(key, width);
  }

  function resizeColumnEnd(key: TransactionColumnKey, width: number) {
    applyColumnWidth(key, width);
    setColumnWidths(columnWidthsRef.current);
    setTransactionColumnWidth(key, width);
  }

  const tableMinWidth = columnOrder.reduce(
    (sum, key) => sum + columnWidths[key],
    0
  );
  const [pending, startTransition] = useTransition();
  const [pendingDelete, setPendingDelete] =
    useState<TransactionWithRelations | null>(null);
  const [editing, setEditing] = useState<DisplayTransaction | null>(null);
  const [filter, setFilter] = useState<FilterType>(initialFilter ?? "all");

  useEffect(() => {
    setFilter(initialFilter ?? "all");
  }, [initialFilter]);
  const [search, setSearch] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [invoiceAccountId, setInvoiceAccountId] = useState<string | null>(null);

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

  const invoiceRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const monthStart = toISODate(new Date(financeMonth.year, financeMonth.month, 1, 12));
    const monthEnd = toISODate(
      new Date(financeMonth.year, financeMonth.month + 1, 0, 12)
    );
    const byCycle = new Map<
      string,
      {
        id: string;
        account: AccountWithCredit;
        cycle: InvoiceCycle;
        total: number;
        paidTotal: number;
        outstanding: number;
        date: string;
      }
    >();

    for (const account of accounts) {
      if (account.type !== "credit") continue;
      const closingDay = account.credit_card?.closing_day ?? 1;
      const dueDay = account.credit_card?.due_day ?? 10;
      const seenCycles = new Set<string>();

      for (const tx of transactions) {
        if (tx.account_id !== account.id || tx.type !== "expense") continue;
        const date = tx.date.slice(0, 10);
        if (date < monthStart || date > monthEnd) continue;
        const [year, month, day] = date.split("-").map(Number);
        const probe = new Date(year, month - 1, day, 12);
        const cycle = getInvoiceCycles(closingDay, dueDay, probe).open;
        const cycleKey = `${account.id}-${toISODate(cycle.start)}`;
        if (seenCycles.has(cycleKey)) continue;
        seenCycles.add(cycleKey);

        const lines = listInvoiceExpenses(transactions, account.id, cycle);
        if (lines.length === 0) continue;
        const outstanding = lines
          .filter((line) => !line.isPaid)
          .reduce((sum, line) => sum + line.amount, 0);
        if (filter === "income") continue;
        if (filter === "pending" && outstanding <= 0) continue;
        const total = lines.reduce((sum, line) => sum + line.amount, 0);
        if (query) {
          const haystack = [
            account.name,
            "fatura",
            ...lines.map((line) => line.description),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(query)) continue;
        }
        const dueDate = toISODate(cycle.dueDate);
        byCycle.set(cycleKey, {
          id: `invoice-${cycleKey}`,
          account,
          cycle,
          total,
          paidTotal: total - outstanding,
          outstanding,
          date: dueDate >= monthStart && dueDate <= monthEnd ? dueDate : date,
        });
      }
    }

    return Array.from(byCycle.values());
  }, [accounts, transactions, financeMonth.year, financeMonth.month, filter, search]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return monthTransactions.filter((tx) => {
      if (filter === "income" && tx.type !== "income") return false;
      if (filter === "expense" && tx.type !== "expense") return false;
      if (filter === "pending" && tx.is_paid) return false;
      if (!query) return true;
      const category = tx.categories as CategoryRel;
      const account = tx.accounts as AccountRel;
      const haystack = [tx.description, category?.name, account?.name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    }).filter((tx) => !(tx.type === "expense" && creditAccountIds.has(tx.account_id)));
  }, [monthTransactions, filter, search, creditAccountIds]);

  const stats = useMemo(() => {
    const income = monthTransactions
      .filter((tx) => tx.type === "income")
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const expense = monthTransactions
      .filter(
        (tx) => tx.type === "expense" && !creditAccountIds.has(tx.account_id)
      )
      .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.total, 0);
    const pendingIncome = monthTransactions
      .filter((tx) => tx.type === "income" && !tx.is_paid)
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const receivedIncome = monthTransactions
      .filter((tx) => tx.type === "income" && tx.is_paid)
      .reduce((sum, tx) => sum + Number(tx.amount), 0);
    const pendingExpense = monthTransactions
      .filter(
        (tx) =>
          tx.type === "expense" &&
          !tx.is_paid &&
          !creditAccountIds.has(tx.account_id)
      )
      .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.outstanding, 0);
    const paidExpense = monthTransactions
      .filter(
        (tx) =>
          tx.type === "expense" &&
          tx.is_paid &&
          !creditAccountIds.has(tx.account_id)
      )
      .reduce((sum, tx) => sum + Number(tx.amount), 0) +
      invoiceRows.reduce((sum, row) => sum + row.paidTotal, 0);
    const totalBalance = accounts
      .filter((account) => account.type !== "credit")
      .reduce((sum, account) => sum + Number(account.current_balance), 0);

    return {
      totalBalance,
      income,
      receivedIncome,
      pendingIncome,
      expense,
      paidExpense,
      pendingExpense,
      balance: income - expense,
      projectedBalance: totalBalance + pendingIncome - pendingExpense,
    };
  }, [monthTransactions, accounts, creditAccountIds, invoiceRows]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, DisplayTransaction[]>();
    for (const tx of filtered) {
      const key = tx.date.slice(0, 10);
      const list = groups.get(key) ?? [];
      list.push(tx);
      groups.set(key, list);
    }
    for (const row of invoiceRows) {
      if (!groups.has(row.date)) groups.set(row.date, []);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered, invoiceRows]);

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

      const result = await updateTransaction(tx.id, {
        type: tx.type as "income" | "expense",
        amount: Number(tx.amount),
        account_id: tx.account_id,
        category_id: tx.category_id,
        date: tx.date.slice(0, 10),
        description: tx.description,
        notes: tx.notes,
        payment_method: tx.payment_method,
        is_paid: !tx.is_paid,
        recurrence: tx.is_recurring ? "fixed" : "once",
        installment_count: null,
        installment_current: null,
      });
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
              value: stats.totalBalance,
              icon: Wallet,
              iconWrap:
                "bg-sky-100 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300",
              tone: "auto" as const,
              signed: false,
            },
            {
              label: "Saldo previsto",
              value: stats.projectedBalance,
              icon: Sparkles,
              iconWrap:
                "bg-violet-100 text-violet-600 dark:bg-violet-500/20 dark:text-violet-300",
              tone: "auto" as const,
              signed: false,
            },
            {
              label: "Receitas",
              value: stats.income,
              icon: ArrowUpRight,
              iconWrap:
                "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
              tone: "income" as const,
              signed: false,
            },
            {
              label: "Despesas",
              value: stats.expense,
              icon: ArrowDownRight,
              iconWrap:
                "bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
              tone: "expense" as const,
              signed: false,
            },
            {
              label: "Balanço mensal",
              value: stats.balance,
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
            : null;
    router.replace(tipo ? `/transactions?tipo=${tipo}` : "/transactions", {
      scroll: false,
    });
  }

  const filterLabel =
    filter === "all"
      ? "Todas"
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
      <div className="shrink-0 space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-3xl font-bold tracking-tight">Transações</h1>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="rounded-full border-primary/30 text-primary"
                >
                  <Filter className="h-4 w-4" />
                  {filterLabel}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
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

            <Button
              variant="ghost"
              size="icon"
              aria-label="Buscar"
              onClick={() => setShowSearch((value) => !value)}
            >
              <Search className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {showSearch ? (
          <Input
            autoFocus
            placeholder="Buscar por descrição, categoria ou conta..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-md"
          />
        ) : null}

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
              ref={tableRef}
              className="table-fixed text-sm"
              style={{ width: tableMinWidth, minWidth: tableMinWidth }}
            >
              <colgroup>
                <col style={{ width: columnWidths.status }} />
                <col style={{ width: columnWidths.date }} />
                <col style={{ width: columnWidths.description }} />
                <col style={{ width: columnWidths.institution }} />
                <col style={{ width: columnWidths.method }} />
                <col style={{ width: columnWidths.category }} />
                <col style={{ width: columnWidths.account }} />
                <col style={{ width: columnWidths.amount }} />
                <col style={{ width: columnWidths.actions }} />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-secondary/95 text-left text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr className="border-b border-border/70">
                  <ResizableColumnHeader
                    label="Situação"
                    width={columnWidths.status}
                    minWidth={40}
                    maxWidth={80}
                    onResize={(width) => resizeColumnLive("status", width)}
                    onResizeEnd={(width) => resizeColumnEnd("status", width)}
                  />
                  <ResizableColumnHeader
                    label="Data"
                    width={columnWidths.date}
                    minWidth={72}
                    maxWidth={140}
                    onResize={(width) => resizeColumnLive("date", width)}
                    onResizeEnd={(width) => resizeColumnEnd("date", width)}
                  />
                  <ResizableColumnHeader
                    label="Descrição"
                    width={columnWidths.description}
                    minWidth={96}
                    maxWidth={360}
                    onResize={(width) =>
                      resizeColumnLive("description", width)
                    }
                    onResizeEnd={(width) =>
                      resizeColumnEnd("description", width)
                    }
                  />
                  <ResizableColumnHeader
                    label="Instituição"
                    width={columnWidths.institution}
                    minWidth={80}
                    maxWidth={280}
                    onResize={(width) =>
                      resizeColumnLive("institution", width)
                    }
                    onResizeEnd={(width) =>
                      resizeColumnEnd("institution", width)
                    }
                  />
                  <ResizableColumnHeader
                    label="Forma"
                    width={columnWidths.method}
                    minWidth={64}
                    maxWidth={140}
                    onResize={(width) => resizeColumnLive("method", width)}
                    onResizeEnd={(width) => resizeColumnEnd("method", width)}
                  />
                  <ResizableColumnHeader
                    label="Categoria"
                    width={columnWidths.category}
                    minWidth={80}
                    maxWidth={220}
                    onResize={(width) => resizeColumnLive("category", width)}
                    onResizeEnd={(width) =>
                      resizeColumnEnd("category", width)
                    }
                  />
                  <ResizableColumnHeader
                    label="Conta"
                    width={columnWidths.account}
                    minWidth={88}
                    maxWidth={240}
                    onResize={(width) => resizeColumnLive("account", width)}
                    onResizeEnd={(width) => resizeColumnEnd("account", width)}
                  />
                  <ResizableColumnHeader
                    label="Valor"
                    width={columnWidths.amount}
                    minWidth={72}
                    maxWidth={160}
                    align="right"
                    onResize={(width) => resizeColumnLive("amount", width)}
                    onResizeEnd={(width) => resizeColumnEnd("amount", width)}
                  />
                  <ResizableColumnHeader
                    label="Ações"
                    width={columnWidths.actions}
                    minWidth={56}
                    maxWidth={120}
                    align="right"
                    onResize={(width) => resizeColumnLive("actions", width)}
                    onResizeEnd={(width) => resizeColumnEnd("actions", width)}
                  />
                </tr>
              </thead>
              <tbody>
                {groupedByDate.map(([date, rows]) => {
                  const invoices = invoiceRows.filter(
                    (row) => row.date === date
                  );
                  const dayIncome = rows
                    .filter((tx) => tx.type === "income" && tx.is_paid)
                    .reduce((sum, tx) => sum + Number(tx.amount), 0);
                  const dayExpense =
                    rows
                      .filter((tx) => tx.type === "expense" && tx.is_paid)
                      .reduce((sum, tx) => sum + Number(tx.amount), 0) +
                    invoices.reduce((sum, row) => sum + row.total, 0);
                  const dayNet = dayIncome - dayExpense;

                  return (
                    <DateGroup
                      key={date}
                      date={date}
                      rows={rows}
                      invoices={invoices}
                      dayNet={dayNet}
                      pending={pending}
                      onTogglePaid={togglePaid}
                      onEdit={requestEdit}
                      onDelete={requestDelete}
                      onOpenInvoice={setInvoiceAccountId}
                    />
                  );
                })}
              </tbody>
            </table>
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
        open={Boolean(editing)}
        type={editing?.type === "income" ? "income" : "expense"}
        transaction={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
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
  dayNet,
  pending,
  onTogglePaid,
  onEdit,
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
  }[];
  dayNet: number;
  pending: boolean;
  onTogglePaid: (tx: DisplayTransaction) => void;
  onEdit: (tx: DisplayTransaction) => void;
  onDelete: (tx: DisplayTransaction) => void;
  onOpenInvoice: (accountId: string) => void;
}) {
  return (
    <>
      {invoices.map((invoice) => (
        <tr
          key={invoice.id}
          className="border-b border-border/50 transition hover:bg-secondary/30"
        >
          <td className="px-4 py-3">
            {invoice.outstanding <= 0 ? (
              <CheckCircle2 className="h-5 w-5 text-success" />
            ) : (
              <CircleAlert className="h-5 w-5 text-destructive" />
            )}
          </td>
          <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
            {formatDate(date, {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            })}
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
          <td className="px-2 py-3">
            <span className="text-xs text-muted-foreground">—</span>
          </td>
          <td className="px-2 py-3">
            <span className="inline-flex rounded-full bg-secondary px-2 py-1 text-xs font-medium">
              {paymentMethodLabels.credit}
            </span>
          </td>
          <td className="px-2 py-3">
            <span className="text-xs text-muted-foreground">Fatura</span>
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
          <td className="px-2 py-3 text-right">
            <button type="button" onClick={() => onOpenInvoice(invoice.account.id)}>
              <MoneyAmount
                value={invoice.total}
                tone="expense"
                signed
                className="text-sm hover:underline"
              />
            </button>
          </td>
          <td className="px-4 py-3 text-right">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenInvoice(invoice.account.id)}
            >
              Ver
            </Button>
          </td>
        </tr>
      ))}
      {rows.map((tx) => {
        const positive = tx.type === "income";
        const category = tx.categories as CategoryRel;
        const account = tx.accounts as AccountRel;
        const parsed = splitTransactionDescription(tx.description);
        const title =
          parsed.label ||
          category?.name ||
          (positive ? "Receita" : "Despesa");
        const method = tx.payment_method as PaymentMethod | null;
        return (
          <tr
            key={tx.id}
            className="border-b border-border/50 transition hover:bg-secondary/30"
          >
            <td className="px-4 py-3">
              <button
                type="button"
                onClick={() => onTogglePaid(tx)}
                disabled={pending || tx.type === "transfer"}
                className="rounded-full p-0.5"
                title={tx.is_paid ? "Paga" : "Pendente"}
              >
                {tx.is_paid ? (
                  <CheckCircle2 className="h-5 w-5 text-success" />
                ) : (
                  <CircleAlert className="h-5 w-5 text-destructive" />
                )}
              </button>
            </td>
            <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
              {formatDate(date, {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
              })}
            </td>
            <td className="px-2 py-3">
              <button
                type="button"
                onClick={() => onEdit(tx)}
                className="flex w-full min-w-0 flex-col gap-1 text-left"
              >
                <span className="block truncate font-medium hover:text-primary hover:underline" title={title}>
                  {title}
                </span>
                <div className="flex flex-wrap gap-1">
                  {tx.is_recurring ? (
                    <Badge variant="secondary" className="text-[10px]">
                      {positive ? "receita fixa" : "despesa fixa"}
                    </Badge>
                  ) : null}
                  {tx.installment_count && tx.installment_current ? (
                    <Badge variant="secondary" className="text-[10px]">
                      {tx.installment_current}/{tx.installment_count}
                    </Badge>
                  ) : null}
                </div>
              </button>
            </td>
            <td className="px-2 py-3">
              {parsed.contact ? (
                <span className="block truncate text-sm font-medium" title={parsed.contact}>
                  {parsed.contact}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3">
              {method ? (
                <span className="inline-flex rounded-full bg-secondary px-2 py-1 text-xs font-medium">
                  {paymentMethodLabels[method]}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className="px-2 py-3">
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
            <td className="px-2 py-3 text-right">
              <MoneyAmount
                value={Number(tx.amount)}
                tone={positive ? "income" : "expense"}
                signed
                className="text-sm"
              />
            </td>
            <td className="px-4 py-3 text-right">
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
      <tr className="border-b border-border/70 bg-secondary/50">
        <td
          colSpan={9}
          className="px-4 py-2 text-right text-xs text-muted-foreground"
        >
          Saldo do final do dia{" "}
          <span className="font-semibold text-foreground">
            {formatCurrency(dayNet)}
          </span>
        </td>
      </tr>
    </>
  );
}
