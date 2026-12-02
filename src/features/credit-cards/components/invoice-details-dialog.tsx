"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MoneyAmount } from "@/components/shared/money-amount";
import {
  cycleForDueMonth,
  listInvoiceExpenses,
  shiftInvoiceCycle,
  toISODate,
  type InvoiceCycle,
} from "@/lib/credit-invoice";
import { formatCurrency } from "@/utils/format";
import type { CurrencyCode } from "@/lib/constants";

type InvoiceAccount = {
  id: string;
  name: string;
  currency: CurrencyCode;
  closingDay: number;
  dueDay: number;
};

type InvoiceTransaction = {
  id: string;
  account_id: string;
  type: string;
  date: string;
  amount: number | string;
  description: string | null;
  notes?: string | null;
  is_paid: boolean;
  categories?: { name?: string | null } | { name?: string | null }[] | null;
};

export function InvoiceDetailsDialog({
  open,
  onOpenChange,
  account,
  transactions,
  initialDueDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: InvoiceAccount | null;
  transactions: InvoiceTransaction[];
  initialDueDate: Date | null;
}) {
  const accountId = account?.id ?? "";
  const closingDay = account?.closingDay ?? 1;
  const dueDay = account?.dueDay ?? 10;
  const initialKey = initialDueDate ? toISODate(initialDueDate) : "";
  const [cursor, setCursor] = useState<InvoiceCycle | null>(null);

  useEffect(() => {
    if (!open || !accountId || !initialDueDate) {
      setCursor(null);
      return;
    }
    setCursor(
      cycleForDueMonth(
        closingDay,
        dueDay,
        initialDueDate.getFullYear(),
        initialDueDate.getMonth()
      )
    );
  }, [open, accountId, closingDay, dueDay, initialKey, initialDueDate]);

  const lines = useMemo(() => {
    if (!account || !cursor) return [];
    return listInvoiceExpenses(transactions, account.id, cursor);
  }, [account, cursor, transactions]);

  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const outstanding = lines
    .filter((line) => !line.isPaid)
    .reduce((sum, line) => sum + line.amount, 0);

  function shift(delta: number) {
    if (!account || !cursor) return;
    setCursor(shiftInvoiceCycle(cursor, account.closingDay, account.dueDay, delta));
  }

  const dueText = cursor
    ? `${cursor.dueDate.getTime() < Date.now() ? "Venceu em" : "Vence em"} ${formatLongDate(cursor.dueDate)}`
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] w-[min(920px,calc(100vw-2rem))] max-w-none flex-col overflow-hidden sm:max-w-none">
        <DialogHeader>
          <DialogTitle>Fatura · {account?.name ?? "Cartão"}</DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => shift(-1)}>
              <ChevronLeft className="h-4 w-4" />
              Anterior
            </Button>
            <div className="min-w-0 flex-1 text-center">
              <p className="text-sm text-muted-foreground">
                {cursor ? formatCycle(cursor) : ""}
              </p>
              <p className="text-sm text-muted-foreground">{dueText}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => shift(1)}>
              Próxima
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="text-right">
            <p className="text-xs text-muted-foreground">Valor total</p>
            <MoneyAmount
              value={total}
              currency={account?.currency ?? "BRL"}
              tone="expense"
              className="text-xl"
            />
          </div>

          {lines.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
              Nenhum lançamento nesta fatura.
            </p>
          ) : (
            <ul className="min-h-[52vh] flex-1 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {lines.map((line) => (
                <li
                  key={line.id}
                  className="flex items-start justify-between gap-4 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium leading-snug">{line.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInvoiceDate(line.date)}
                      {line.category ? ` · ${line.category}` : ""}
                      {line.isPaid ? " · paga" : " · em aberto"}
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums">
                    {formatCurrency(line.amount, account?.currency ?? "BRL")}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              {lines.length === 1 ? "1 lançamento" : `${lines.length} lançamentos`}
            </span>
            <span>
              Em aberto{" "}
              <span className="font-semibold tabular-nums">
                {formatCurrency(outstanding, account?.currency ?? "BRL")}
              </span>
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function formatCycle(cycle: InvoiceCycle) {
  const start = cycle.start.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
  });
  const end = cycle.end.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
  });
  return `${start} – ${end}`;
}

function formatLongDate(date: Date) {
  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatInvoiceDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("pt-BR");
}
