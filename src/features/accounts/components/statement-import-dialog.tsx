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
import { importBankStatement } from "@/features/transactions/actions";
import { parseBankStatement } from "@/lib/invoice-import";
import { paymentMethodLabels } from "@/lib/labels";
import { formatCurrency } from "@/utils/format";
import type { AccountWithCredit } from "@/types";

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
    if (fileRef.current) fileRef.current.value = "";
    const timer = window.setTimeout(() => fileRef.current?.click(), 0);
    return () => window.clearTimeout(timer);
  }, [open, account?.id]);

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
      const skipped = result.data?.skipped ?? 0;

      if (inserted === 0) {
        toast.message("Esses lançamentos já estavam na conta.");
      } else {
        const imported =
          inserted === 1
            ? "1 lançamento importado"
            : `${inserted} lançamentos importados`;
        const already =
          skipped > 0
            ? skipped === 1
              ? " · 1 já existia"
              : ` · ${skipped} já existiam`
            : "";
        toast.success(`${imported}${already}`);
      }

      reset();
      onOpenChange(false);
      router.refresh();
    });
  }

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
        <DialogContent className="flex max-h-[min(72vh,720px)] w-[min(920px,calc(100vw-2rem))] max-w-none flex-col overflow-hidden sm:max-w-none">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              Importar extrato
              {account ? ` · ${account.name}` : ""}
            </DialogTitle>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => fileRef.current?.click()}
                disabled={pending}
              >
                <Upload className="h-4 w-4" />
                Trocar arquivo
              </Button>
              {fileName ? (
                <span className="truncate text-sm text-muted-foreground">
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
                  {lines.map((line) => (
                    <li
                      key={`${line.type}-${line.date}-${line.description}-${line.amount}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{line.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatStatementDate(line.date)} ·{" "}
                          {line.type === "income" ? "Receita" : "Despesa"}
                          {line.paymentMethod
                            ? ` · ${paymentMethodLabels[line.paymentMethod]}`
                            : ""}
                        </p>
                      </div>
                      <span
                        className={
                          line.type === "income"
                            ? "shrink-0 tabular-nums text-success"
                            : "shrink-0 tabular-nums text-destructive"
                        }
                      >
                        {line.type === "income" ? "+" : "−"}
                        {formatCurrency(line.amount)}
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
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(incomeTotal - expenseTotal)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Receitas {formatCurrency(incomeTotal)} · Despesas{" "}
                    {formatCurrency(expenseTotal)}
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
              Importar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function formatStatementDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("pt-BR");
}
