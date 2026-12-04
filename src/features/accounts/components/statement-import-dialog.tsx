"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  importBankStatement,
  previewBankStatementImport,
} from "@/features/transactions/actions";
import { parseBankStatement } from "@/lib/invoice-import";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/utils/format";
import type { AccountWithCredit } from "@/types";

type PreviewItem = {
  status:
    | "skip"
    | "confirm_unpaid"
    | "confirm_series"
    | "skip_covered"
    | "pay_invoice"
    | "insert";
  description: string;
  amount: number;
  type: "income" | "expense";
  date: string;
  matchedAs: string | null;
  previousAmount: number | null;
};

type PreviewStats = {
  total: number;
  skip: number;
  confirm: number;
  insert: number;
};

function statusLabel(item: PreviewItem) {
  switch (item.status) {
    case "confirm_unpaid":
    case "confirm_series":
      return "Confirmar pagamento";
    case "pay_invoice":
      return "Quitar fatura";
    case "insert":
      return "Novo";
    case "skip":
      return "Já existe";
    case "skip_covered":
      return "Já coberto";
  }
}

function statusClass(status: PreviewItem["status"]) {
  switch (status) {
    case "confirm_unpaid":
    case "confirm_series":
    case "pay_invoice":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "insert":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
    case "skip":
    case "skip_covered":
      return "bg-secondary text-muted-foreground";
  }
}

