"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MoneyAmount } from "@/components/shared/money-amount";
import { formatCurrency } from "@/utils/format";
import type { CurrencyCode } from "@/lib/constants";

export type InvoiceDetailLine = {
  id: string;
  date: string;
  description: string;
  category: string | null;
  amount: number;
  isPaid: boolean;
};

export function InvoiceDetailsDialog({
  open,
  onOpenChange,
  accountName,
  currency,
  cycleLabel,
  dueText,
  total,
  outstanding,
  lines,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountName: string;
  currency: CurrencyCode;
  cycleLabel: string;
  dueText: string;
  total: number;
  outstanding: number;
  lines: InvoiceDetailLine[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Fatura · {accountName}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">{cycleLabel}</p>
              <p className="text-sm text-muted-foreground">{dueText}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Valor total</p>
              <MoneyAmount
                value={total}
                currency={currency}
                tone="expense"
                className="text-xl"
              />
            </div>
          </div>

          {lines.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
              Nenhum lançamento nesta fatura.
            </p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {lines.map((line) => (
                <li
                  key={line.id}
                  className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{line.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInvoiceDate(line.date)}
                      {line.category ? ` · ${line.category}` : ""}
                      {line.isPaid ? " · paga" : " · em aberto"}
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums">
                    {formatCurrency(line.amount, currency)}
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
                {formatCurrency(outstanding, currency)}
              </span>
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function formatInvoiceDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("pt-BR");
}
