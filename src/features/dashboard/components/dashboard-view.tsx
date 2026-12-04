"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CreditCard,
  RotateCcw,
  SlidersHorizontal,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MoneyAmount } from "@/components/shared/money-amount";
import { formatCurrency, formatDate } from "@/utils/format";
import { CategoryDonutChart } from "@/features/dashboard/components/category-donut-chart";
import { DashboardLayoutSection } from "@/features/dashboard/components/dashboard-layout-section";
import {
  canvasHeightFromLayout,
  DEFAULT_DASHBOARD_LAYOUT,
  DASHBOARD_LAYOUT_SLOTS,
  readDashboardLayout,
  writeDashboardLayout,
  type DashboardBox,
  type DashboardLayout,
  type DashboardLayoutSlot,
} from "@/features/dashboard/lib/dashboard-layout";
import { transactionDisplayTitle } from "@/lib/transaction-description";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type DashboardStats = Awaited<
  ReturnType<typeof import("@/features/transactions/actions").getDashboardStats>
>;

type TxSummary = DashboardStats["topExpenses"][number];

function TxRow({ tx }: { tx: TxSummary }) {
  const positive = tx.type === "income";
  const categoryName =
    (tx.categories as { name?: string } | null)?.name ?? "";
  const title =
    transactionDisplayTitle(tx.description) ||
    categoryName ||
    (positive ? "Receita" : "Despesa");
  const origin =
    "source" in tx && tx.source === "credit"
      ? "Cartão"
      : "source" in tx && tx.source === "cash"
        ? "Conta"
        : null;

  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground">
          {[
            origin,
            categoryName && title !== categoryName ? categoryName : null,
            formatDate(tx.date, { day: "2-digit", month: "short" }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <MoneyAmount
        value={Number(tx.amount)}
        tone={positive ? "income" : "expense"}
        signed
        className="shrink-0 text-sm"
      />
    </div>
  );
}

export function DashboardView({ stats }: { stats: DashboardStats }) {
  const [adjusting, setAdjusting] = useState(false);
  const [layout, setLayout] = useState<DashboardLayout>(DEFAULT_DASHBOARD_LAYOUT);
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLayout(readDashboardLayout());
  }, []);

  const updateBox = useCallback((slot: DashboardLayoutSlot, box: DashboardBox) => {
    setLayout((current) => {
      const next: DashboardLayout = {
        freeform: true,
        boxes: { ...current.boxes, [slot]: box },
      };
      writeDashboardLayout(next);
      return next;
    });
  }, []);

  function captureBoxesFromDom(): DashboardLayout {
    const canvas = canvasRef.current;
    if (!canvas) {
      return {
        freeform: true,
        boxes: structuredClone(DEFAULT_DASHBOARD_LAYOUT.boxes),
      };
    }

    const canvasRect = canvas.getBoundingClientRect();
    const boxes = { ...DEFAULT_DASHBOARD_LAYOUT.boxes };

    for (const slot of DASHBOARD_LAYOUT_SLOTS) {
      const node = canvas.querySelector(
        `[data-dashboard-slot="${slot}"]`
      ) as HTMLElement | null;
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      boxes[slot] = {
        x: Math.max(0, Math.round(rect.left - canvasRect.left)),
        y: Math.max(0, Math.round(rect.top - canvasRect.top)),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    }

    return { freeform: true, boxes };
  }

  function toggleAdjust() {
    if (adjusting) {
      setAdjusting(false);
      return;
    }
    if (!layout.freeform) {
      const captured = captureBoxesFromDom();
      writeDashboardLayout(captured);
      setLayout(captured);
    }
    setAdjusting(true);
  }

  function resetLayout() {
    const next = structuredClone(DEFAULT_DASHBOARD_LAYOUT);
    writeDashboardLayout(next);
    setLayout(next);
    setAdjusting(false);
    toast.success("Layout resetado");
  }

  async function copyLayout() {
    const payload = JSON.stringify(layout, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      toast.success("Config do layout copiada");
    } catch {
      toast.message(payload);
    }
  }

  const freeform = layout.freeform || adjusting;

  const metrics = [
    {
      label: "Saldo atual",
      value: stats.totalBalance,
      href: "/accounts",
      icon: Wallet,
      iconWrap: "bg-sky-100 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300",
      amountTone: "auto" as const,
      hint: `Previsto ${formatCurrency(stats.projectedBalance)}`,
    },
    {
      label: "Receitas",
      // Valor grande = já recebido; pendente só no subtítulo.
      value: stats.receivedIncome,
      href: "/transactions?tipo=receitas",
      icon: ArrowUpRight,
      iconWrap:
        "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
      amountTone: "income" as const,
      hint:
        stats.pendingIncome > 0.004
          ? `${formatCurrency(stats.pendingIncome)} a receber`
          : "Tudo recebido",
      hintTone:
        stats.pendingIncome > 0.004 ? ("income" as const) : ("muted" as const),
    },
    {
      label: "Despesas",
      // Valor grande = já pago (caixa + fatura, sem duplicar Pagamento de fatura).
      value: stats.paidExpense,
      href: "/transactions?tipo=despesas",
      icon: ArrowDownRight,
      iconWrap:
        "bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
      amountTone: "expense" as const,
      hint:
        stats.expense <= 0
          ? "Nenhuma despesa no mês"
          : stats.pendingExpense > 0.004
            ? `${formatCurrency(stats.pendingExpense)} a pagar`
            : "Tudo pago",
      hintTone:
        stats.pendingExpense > 0.004
          ? ("expense" as const)
          : ("muted" as const),
    },
    {
      label: "Cartão de crédito",
      value: stats.creditCardMonth,
      href: "/cards",
      icon: CreditCard,
      iconWrap:
        "bg-violet-100 text-violet-600 dark:bg-violet-500/20 dark:text-violet-300",
      amountTone: "expense" as const,
      hint:
        stats.creditCardDebt > 0
          ? `${formatCurrency(stats.creditCardDebt)} a pagar no mês`
          : "Fatura do mês quitada",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Dashboard
          </h1>
          <p className="mt-1 text-sm capitalize text-muted-foreground">
            {stats.monthLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {adjusting ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={copyLayout}>
                Copiar config
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={resetLayout}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Resetar
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant={adjusting ? "default" : "outline"}
            size="sm"
            onClick={toggleAdjust}
          >
            <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
            {adjusting ? "Sair do ajuste" : "Ajustar layout"}
          </Button>
        </div>
      </div>

      <div
        data-dashboard-layout-config={JSON.stringify(layout)}
        className="hidden"
        aria-hidden
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <Link key={metric.label} href={metric.href} className="group">
              <Card className="h-full border-border/70 transition-shadow hover:shadow-soft">
                <CardContent className="flex items-center gap-3 p-4">
                  <div
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
                      metric.iconWrap
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">
                      {metric.label}
                    </p>
                    <MoneyAmount
                      value={metric.value}
                      tone={metric.amountTone}
                      signed={false}
                      className="text-lg font-bold tracking-tight"
                    />
                    <p
                      className={cn(
                        "mt-0.5 truncate text-[11px]",
                        "hintTone" in metric && metric.hintTone === "expense"
                          ? "text-destructive"
                          : "hintTone" in metric && metric.hintTone === "income"
                            ? "text-success"
                            : "text-muted-foreground"
                      )}
                    >
                      {metric.hint}
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground/70 transition group-hover:text-primary" />
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <div
        ref={canvasRef}
        className={cn(
          "relative",
          freeform ? "w-full" : "space-y-6",
          adjusting &&
            "rounded-xl border border-dashed border-primary/40 bg-secondary/20"
        )}
        style={
          freeform
            ? { minHeight: canvasHeightFromLayout(layout) }
            : undefined
        }
      >
      <div
        className={cn(!freeform && "grid gap-4 lg:grid-cols-2")}
      >
        <DashboardLayoutSection
          slot="expenseCategories"
          box={layout.boxes.expenseCategories}
          freeform={freeform}
          adjusting={adjusting}
          onBoxChange={updateBox}
        >
          <Card className="border-border/70">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-base font-semibold">
                Despesas por categoria
              </CardTitle>
              <Link
                href="/categories"
                className="text-xs font-semibold uppercase tracking-wide text-primary hover:underline"
              >
                Ver mais
              </Link>
            </CardHeader>
            <CardContent className="pb-4">
              <CategoryDonutChart
                key={`expense-${stats.monthLabel}-${stats.expense}`}
                data={stats.expensesByCategory}
                emptyLabel="Sem despesas"
              />
            </CardContent>
          </Card>
        </DashboardLayoutSection>

        <DashboardLayoutSection
          slot="incomeCategories"
          box={layout.boxes.incomeCategories}
          freeform={freeform}
          adjusting={adjusting}
          onBoxChange={updateBox}
        >
          <Card className="border-border/70">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-base font-semibold">
                Receitas por categoria
              </CardTitle>
              <Link
                href="/categories"
                className="text-xs font-semibold uppercase tracking-wide text-primary hover:underline"
              >
                Ver mais
              </Link>
            </CardHeader>
            <CardContent className="pb-4">
              <CategoryDonutChart
                key={`income-${stats.monthLabel}-${stats.income}`}
                data={stats.incomeByCategory}
                emptyLabel="Sem receitas"
              />
            </CardContent>
          </Card>
        </DashboardLayoutSection>
      </div>

      <div className={cn(!freeform && "grid gap-4 lg:grid-cols-2")}>
        <DashboardLayoutSection
          slot="topExpenses"
          box={layout.boxes.topExpenses}
          freeform={freeform}
          adjusting={adjusting}
          onBoxChange={updateBox}
        >
          <Card className="border-border/70">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-base font-semibold">
                Maiores gastos
              </CardTitle>
              <Link
                href="/transactions?tipo=despesas"
                className="text-xs font-semibold uppercase tracking-wide text-primary hover:underline"
              >
                Ver mais
              </Link>
            </CardHeader>
            <CardContent>
              {stats.topExpenses.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Sem despesas neste mês.
                </p>
              ) : (
                <div className="divide-y divide-border/60">
                  {stats.topExpenses.map((tx) => (
                    <TxRow key={tx.id} tx={tx} />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </DashboardLayoutSection>
      </div>
      </div>
    </div>
  );
}