export function StatementImportDialog({
  account,
  open,
  onOpenChange,
}: {
  account: AccountWithCredit | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
  const [previewStats, setPreviewStats] = useState<PreviewStats | null>(null);
  const [previewPending, setPreviewPending] = useState(false);
  const [pending, startTransition] = useTransition();

  const lines = useMemo(() => parseBankStatement(text), [text]);
  const incomeTotal = lines
    .filter((line) => line.type === "income")
    .reduce((sum, line) => sum + line.amount, 0);
  const expenseTotal = lines
    .filter((line) => line.type === "expense")
    .reduce((sum, line) => sum + line.amount, 0);

  const ready = Boolean(fileName) || Boolean(text.trim());

  function reset() {
    setText("");
    setFileName(null);
    setPreviewItems([]);
    setPreviewStats(null);
    setPreviewPending(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  function close() {
    if (pending) return;
    reset();
    onOpenChange(false);
  }

  useEffect(() => {
    if (!open) return;
    setText("");
    setFileName(null);
    setPreviewItems([]);
    setPreviewStats(null);
    if (fileRef.current) fileRef.current.value = "";
    const timer = window.setTimeout(() => fileRef.current?.click(), 0);
    return () => window.clearTimeout(timer);
  }, [open, account?.id]);

  useEffect(() => {
    if (!open || !account || lines.length === 0) {
      setPreviewItems([]);
      setPreviewStats(null);
      setPreviewPending(false);
      return;
    }

    let cancelled = false;
    setPreviewPending(true);

    void (async () => {
      const result = await previewBankStatementImport({
        accountId: account.id,
        lines,
      });
      if (cancelled) return;
      setPreviewPending(false);
      if (result.error || !result.data) {
        setPreviewItems([]);
        setPreviewStats(null);
        return;
      }
      setPreviewItems(result.data.items);
      setPreviewStats(result.data.stats);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, account, lines]);

  function readFile(file: File) {
    if (file.size > 2_000_000) {
      toast.error("Arquivo muito grande. Use um CSV ou OFX de até 2 MB.");
      if (fileRef.current) fileRef.current.value = "";
      if (!ready) onOpenChange(false);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setFileName(file.name);
      setText(String(reader.result ?? ""));
    };
    reader.onerror = () => {
      toast.error("Não foi possível ler o arquivo.");
      if (!ready) onOpenChange(false);
    };
    reader.readAsText(file);
  }

  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      if (!ready) onOpenChange(false);
      return;
    }
    readFile(file);
  }

  function onFileCancel() {
    if (!ready) onOpenChange(false);
  }

  function confirmImport() {
    if (!account) return;
    if (lines.length === 0) {
      toast.error(
        "Nenhum lançamento reconhecido. Use CSV ou OFX com data, descrição e valor."
      );
      return;
    }

    startTransition(async () => {
      const result = await importBankStatement({
        accountId: account.id,
        lines,
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      const inserted = result.data?.inserted ?? 0;
      const confirmed = result.data?.confirmed ?? 0;
      const skipped = result.data?.skipped ?? 0;
      const invoicesPaid = result.data?.invoicesPaid ?? 0;

      if (inserted === 0 && confirmed === 0 && invoicesPaid === 0) {
        toast.message("Esses lançamentos já estavam na conta.");
      } else {
        const parts: string[] = [];
        if (invoicesPaid > 0) {
          parts.push(
            invoicesPaid === 1
              ? "1 fatura quitada"
              : `${invoicesPaid} faturas quitadas`
          );
        }
        const otherConfirmed = Math.max(0, confirmed - invoicesPaid);
        if (otherConfirmed > 0) {
          parts.push(
            otherConfirmed === 1
              ? "1 pagamento confirmado (fixa/parcela)"
              : `${otherConfirmed} pagamentos confirmados (fixas/parcelas)`
          );
        }
        if (inserted > 0) {
          parts.push(
            inserted === 1 ? "1 lançamento novo" : `${inserted} lançamentos novos`
          );
        }
        if (skipped > 0) {
          parts.push(
            skipped === 1 ? "1 ignorado" : `${skipped} ignorados`
          );
        }
        toast.success(parts.join(" · "));
      }

      reset();
      onOpenChange(false);
      router.refresh();
    });
  }

  const listItems = previewItems.length > 0 ? previewItems : null;

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.txt,.ofx,.qfx,text/csv,text/plain"
        className="sr-only"
        onChange={onFile}
        onCancel={onFileCancel}
      />

      <Dialog
        open={open && ready}
        onOpenChange={(next) => {
          if (!next) close();
          else onOpenChange(true);
        }}
      >
        <DialogContent className="flex h-[min(92vh,920px)] w-[min(1120px,calc(100vw-2rem))] max-w-none flex-col overflow-hidden sm:max-w-none">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              Importar extrato
              {account ? ` · ${account.name}` : ""}
            </DialogTitle>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="flex shrink-0 flex-wrap items-center gap-3 py-1">
              <Button
                type="button"
                variant="outline"
                className="shrink-0"
                onClick={() => fileRef.current?.click()}
                disabled={pending}
              >
                <Upload className="h-4 w-4" />
                Trocar arquivo
              </Button>
              {fileName ? (
                <span className="min-w-0 truncate text-sm text-muted-foreground">
                  {fileName}
                </span>
              ) : null}
            </div>

            {text.trim() && lines.length === 0 ? (
              <p className="shrink-0 text-sm text-destructive" role="alert">
                Não reconheci lançamentos. O arquivo precisa ter data, descrição
                e valor.
              </p>
            ) : null}

            {lines.length > 0 ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border">
                <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
                  {(listItems ??
                    lines.map((line) => ({
                      status: "insert" as const,
                      description: line.description,
                      amount: line.amount,
                      type: line.type,
                      date: line.date,
                      matchedAs: null,
                      previousAmount: null,
                    }))
                  ).map((item) => (
                    <li
                      key={`${item.status}-${item.type}-${item.date}-${item.description}-${item.amount}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2">
                          <p className="truncate font-medium">
                            {item.description}
                          </p>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                              statusClass(item.status)
                            )}
                          >
                            {previewPending && !listItems
                              ? "…"
                              : statusLabel(item)}
                          </span>
                        </div>
                      </div>
                      <span
                        className={
                          item.type === "income"
                            ? "shrink-0 tabular-nums text-success"
                            : "shrink-0 tabular-nums text-destructive"
                        }
                      >
                        {item.type === "income" ? "+" : "−"}
                        {formatCurrency(item.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="shrink-0 space-y-1 border-t border-border bg-secondary/40 px-3 py-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">
                      {lines.length === 1
                        ? "1 lançamento"
                        : `${lines.length} lançamentos`}
                      {previewStats
                        ? ` · ${previewStats.confirm} a confirmar · ${previewStats.insert} novos · ${previewStats.skip} ignorados`
                        : ""}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(incomeTotal - expenseTotal)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Receitas {formatCurrency(incomeTotal)} · Despesas{" "}
                    {formatCurrency(expenseTotal)}
                    {previewPending ? " · analisando fixas…" : ""}
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          <DialogFooter className="shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={pending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={confirmImport}
              disabled={pending || lines.length === 0}
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {previewStats && previewStats.confirm > 0
                ? "Confirmar e importar"
                : "Importar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
