"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleHelp, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { mainNav, secondaryNav, type NavItem } from "@/lib/navigation";
import { useUIStore } from "@/store/ui-store";
import { useFinanceMonthState } from "@/components/layout/finance-month-provider";
import { APP_NAME } from "@/lib/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const LEAVE_DELAY_MS = 180;

export function AppSidebar() {
  const pathname = usePathname();
  const { ready: storeReady } = useFinanceMonthState();
  const openCreate = useUIStore((s) => s.openCreate);

  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Só recolhe após hidratar — evita flicker/tooltip no SSR.
  const collapsed = storeReady && !hovered && !menuOpen;

  useEffect(() => {
    return () => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
    };
  }, []);

  function clearLeaveTimer() {
    if (leaveTimer.current) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }

  function handleEnter() {
    clearLeaveTimer();
    setHovered(true);
  }

  function handleLeave() {
    clearLeaveTimer();
    leaveTimer.current = setTimeout(() => {
      setHovered(false);
      leaveTimer.current = null;
    }, LEAVE_DELAY_MS);
  }

  function navLink(item: NavItem, options?: { active?: boolean }) {
    const active =
      options?.active ??
      (pathname === item.href || pathname.startsWith(`${item.href}/`));
    const Icon = item.icon;
    const link = (
      <Link
        href={item.href}
        className={cn(
          "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
          active
            ? "bg-primary/5 text-primary"
            : "text-muted-foreground hover:bg-secondary hover:text-foreground",
          collapsed && "justify-center px-0"
        )}
      >
        {active ? (
          <span className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-primary" />
        ) : null}
        <Icon className="relative z-10 h-[18px] w-[18px] shrink-0" />
        {!collapsed && (
          <span className="relative z-10 flex flex-1 items-center justify-between gap-2">
            {item.title}
            {item.premium ? (
              <Badge variant="secondary" className="text-[10px]">
                IA
              </Badge>
            ) : null}
          </span>
        )}
      </Link>
    );

    if (!collapsed) return link;

    return (
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">{item.title}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <aside
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className={cn(
        "sticky top-0 z-30 hidden h-dvh shrink-0 border-r border-sidebar-border bg-sidebar transition-[width] duration-300 lg:flex lg:flex-col",
        collapsed ? "w-[76px]" : "w-[240px]"
      )}
    >
      <div className={cn("px-4 pt-5", collapsed && "px-2")}>
        <Link href="/dashboard" className="mb-5 flex items-center px-1">
          {!collapsed ? (
            <span className="text-xl font-bold tracking-tight text-primary">
              {APP_NAME}
            </span>
          ) : (
            <span className="mx-auto text-lg font-bold text-primary">GD</span>
          )}
        </Link>

        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              className={cn(
                "w-full rounded-full shadow-soft",
                collapsed && "h-10 w-10 px-0"
              )}
            >
              <Plus className="h-4 w-4" />
              {!collapsed ? "Novo" : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-48"
            onCloseAutoFocus={(event) => event.preventDefault()}
            onMouseEnter={handleEnter}
          >
            <DropdownMenuItem onSelect={() => openCreate("income")}>
              Receita
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openCreate("expense")}>
              Despesa
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openCreate("account")}>
              Conta
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openCreate("category")}>
              Categoria
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav className="mt-4 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 pb-3">
        {mainNav.map((item) => (
          <div key={item.href}>{navLink(item)}</div>
        ))}
      </nav>

      <div className="space-y-0.5 border-t border-sidebar-border p-2">
        {secondaryNav.map((item) => (
          <div key={item.href}>
            {navLink(item, { active: pathname.startsWith(item.href) })}
          </div>
        ))}
        {collapsed ? (
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <a
                href="mailto:suporte@gdfinances.app"
                className="flex items-center justify-center rounded-xl px-0 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <CircleHelp className="h-[18px] w-[18px]" />
              </a>
            </TooltipTrigger>
            <TooltipContent side="right">Central de Ajuda</TooltipContent>
          </Tooltip>
        ) : (
          <a
            href="mailto:suporte@gdfinances.app"
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <CircleHelp className="h-[18px] w-[18px]" />
            Central de Ajuda
          </a>
        )}
      </div>
    </aside>
  );
}
