"use client";

import { useMemo } from "react";
import { useTheme } from "next-themes";
import { ChevronDown, ChevronLeft, ChevronRight, Menu, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFinanceMonthState } from "@/components/layout/finance-month-provider";
import { shiftFinanceMonthAmong } from "@/lib/finance-month-options";
import { financeMonthLabel, useUIStore } from "@/store/ui-store";
import { UserMenu } from "@/features/auth/components/user-menu";

export function AppHeader() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const setMobileNavOpen = useUIStore((s) => s.setMobileNavOpen);
  const {
    month: financeMonth,
    ready: monthReady,
    monthsWithData,
  } = useFinanceMonthState();
  const setFinanceMonth = useUIStore((s) => s.setFinanceMonth);

  const label = financeMonthLabel(
    financeMonth.year,
    financeMonth.month,
    true
  );

  const options = useMemo(
    () =>
      monthsWithData.map((item) => ({
        ...item,
        label: financeMonthLabel(item.year, item.month, true),
      })),
    [monthsWithData]
  );

  const previousMonth = shiftFinanceMonthAmong(
    monthsWithData,
    financeMonth,
    -1
  );
  const nextMonth = shiftFinanceMonthAmong(monthsWithData, financeMonth, 1);

  return (
    <header className="sticky top-0 z-40 grid h-16 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-border/60 bg-background/90 px-4 backdrop-blur-xl lg:px-8">
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={() => setMobileNavOpen(true)}
          aria-label="Abrir menu"
        >
          <Menu className="h-5 w-5" />
        </Button>
      </div>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={!previousMonth}
          onClick={() => {
            if (!previousMonth) return;
            setFinanceMonth(previousMonth.year, previousMonth.month);
          }}
          aria-label="Mês anterior"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="relative inline-flex w-44 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-border bg-card px-4 py-1.5 text-sm font-medium capitalize text-foreground shadow-soft transition hover:bg-secondary"
            >
              <span className={monthReady ? undefined : "invisible"}>{label}</span>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="max-h-72 w-48 overflow-y-auto">
            {options.map((option) => {
              const active =
                option.year === financeMonth.year &&
                option.month === financeMonth.month;
              return (
                <DropdownMenuItem
                  key={`${option.year}-${option.month}`}
                  onSelect={() => setFinanceMonth(option.year, option.month)}
                  className={active ? "bg-accent font-semibold text-primary" : ""}
                >
                  {option.label}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={!nextMonth}
          onClick={() => {
            if (!nextMonth) return;
            setFinanceMonth(nextMonth.year, nextMonth.month);
          }}
          aria-label="Próximo mês"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex items-center justify-end gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label="Alternar tema"
          onClick={() =>
            setTheme(
              (theme === "system" ? resolvedTheme : theme) === "dark"
                ? "light"
                : "dark"
            )
          }
        >
          <Sun className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
        </Button>

        <UserMenu showLabel />
      </div>
    </header>
  );
}
