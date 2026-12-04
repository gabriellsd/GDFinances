"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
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
import { Select } from "@/components/ui/select";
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
  CATEGORY_ICON_OPTIONS,
  CategoryIcon,
} from "@/lib/category-icons";
import {
  createCategory,
  deleteCategory,
  updateCategory,
  type CategoryListItem,
} from "@/features/categories/actions";
import type { Category } from "@/types";
import type { CategoryInput } from "@/lib/validations/finance";
import { formatCurrency } from "@/utils/format";

const emptyForm: CategoryInput = {
  name: "",
  type: "expense",
  color: ACCOUNT_COLORS[4],
  monthly_limit: null,
  icon: "receipt",
  parent_id: null,
};

type CategoryRow = CategoryListItem & { depth: number };

const TABLE_ROW_HEIGHT = 65;
const TABLE_HEAD_HEIGHT = 41;

export function CategoriesManager({
  categories,
}: {
  categories: CategoryListItem[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [form, setForm] = useState<CategoryInput>(emptyForm);
  const [filter, setFilter] = useState<"all" | "expense" | "income">("all");
  const [search, setSearch] = useState("");
  const [pending, startTransition] = useTransition();
  const [pendingDelete, setPendingDelete] = useState<Category | null>(null);
  const [fillerCount, setFillerCount] = useState(0);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const expenseCount = useMemo(
    () => categories.filter((category) => category.type === "expense").length,
    [categories]
  );
  const incomeCount = useMemo(
    () => categories.filter((category) => category.type === "income").length,
    [categories]
  );

  const rows = useMemo(() => {
    const ofType =
      filter === "all"
        ? categories
        : categories.filter((category) => category.type === filter);
    const query = search.trim().toLowerCase();
    const matched = query
      ? ofType.filter((category) =>
          category.name.toLowerCase().includes(query)
        )
      : ofType;

    const byParent = new Map<string | null, CategoryListItem[]>();
    for (const category of matched) {
      const key = category.parent_id;
      const list = byParent.get(key) ?? [];
      list.push(category);
      byParent.set(key, list);
    }

    for (const list of byParent.values()) {
      list.sort((a, b) => {
        if (filter === "all" && a.type !== b.type) {
          return a.type === "expense" ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "pt-BR");
      });
    }

    const result: CategoryRow[] = [];
    const walk = (parentId: string | null, depth: number) => {
      const children = byParent.get(parentId) ?? [];
      for (const child of children) {
        result.push({ ...child, depth });
        walk(child.id, depth + 1);
      }
    };

    // Pais sem filtro de busca + órfãos cujo pai não está na lista filtrada
    const matchedIds = new Set(matched.map((item) => item.id));
    walk(null, 0);

    for (const category of matched) {
      if (
        category.parent_id &&
        !matchedIds.has(category.parent_id) &&
        !result.some((row) => row.id === category.id)
      ) {
        result.push({ ...category, depth: 1 });
      }
    }

    // Se a busca não pegou pais, ainda mostra os filhos encontrados
    if (query) {
      const seen = new Set(result.map((row) => row.id));
      for (const category of matched) {
        if (!seen.has(category.id)) {
          result.push({
            ...category,
            depth: category.parent_id ? 1 : 0,
          });
        }
      }
      result.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    }

    return result;
  }, [categories, filter, search]);

  useEffect(() => {
    const container = tableScrollRef.current;
    if (!container) return;

    const updateFiller = () => {
      const available =
        container.clientHeight - TABLE_HEAD_HEIGHT - rows.length * TABLE_ROW_HEIGHT;
      setFillerCount(Math.max(0, Math.ceil(available / TABLE_ROW_HEIGHT)));
    };

    updateFiller();
    const observer = new ResizeObserver(updateFiller);
    observer.observe(container);
    return () => observer.disconnect();
  }, [rows.length]);

  function openCreate() {
    setEditing(null);
    setForm({
      ...emptyForm,
      type: filter === "income" ? "income" : "expense",
      parent_id: null,
    });
    setOpen(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setForm({
      name: category.name,
      type: category.type,
      color: category.color,
      monthly_limit: category.monthly_limit,
      icon: category.icon,
      parent_id: null,
    });
    setOpen(true);
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const payload: CategoryInput = {
        ...form,
        monthly_limit:
          form.monthly_limit === null || form.monthly_limit === undefined
            ? null
            : Number(form.monthly_limit),
        parent_id: null,
      };
      const result = editing
        ? await updateCategory(editing.id, payload)
        : await createCategory(payload);

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(editing ? "Categoria atualizada" : "Categoria criada");
      setOpen(false);
      router.refresh();
    });
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    const category = pendingDelete;
    startTransition(async () => {
      const result = await deleteCategory(category.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Categoria excluída");
      setPendingDelete(null);
      router.refresh();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <div className="shrink-0 space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Categorias</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Organize receitas e despesas.
            </p>
          </div>
          <Button onClick={() => openCreate()}>
            <Plus className="h-4 w-4" />
            Nova categoria
          </Button>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-full border border-border/70 bg-card p-1 shadow-soft">
            {(
              [
                ["all", "Todas", categories.length],
                ["expense", "Despesas", expenseCount],
                ["income", "Receitas", incomeCount],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={cn(
                  "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
                  filter === value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
                <span
                  className={cn(
                    "ml-1.5 tabular-nums",
                    filter === value
                      ? "text-primary-foreground/80"
                      : "text-muted-foreground/80"
                  )}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar categoria"
              className="pl-9"
            />
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Nenhuma categoria"
          description="Crie categorias para classificar suas movimentações."
          actionLabel="Criar categoria"
          onAction={() => openCreate()}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-soft">
          <div
            ref={tableScrollRef}
            className="scrollbar-subtle min-h-0 flex-1 overflow-auto"
          >
            <table className="w-full table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[28%]" />
                <col className="w-[10%]" />
                <col className="w-[14%]" />
                <col className="w-[12%]" />
                <col className="w-[16%]" />
                <col className="w-[12%]" />
                <col className="w-[8%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 border-b border-border/70 bg-secondary/95 text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr>
                  <th className="px-4 py-3 font-medium">Nome</th>
                  <th className="px-4 py-3 font-medium">Ícone</th>
                  <th className="px-4 py-3 font-medium">Cor</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 font-medium">Limite</th>
                  <th className="px-4 py-3 font-medium">Transações</th>
                  <th className="px-4 py-3 text-right font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((category) => (
                  <tr
                    key={category.id}
                    className="border-b border-border/50 hover:bg-secondary/30"
                  >
                    <td className="px-4 py-3">
                      <div
                        className="flex items-center gap-2 font-medium"
                        style={{ paddingLeft: category.depth * 20 }}
                      >
                        {category.depth > 0 ? (
                          <span className="text-muted-foreground">↳</span>
                        ) : null}
                        {category.name}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-secondary/70">
                        <CategoryIcon
                          icon={category.icon}
                          color={category.color}
                          size={18}
                        />
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="inline-block h-3.5 w-3.5 rounded-full ring-2 ring-border/60"
                        style={{ backgroundColor: category.color }}
                        title={category.color}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-xs font-medium",
                          category.type === "income"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                        )}
                      >
                        {category.type === "income" ? "Receita" : "Despesa"}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {formatCurrency(category.monthly_limit ?? 0)}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {category.transaction_count}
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
                          <DropdownMenuItem
                            onSelect={() => openEdit(category)}
                          >
                            <Pencil className="h-4 w-4" />
                            Editar
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => setPendingDelete(category)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                            Excluir
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
                {Array.from({ length: fillerCount }, (_, index) => (
                  <tr
                    key={`filler-${index}`}
                    aria-hidden
                    className="pointer-events-none border-b border-border/50"
                  >
                    <td className="h-[65px] px-4 py-3" />
                    <td className="px-4 py-3" />
                    <td className="px-4 py-3" />
                    <td className="px-4 py-3" />
                    <td className="px-4 py-3" />
                    <td className="px-4 py-3" />
                    <td className="px-4 py-3" />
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
              {editing ? "Editar categoria" : "Nova categoria"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Nome</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Mercado"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="type">Tipo</Label>
              <Select
                id="type"
                value={form.type}
                onChange={(e) =>
                  setForm({
                    ...form,
                    type: e.target.value as CategoryInput["type"],
                    parent_id: null,
                  })
                }
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Ícone</Label>
              <div className="grid max-h-40 grid-cols-6 gap-2 overflow-y-auto rounded-xl border border-border/70 p-2">
                {CATEGORY_ICON_OPTIONS.map((option) => {
                  const selected = form.icon === option.slug;
                  return (
                    <button
                      key={option.slug}
                      type="button"
                      title={option.label}
                      onClick={() => setForm({ ...form, icon: option.slug })}
                      className={cn(
                        "flex h-10 items-center justify-center rounded-lg transition-colors",
                        selected
                          ? "bg-primary/15 ring-2 ring-primary"
                          : "hover:bg-secondary"
                      )}
                    >
                      <option.Icon
                        className="h-4 w-4"
                        style={{ color: form.color }}
                      />
                    </button>
                  );
                })}
              </div>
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

            <div className="space-y-2">
              <Label htmlFor="monthly_limit">Limite mensal (opcional)</Label>
              <Input
                id="monthly_limit"
                type="number"
                step="0.01"
                value={form.monthly_limit ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    monthly_limit:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                placeholder="Ex.: 800"
              />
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
        title="Excluir categoria?"
        description={
          pendingDelete
            ? `Tem certeza que deseja excluir "${pendingDelete.name}"? Esta ação não pode ser desfeita.`
            : ""
        }
        confirmLabel="Excluir categoria"
        loading={pending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
