"use client";

import { useMemo, useRef, useState, useTransition } from "react";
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

  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2_000_000) {
      toast.error("Arquivo muito grande. Use um CSV ou OFX de até 2 MB.");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setFileName(file.name);
      setText(String(reader.result ?? ""));
    };
    reader.onerror = () => {
      toast.error("Não foi possível ler o arquivo.");
    };
    reader.readAsText(file);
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
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Importar extrato</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {account ? (
              <>
                Receitas e despesas entram em{" "}
                <span className="font-medium text-foreground">{account.name}</span>
                {" "}como pagas.
              </>
            ) : (
              "Receitas e despesas entram nesta conta como pagas."
            )}{" "}
            Aceita CSV, TXT ou OFX. O que já existir não é alterado.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt,.ofx,.qfx,text/csv,text/plain"
              className="sr-only"
              onChange={onFile}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileRef.current?.click()}
              disabled={pending}
            >
              <Upload className="h-4 w-4" />
              Escolher arquivo
            </Button>
            {fileName ? (
              <span className="truncate text-sm text-muted-foreground">
                {fileName}
              </span>
            ) : null}
          </div>

          <textarea
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setFileName(null);
            }}
            disabled={pending}
            rows={4}
            placeholder={"Ou cole as linhas do extrato\n02/03/2026;Salário;3500,00"}
            className="flex max-h-28 w-full resize-y rounded-xl border border-input bg-card px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          />

          {text.trim() && lines.length === 0 ? (
            <p className="text-sm text-destructive" role="alert">
              Não reconheci lançamentos. O arquivo precisa ter data, descrição e valor.
            </p>
          ) : null}

          {lines.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-border">
              <ul className="max-h-52 divide-y divide-border overflow-y-auto">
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
              <div className="space-y-1 border-t border-border bg-secondary/40 px-3 py-2 text-sm">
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

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={pending}>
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
  );
}

function formatStatementDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("pt-BR");
}
