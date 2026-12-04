"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ACCOUNT_COLORS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import {
  createPaymentMethod,
  deletePaymentMethod,
  updatePaymentMethod,
  type PaymentMethodListItem,
} from "@/features/payment-methods/actions";
import type { PaymentMethodInput } from "@/lib/validations/finance";

const emptyForm: PaymentMethodInput = {
  name: "",
  color: ACCOUNT_COLORS[0],
};

export function PaymentMethodsManager({
  methods,
}: {
  methods: PaymentMethodListItem[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentMethodListItem | null>(null);
  const [form, setForm] = useState<PaymentMethodInput>(emptyForm);
  const [search, setSearch] = useState("");
  const [pending, startTransition] = useTransition();
  const [pendingDelete, setPendingDelete] =
    useState<PaymentMethodListItem | null>(null);

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? methods.filter((method) =>
          method.name.toLowerCase().includes(query)
        )
      : methods;
    return filtered;
  }, [methods, search]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setOpen(true);
  }

  function openEdit(method: PaymentMethodListItem) {
    setEditing(method);
    setForm({
      name: method.name,
      color: method.color,
    });
    setOpen(true);
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = editing
        ? await updatePaymentMethod(editing.id, form)
        : await createPaymentMethod(form);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(
        editing ? "Forma atualizada" : "Forma de pagamento criada"
      );
      setOpen(false);
      router.refresh();
    });
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    const method = pendingDelete;
    startTransition(async () => {
      const result = await deletePaymentMethod(method.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Forma excluída");
      setPendingDelete(null);
      router.refresh();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <div className="shrink-0 space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Formas de pagamento
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Cadastre e personalize PIX, débito, crédito e outras formas.
            </p>
          </div>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Nova forma
          </Button>
        </div>

        <div className="flex justify-end">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar forma"
              className="pl-9"
            />
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Nenhuma forma de pagamento"
          description="Crie formas para classificar como você paga."
          actionLabel="Criar forma"
          onAction={openCreate}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-soft">
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[40%]" />
                <col className="w-[16%]" />
                <col className="w-[20%]" />
                <col className="w-[16%]" />
                <col className="w-[8%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 border-b border-border/70 bg-secondary/95 text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr>
                  <th className="px-4 py-3 font-medium">Nome</th>
                  <th className="px-4 py-3 font-medium">Cor</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 font-medium">Transações</th>
                  <th className="px-4 py-3 text-right font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((method) => (
                  <tr
                    key={method.id}
                    className="border-b border-border/50 hover:bg-secondary/30"
                  >
                    <td className="px-4 py-3 font-medium">{method.name}</td>
                    <td className="px-4 py-3">
                      <span
                        className="inline-block h-3.5 w-3.5 rounded-full ring-2 ring-border/60"
                        style={{ backgroundColor: method.color }}
                        title={method.color}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-xs font-medium",
                          method.is_system
                            ? "bg-secondary text-muted-foreground"
                            : "bg-primary/10 text-primary"
                        )}
                      >
                        {method.is_system ? "Padrão" : "Personalizada"}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {method.transaction_count}
                    </td>
                    <td className="px-4 py-3 text-right">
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
                          <DropdownMenuItem onSelect={() => openEdit(method)}>
                            <Pencil className="h-4 w-4" />
                            Editar
                          </DropdownMenuItem>
                          {!method.is_system ? (
                            <DropdownMenuItem
                              onSelect={() => setPendingDelete(method)}
                              className="text-destructive focus:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                              Excluir
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Editar forma" : "Nova forma de pagamento"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="payment-method-name">Nome</Label>
              <Input
                id="payment-method-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Vale-alimentação"
                required
              />
            </div>

            <div className="space-y-2">
              <Label>Cor</Label>
              <div className="flex flex-wrap gap-2">
                {ACCOUNT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={cn(
                      "h-8 w-8 rounded-full ring-offset-2 ring-offset-background",
                      form.color === color ? "ring-2 ring-primary" : ""
                    )}
                    style={{ backgroundColor: color }}
                    onClick={() => setForm({ ...form, color })}
                  />
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Salvar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(openState) => {
          if (!openState) setPendingDelete(null);
        }}
        title="Excluir forma?"
        description={
          pendingDelete
            ? `Tem certeza que deseja excluir "${pendingDelete.name}"?`
            : ""
        }
        confirmLabel="Excluir forma"
        loading={pending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
