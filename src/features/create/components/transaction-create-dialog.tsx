"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Bookmark,
  Calculator,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Info,
  Landmark,
  Loader2,
  Paperclip,
  Plus,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, Textarea } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BankIcon } from "@/components/shared/bank-icon";
import {
  getDefaultPaymentMethod,
  getPaymentMethodsForAccountType,
} from "@/lib/constants";
import { parseCurrencyDigits } from "@/components/ui/currency-input";
import {
  ACCOUNT_COLORS,
  getUnusedColor,
  transactionRecurrenceLabels,
} from "@/lib/labels";
import { dateAtDay, toISODate } from "@/lib/credit-invoice";
import {
  getPaymentMethodColor,
  getPaymentMethodLabel,
} from "@/lib/payment-methods";
import { formatCurrency, formatDate } from "@/utils/format";
import {
  composeDescriptionWithBank,
  transactionCounterpartyBank,
  transactionDisplayTitle,
} from "@/lib/transaction-description";
import {
  convertTransactionToInstallments,
  countRelatedTransactions,
  createTransaction,
  updateTransactionWithScope,
  type TransactionEditScope,
} from "@/features/transactions/actions";
import { listAccounts } from "@/features/accounts/actions";
import {
  createCategory,
  listCategories,
} from "@/features/categories/actions";
import {
  listPaymentMethods,
  type PaymentMethodListItem,
} from "@/features/payment-methods/actions";
import { MiniMonthCalendar } from "@/features/create/components/mini-month-calendar";
import { CategoryIcon } from "@/lib/category-icons";
import { cn } from "@/lib/utils";
import type { Account, Category, PaymentMethod, Transaction } from "@/types";
import type { TransactionInput } from "@/lib/validations/finance";

export type EditableTransaction = Pick<
  Transaction,
  | "id"
  | "type"
  | "amount"
  | "account_id"
  | "category_id"
  | "date"
  | "payment_date"
  | "description"
  | "notes"
  | "payment_method"
  | "is_paid"
  | "is_recurring"
  | "installment_count"
  | "installment_current"
>;

function todayISO() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function shiftISO(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formFromTransaction(tx: EditableTransaction): TransactionInput {
  const due = tx.date.slice(0, 10);
  return {
    type: tx.type as "income" | "expense",
    amount: Number(tx.amount),
    account_id: tx.account_id,
    category_id: tx.category_id,
    date: due,
    payment_date: tx.is_paid
      ? (tx.payment_date ?? due).slice(0, 10)
      : null,
    description: tx.description ?? "",
    notes: tx.notes ?? "",
    payment_method: tx.payment_method,
    is_paid: tx.is_paid,
    recurrence:
      Number(tx.installment_count) >= 2
        ? "installment"
        : tx.is_recurring
          ? "fixed"
          : "once",
    installment_count: tx.installment_count ?? 1,
    installment_current: tx.installment_current ?? 1,
  };
}

function dueDateFromAccountDefault(account: Account | undefined) {
  const day = account?.default_due_day;
  if (!day) return todayISO();
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  const candidate = toISODate(dateAtDay(year, month, day));
  // Se o dia padrão deste mês já passou, usa o próximo mês.
  if (candidate < todayISO()) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    return toISODate(dateAtDay(year, month, day));
  }
  return candidate;
}

function defaultForm(
  type: "income" | "expense",
  account: Account | undefined
): TransactionInput {
  const isCreditAccount = account?.type === "credit";
  const isPaid = !(isCreditAccount && type === "expense");
  const due = dueDateFromAccountDefault(account);
  const today = todayISO();
  return {
    type,
    amount: 0,
    account_id: account?.id ?? "",
    category_id: null,
    date: due,
    payment_date: isPaid ? today : null,
    description: "",
    notes: "",
    payment_method: getDefaultPaymentMethod(
      account?.type,
      isCreditAccount ? "credit" : type === "expense" ? "pix" : null
    ),
    is_paid: isPaid,
    recurrence: "once",
    installment_count: isCreditAccount ? 1 : 2,
    installment_current: 1,
  };
}

type DatePreset = "today" | "yesterday" | "dayBefore" | "other";

function resolveDatePreset(iso: string): DatePreset {
  if (iso === todayISO()) return "today";
  if (iso === shiftISO(-1)) return "yesterday";
  if (iso === shiftISO(-2)) return "dayBefore";
  return "other";
}

function firstFreeCategoryColor(existing: Category[]) {
  return getUnusedColor(existing.map((category) => category.color));
}

export function TransactionCreateDialog({
  open,
  type,
  onOpenChange,
  transaction = null,
  duplicateFrom = null,
  preferredAccountId = null,
}: {
  open: boolean;
  type: "income" | "expense";
  onOpenChange: (open: boolean) => void;
  /** Quando informado, o modal entra em modo edição. */
  transaction?: EditableTransaction | null;
  /** Prefill para criar uma cópia (modo criação). */
  duplicateFrom?: EditableTransaction | null;
  /** Conta pré-selecionada (ex.: atalho no card da conta). */
  preferredAccountId?: string | null;
}) {
  const router = useRouter();
  const amountRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [loading, setLoading] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<
    PaymentMethodListItem[]
  >([]);
  const [form, setForm] = useState<TransactionInput>(() =>
    defaultForm(type, undefined)
  );
  const [amountDigits, setAmountDigits] = useState("");
  const [datePreset, setDatePreset] = useState<DatePreset>("today");
  const [showCalendar, setShowCalendar] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  /** Parcelado: o valor digitado é o total da compra ou o valor de cada parcela. */
  const [installmentValueMode, setInstallmentValueMode] = useState<
    "total" | "parcel"
  >("parcel");
  const [showAmountError, setShowAmountError] = useState(false);
  const [keepOpenAfterSave, setKeepOpenAfterSave] = useState(false);
  const [quickCategoryOpen, setQuickCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryColor, setNewCategoryColor] = useState<string>(
    ACCOUNT_COLORS[4]
  );
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [editScope, setEditScope] =
    useState<TransactionEditScope>("current");
  const [pendingCreateAnother, setPendingCreateAnother] = useState(false);
  const [descriptionLabel, setDescriptionLabel] = useState("");
  const [counterpartyBank, setCounterpartyBank] = useState<string | null>(null);

  const isEditing = Boolean(transaction);
  const isDuplicating = Boolean(duplicateFrom) && !isEditing;
  const accent =
    type === "expense"
      ? {
          text: "text-destructive",
          bg: "bg-destructive",
          soft: "bg-destructive/10",
          border: "border-destructive",
          ring: "ring-destructive",
          switch:
            "data-[state=checked]:bg-destructive data-[state=unchecked]:bg-input",
        }
      : {
          text: "text-success",
          bg: "bg-success",
          soft: "bg-success/10",
          border: "border-success",
          ring: "ring-success",
          switch:
            "data-[state=checked]:bg-success data-[state=unchecked]:bg-input",
        };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setInstallmentValueMode("parcel");
    setShowDetails(false);
    setShowCalendar(false);
    setShowAmountError(false);
    setAmountDigits("");
    setKeepOpenAfterSave(false);
    setQuickCategoryOpen(false);
    setNewCategoryName("");
    setScopeOpen(false);

    void Promise.all([
      listAccounts(),
      listCategories(),
      listPaymentMethods(),
    ]).then(([nextAccounts, nextCategories, nextPaymentMethods]) => {
        if (cancelled) return;
        setAccounts(nextAccounts);
        setCategories(nextCategories);
        setPaymentMethods(nextPaymentMethods);
        const source = transaction ?? duplicateFrom;
        if (source) {
          const nextForm = formFromTransaction(source);
          const title =
            transactionDisplayTitle(nextForm.description) ||
            nextForm.description ||
            "";
          const bank = transactionCounterpartyBank(nextForm.description);
          setDescriptionLabel(title);
          setCounterpartyBank(bank);
          setForm({
            ...nextForm,
            description: composeDescriptionWithBank(title, bank),
          });
          setDatePreset(resolveDatePreset(nextForm.date));
        } else {
          setDescriptionLabel("");
          setCounterpartyBank(null);
          const preferred =
            (preferredAccountId
              ? nextAccounts.find((account) => account.id === preferredAccountId)
              : null) ?? nextAccounts[0];
          const nextForm = defaultForm(type, preferred);
          setForm(nextForm);
          setDatePreset(resolveDatePreset(nextForm.date));
        }
        setNewCategoryColor(firstFreeCategoryColor(nextCategories));
        setLoading(false);
        requestAnimationFrame(() => amountRef.current?.focus());
      }
    );

    return () => {
      cancelled = true;
    };
  }, [open, type, transaction?.id, duplicateFrom?.id, isEditing, preferredAccountId]);

  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === form.account_id),
    [accounts, form.account_id]
  );
  const selectedCategory = useMemo(
    () => categories.find((category) => category.id === form.category_id),
    [categories, form.category_id]
  );
  const isCreditFlow = selectedAccount?.type === "credit";
  const availablePaymentMethods = useMemo(() => {
    const allowed = new Set<string>(
      getPaymentMethodsForAccountType(selectedAccount?.type)
    );
    return paymentMethods.filter(
      (method) => allowed.has(method.slug) || !method.is_system
    );
  }, [selectedAccount?.type, paymentMethods]);
  const creditInstallmentCount = Number(form.installment_count) || 1;
  const willSplitInstallments =
    !isEditing &&
    ((isCreditFlow && creditInstallmentCount >= 2) ||
      form.recurrence === "installment");

  const filteredCategories = useMemo(() => {
    const ofType = categories.filter((category) => category.type === form.type);
    const byParent = new Map<string | null, Category[]>();
    for (const category of ofType) {
      const key = category.parent_id;
      const list = byParent.get(key) ?? [];
      list.push(category);
      byParent.set(key, list);
    }
    for (const list of byParent.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    }

    const ordered: Array<Category & { depth: number }> = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const child of byParent.get(parentId) ?? []) {
        ordered.push({ ...child, depth });
        walk(child.id, depth + 1);
      }
    };
    walk(null, 0);

    const seen = new Set(ordered.map((item) => item.id));
    for (const category of ofType) {
      if (!seen.has(category.id)) {
        ordered.push({ ...category, depth: category.parent_id ? 1 : 0 });
      }
    }
    return ordered;
  }, [categories, form.type]);

  const usedCategoryColors = useMemo(() => {
    const used = new Set(
      categories.map((category) => category.color.toLowerCase())
    );
    return used;
  }, [categories]);

  const availableCategoryColors = useMemo(() => {
    const freeFromPalette = ACCOUNT_COLORS.filter(
      (color) => !usedCategoryColors.has(color.toLowerCase())
    );
    // Se a cor atual foi gerada fora da paleta e ainda está livre, inclui
    if (
      newCategoryColor &&
      !usedCategoryColors.has(newCategoryColor.toLowerCase()) &&
      !freeFromPalette.some(
        (color) => color.toLowerCase() === newCategoryColor.toLowerCase()
      )
    ) {
      return [newCategoryColor, ...freeFromPalette];
    }
    return [...freeFromPalette];
  }, [usedCategoryColors, newCategoryColor]);

  const activeInstallmentCount =
    form.recurrence === "installment"
      ? Math.max(2, Number(form.installment_count) || 2)
      : creditInstallmentCount;
  const currentInstallment = Math.min(
    Math.max(1, Number(form.installment_current) || 1),
    Math.max(1, activeInstallmentCount)
  );

  /** Total que o servidor divide pelas parcelas (valor digitado × N se for por parcela). */
  const installmentTotalAmount =
    installmentValueMode === "parcel"
      ? Math.round(form.amount * activeInstallmentCount * 100) / 100
      : form.amount;

  const installmentPreview = useMemo(() => {
    if (!willSplitInstallments) return null;
    const count =
      form.recurrence === "installment"
        ? Number(form.installment_count) || 0
        : creditInstallmentCount;
    if (count < 2 || !form.amount) return null;
    const total =
      installmentValueMode === "parcel"
        ? Math.round(form.amount * count * 100) / 100
        : form.amount;
    return {
      count,
      parcel: total / count,
      total,
    };
  }, [
    willSplitInstallments,
    form.recurrence,
    form.installment_count,
    form.amount,
    creditInstallmentCount,
    installmentValueMode,
  ]);

  const installmentCurrentField =
    activeInstallmentCount >= 2 ? (
      <div className="space-y-2">
        <Label>O valor informado é</Label>
        <Select
          value={installmentValueMode}
          onChange={(e) =>
            setInstallmentValueMode(e.target.value as "total" | "parcel")
          }
        >
          <option value="parcel">Valor de cada parcela</option>
          <option value="total">Total da compra</option>
        </Select>
        <Label>Parcela atual</Label>
        <Select
          value={String(currentInstallment)}
          onChange={(e) =>
            setForm((current) => ({
              ...current,
              installment_current: Number(e.target.value),
            }))
          }
        >
          {Array.from({ length: activeInstallmentCount }, (_, i) => i + 1).map(
            (n) => (
              <option key={n} value={n}>
                {n}/{activeInstallmentCount}
              </option>
            )
          )}
        </Select>
        {currentInstallment > 1 ? (
          <p className="text-xs text-muted-foreground">
            A data informada é a da parcela {currentInstallment}. Serão criadas
            as parcelas {currentInstallment} a {activeInstallmentCount} (
            {activeInstallmentCount - currentInstallment + 1} lançamentos).
          </p>
        ) : null}
      </div>
    ) : null;

  const canSave = form.amount > 0 && Boolean(form.account_id) && !pending;

  function setDateFromPreset(preset: Exclude<DatePreset, "other">) {
    setDatePreset(preset);
    setShowCalendar(false);
    const nextDate =
      preset === "today"
        ? todayISO()
        : preset === "yesterday"
          ? shiftISO(-1)
          : shiftISO(-2);
    setForm((current) => ({
      ...current,
      date: nextDate,
      payment_date:
        current.is_paid &&
        (!current.payment_date || current.payment_date === current.date)
          ? nextDate
          : current.payment_date,
    }));
  }

  function pickFreeCategoryColor() {
    return firstFreeCategoryColor(categories);
  }

  function resetForNew() {
    setForm(defaultForm(type, accounts[0]));
    setDescriptionLabel("");
    setCounterpartyBank(null);
    setAmountDigits("");
    setDatePreset("today");
    setInstallmentValueMode("parcel");
    setShowDetails(false);
    setShowCalendar(false);
    setShowAmountError(false);
    setQuickCategoryOpen(false);
    setNewCategoryName("");
    setNewCategoryColor(pickFreeCategoryColor());
    requestAnimationFrame(() => amountRef.current?.focus());
  }

  async function saveQuickCategory() {
    const name = newCategoryName.trim();
    if (name.length < 2) {
      toast.error("Informe o nome da categoria");
      return;
    }

    if (usedCategoryColors.has(newCategoryColor.toLowerCase())) {
      toast.error("Escolha uma cor que ainda não esteja em uso");
      return;
    }

    setCreatingCategory(true);
    try {
      const result = await createCategory({
        name,
        type: form.type,
        color: newCategoryColor,
        monthly_limit: null,
        icon: "receipt",
        parent_id: null,
      });

      if (result.error || !result.data) {
        toast.error(result.error ?? "Erro ao criar categoria");
        return;
      }

      setCategories((current) =>
        [...current, result.data!].sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR")
        )
      );
      setForm((current) => ({
        ...current,
        category_id: result.data!.id,
      }));
      setQuickCategoryOpen(false);
      setNewCategoryName("");
      setNewCategoryColor(pickFreeCategoryColor());
      toast.success("Categoria criada");
      router.refresh();
    } finally {
      setCreatingCategory(false);
    }
  }

  function submit(createAnother: boolean) {
    if (!accounts.length) {
      toast.error("Cadastre uma conta antes de lançar transações.");
      return;
    }
    if (form.amount <= 0) {
      setShowAmountError(true);
      amountRef.current?.focus();
      return;
    }

    if (!transaction) {
      runSave(createAnother, "current");
      return;
    }

    // Avulsa/fixa → parcelada: converte só este lançamento (sem escopo de série).
    if (
      form.recurrence === "installment" &&
      Number(transaction.installment_count) < 2
    ) {
      runSave(createAnother, "current");
      return;
    }

    setPendingCreateAnother(createAnother);
    startTransition(async () => {
      const related = await countRelatedTransactions(transaction.id);
      if (related.error) {
        toast.error(related.error);
        return;
      }
      if ((related.data?.count ?? 1) > 1) {
        setEditScope(
          Number(transaction.installment_count) >= 2 ? "future" : "current"
        );
        setScopeOpen(true);
        return;
      }
      runSave(createAnother, "current");
    });
  }

  function confirmSeriesEdit() {
    setScopeOpen(false);
    runSave(pendingCreateAnother, editScope);
  }

  function runSave(createAnother: boolean, scope: TransactionEditScope) {
    setKeepOpenAfterSave(createAnother);
    startTransition(async () => {
      if (transaction) {
        const description =
          composeDescriptionWithBank(descriptionLabel, counterpartyBank) ||
          null;
        const alreadyInstallment = Number(transaction.installment_count) >= 2;
        const wantInstallment = form.recurrence === "installment";

        if (wantInstallment && !alreadyInstallment) {
          const result = await convertTransactionToInstallments(
            transaction.id,
            {
              ...form,
              amount: installmentTotalAmount,
              type,
              description,
              category_id: form.category_id || null,
              payment_method: form.payment_method || null,
              recurrence: "installment",
              installment_count: Math.max(
                2,
                Number(form.installment_count) || 2
              ),
              installment_current: currentInstallment,
            }
          );

          if (result.error) {
            toast.error(result.error);
            return;
          }

          toast.success(
            `${result.data?.count ?? form.installment_count} parcelas criadas`
          );
          router.refresh();
          onOpenChange(false);
          return;
        }

        const payload: TransactionInput = {
          ...form,
          type,
          description,
          category_id: form.category_id || null,
          payment_method: form.payment_method || null,
          recurrence: wantInstallment
            ? "once"
            : form.recurrence === "fixed"
              ? "fixed"
              : "once",
          installment_count: alreadyInstallment
            ? transaction.installment_count
            : null,
          installment_current: alreadyInstallment
            ? transaction.installment_current
            : null,
        };

        // Sempre via WithScope: cobre série fixa/parcelada e lançamentos iguais.
        const result = await updateTransactionWithScope(
          transaction.id,
          payload,
          scope
        );

        if (result.error) {
          toast.error(result.error);
          return;
        }

        const count =
          result.data &&
          typeof result.data === "object" &&
          "count" in result.data
            ? Number(result.data.count)
            : 1;

        toast.success(
          count > 1
            ? `${count} lançamentos atualizados`
            : type === "income"
              ? "Receita atualizada"
              : "Despesa atualizada"
        );
        router.refresh();
        onOpenChange(false);
        return;
      }

      const splitByCredit = isCreditFlow && creditInstallmentCount >= 2;
      const splitByNature = form.recurrence === "installment";
      const shouldSplit = splitByCredit || splitByNature;
      const installmentCount = shouldSplit
        ? splitByCredit
          ? creditInstallmentCount
          : Number(form.installment_count)
        : null;

      const result = await createTransaction({
        ...form,
        amount: shouldSplit ? installmentTotalAmount : form.amount,
        type,
        description:
          composeDescriptionWithBank(descriptionLabel, counterpartyBank) ||
          null,
        category_id: form.category_id || null,
        payment_method: form.payment_method || null,
        recurrence: shouldSplit ? "installment" : form.recurrence,
        installment_count: installmentCount,
        installment_current: shouldSplit ? currentInstallment : null,
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      if (shouldSplit && installmentCount) {
        const created = installmentCount - currentInstallment + 1;
        toast.success(
          created === 1 ? "1 parcela criada" : `${created} parcelas criadas`
        );
      } else {
        toast.success(
          type === "income" ? "Receita registrada" : "Despesa registrada"
        );
      }

      router.refresh();

      if (createAnother) {
        resetForNew();
      } else {
        onOpenChange(false);
      }
    });
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(72vh,720px)] w-[min(920px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="shrink-0 border-b border-border/70 px-5 py-4">
          <DialogTitle className="text-xl font-bold">
            {isEditing
              ? type === "income"
                ? "Editar Receita"
                : "Editar Despesa"
              : isDuplicating
                ? type === "income"
                  ? "Duplicar Receita"
                  : "Duplicar Despesa"
                : type === "income"
                  ? "Nova Receita"
                  : "Nova Despesa"}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex flex-1 items-center justify-center py-16 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
          <div className="scrollbar-subtle min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-2">
            {/* Valor */}
            <div
              className={cn(
                "border-b pb-3",
                showAmountError ? accent.border : "border-border/70"
              )}
            >
              <div className="flex items-center gap-3">
                <Calculator className="h-5 w-5 shrink-0 text-muted-foreground" />
                <input
                  ref={amountRef}
                  inputMode="numeric"
                  className={cn(
                    "min-w-0 flex-1 bg-transparent text-2xl font-semibold tabular-nums outline-none placeholder:text-muted-foreground/50",
                    accent.text
                  )}
                  placeholder="R$ 0,00"
                  value={
                    amountDigits
                      ? formatCurrency(parseCurrencyDigits(amountDigits))
                      : form.amount
                        ? formatCurrency(form.amount)
                        : ""
                  }
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 15);
                    setAmountDigits(digits);
                    const amount = parseCurrencyDigits(digits);
                    setForm((current) => ({ ...current, amount }));
                    if (amount > 0) setShowAmountError(false);
                  }}
                  onBlur={() => {
                    if (form.amount <= 0) setShowAmountError(true);
                  }}
                />
                <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                  BRL
                  <ChevronDown className="h-3.5 w-3.5" />
                </span>
              </div>
              {showAmountError ? (
                <p className={cn("mt-1.5 pl-8 text-xs", accent.text)}>
                  Deve ter um valor diferente de 0
                </p>
              ) : null}
            </div>

            {/* Foi paga */}
            <div className="flex items-center justify-between border-b border-border/70 py-3.5">
              <div className="flex items-center gap-3">
                <Check className="h-5 w-5 text-muted-foreground" />
                <span className="text-sm font-medium">
                  {type === "income"
                    ? form.is_paid
                      ? "Foi recebida"
                      : "A receber"
                    : isCreditFlow
                      ? form.is_paid
                        ? "Quitada na fatura"
                        : "Na fatura (a pagar)"
                      : form.is_paid
                        ? "Foi paga"
                        : "A pagar"}
                </span>
              </div>
              <Switch
                checked={form.is_paid}
                onCheckedChange={(is_paid) =>
                  setForm((current) => ({
                    ...current,
                    is_paid,
                    payment_date: is_paid
                      ? current.payment_date || current.date || todayISO()
                      : null,
                  }))
                }
                className={accent.switch}
              />
            </div>

            {/* Vencimento */}
            <div className="border-b border-border/70">
              <div className="flex items-center gap-3 py-3.5">
                <CalendarDays className="h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    Vencimento
                  </p>
                  <div className="flex flex-1 flex-wrap gap-2">
                    {(
                      [
                        ["today", "Hoje"],
                        ["yesterday", "Ontem"],
                        ["dayBefore", "Anteontem"],
                        ["other", "Outros"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => {
                          if (value === "other") {
                            setDatePreset("other");
                            setShowCalendar(true);
                            return;
                          }
                          setDateFromPreset(value);
                        }}
                        className={cn(
                          "rounded-full px-3 py-1 text-sm font-medium transition",
                          datePreset === value
                            ? cn(accent.bg, "text-white")
                            : "bg-secondary text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {datePreset === "other" ? (
                <div className="space-y-3 pb-4 pl-8 pr-1">
                  <p className="text-sm font-medium capitalize text-foreground">
                    {formatDate(form.date, {
                      weekday: "long",
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                    })}
                  </p>
                  {showCalendar ? (
                    <MiniMonthCalendar
                      value={form.date}
                      accentClassName={cn(accent.bg, "text-white")}
                      onChange={(iso) => {
                        setForm((current) => ({
                          ...current,
                          date: iso,
                          payment_date:
                            current.is_paid &&
                            (!current.payment_date ||
                              current.payment_date === current.date)
                              ? iso
                              : current.payment_date,
                        }));
                        setDatePreset(resolveDatePreset(iso));
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Pagamento */}
            {form.is_paid ? (
              <div className="border-b border-border/70 py-3.5">
                <div className="flex items-center gap-3">
                  <CalendarDays className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label className="text-xs text-muted-foreground">
                      Pagamento
                    </Label>
                    <Input
                      type="date"
                      value={(form.payment_date || form.date).slice(0, 10)}
                      onChange={(e) =>
                        setForm((current) => ({
                          ...current,
                          payment_date: e.target.value,
                        }))
                      }
                      className="h-10"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Descrição */}
            <div className="flex items-center gap-3 border-b border-border/70 py-3.5">
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
              <input
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                placeholder="Descrição"
                value={descriptionLabel}
                onChange={(e) => {
                  const label = e.target.value;
                  setDescriptionLabel(label);
                  setForm((current) => ({
                    ...current,
                    description: composeDescriptionWithBank(
                      label,
                      counterpartyBank
                    ),
                  }));
                }}
              />
            </div>

            {/* Forma */}
            <div className="flex items-center gap-3 border-b border-border/70 py-3.5">
              <Wallet className="h-5 w-5 shrink-0 text-muted-foreground" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left outline-none"
                  >
                    {form.payment_method &&
                    availablePaymentMethods.some(
                      (method) => method.slug === form.payment_method
                    ) ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-sm font-medium">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{
                            backgroundColor: getPaymentMethodColor(
                              form.payment_method,
                              paymentMethods
                            ),
                          }}
                        />
                        {getPaymentMethodLabel(
                          form.payment_method,
                          paymentMethods
                        )}
                      </span>
                    ) : (
                      <span className="text-sm text-muted-foreground">Forma</span>
                    )}
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-64 w-[var(--radix-dropdown-menu-trigger-width)] min-w-[240px] overflow-y-auto"
                >
                  {availablePaymentMethods.map((method) => (
                    <DropdownMenuItem
                      key={method.id}
                      onSelect={() =>
                        setForm((current) => ({
                          ...current,
                          payment_method: method.slug as PaymentMethod,
                        }))
                      }
                      className={cn(
                        form.payment_method === method.slug && "bg-accent"
                      )}
                    >
                      <span
                        className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: method.color }}
                      />
                      <span className="truncate">{method.name}</span>
                      {form.payment_method === method.slug ? (
                        <Check className="ml-auto h-4 w-4 text-primary" />
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Categoria */}
            <div className="border-b border-border/70">
              <div className="flex items-center gap-3 py-3.5">
                <Bookmark className="h-5 w-5 shrink-0 text-muted-foreground" />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left outline-none"
                    >
                      {selectedCategory ? (
                        <span className="inline-flex max-w-[85%] items-center gap-2 rounded-full border border-primary/30 bg-primary/5 px-3 py-1 text-sm font-medium text-foreground">
                          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-secondary/80">
                            <CategoryIcon
                              icon={selectedCategory.icon}
                              color={selectedCategory.color}
                              size={14}
                            />
                          </span>
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: selectedCategory.color }}
                          />
                          <span className="truncate">
                            {selectedCategory.name}
                          </span>
                        </span>
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          Categoria
                        </span>
                      )}
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="max-h-64 w-[var(--radix-dropdown-menu-trigger-width)] min-w-[240px] overflow-y-auto"
                  >
                    <DropdownMenuItem
                      onSelect={() =>
                        setForm((current) => ({
                          ...current,
                          category_id: null,
                        }))
                      }
                      className={cn(!form.category_id && "bg-accent")}
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/40" />
                      Sem categoria
                      {!form.category_id ? (
                        <Check className="ml-auto h-4 w-4 text-primary" />
                      ) : null}
                    </DropdownMenuItem>
                    {filteredCategories.map((category) => (
                      <DropdownMenuItem
                        key={category.id}
                        onSelect={() =>
                          setForm((current) => ({
                            ...current,
                            category_id: category.id,
                          }))
                        }
                        className={cn(
                          form.category_id === category.id && "bg-accent"
                        )}
                      >
                        <span
                          className="inline-flex shrink-0 items-center gap-2"
                          style={{ paddingLeft: category.depth * 12 }}
                        >
                          {category.depth > 0 ? (
                            <span className="text-muted-foreground">↳</span>
                          ) : null}
                          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-secondary/70">
                            <CategoryIcon
                              icon={category.icon}
                              color={category.color}
                              size={14}
                            />
                          </span>
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-border/60"
                            style={{ backgroundColor: category.color }}
                          />
                        </span>
                        <span className="truncate">{category.name}</span>
                        {form.category_id === category.id ? (
                          <Check className="ml-auto h-4 w-4 text-primary" />
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        setQuickCategoryOpen(true);
                        setNewCategoryName("");
                        setNewCategoryColor(pickFreeCategoryColor());
                      }}
                      className="text-primary focus:text-primary"
                    >
                      <Plus className="h-4 w-4" />
                      Nova categoria
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {quickCategoryOpen ? (
                <div className="mb-3 space-y-3 rounded-xl border border-border bg-secondary/40 p-3 pl-8">
                  <div className="space-y-1.5">
                    <Label htmlFor="quick-category-name" className="text-xs">
                      Nome da categoria
                    </Label>
                    <Input
                      id="quick-category-name"
                      autoFocus
                      placeholder={
                        form.type === "income"
                          ? "Ex.: Freelance"
                          : "Ex.: Delivery"
                      }
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveQuickCategory();
                        }
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Cor</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      {availableCategoryColors.slice(0, 24).map((color) => (
                        <button
                          key={color}
                          type="button"
                          className={cn(
                            "h-7 w-7 rounded-full ring-offset-2 ring-offset-background",
                            newCategoryColor.toLowerCase() ===
                              color.toLowerCase() && "ring-2 ring-primary"
                          )}
                          style={{ backgroundColor: color }}
                          onClick={() => setNewCategoryColor(color)}
                          aria-label={`Cor ${color}`}
                        />
                      ))}
                      <label
                        className="relative flex h-7 w-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-border bg-card"
                        title="Cor personalizada"
                      >
                        <span className="text-[10px] font-medium text-muted-foreground">
                          +
                        </span>
                        <input
                          type="color"
                          className="absolute inset-0 cursor-pointer opacity-0"
                          value={
                            /^#[0-9A-Fa-f]{6}$/.test(newCategoryColor)
                              ? newCategoryColor
                              : "#7C3AED"
                          }
                          onChange={(e) => {
                            const color = e.target.value.toUpperCase();
                            if (usedCategoryColors.has(color.toLowerCase())) {
                              toast.error("Essa cor já está em uso");
                              return;
                            }
                            setNewCategoryColor(color);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setQuickCategoryOpen(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={creatingCategory}
                      onClick={() => void saveQuickCategory()}
                    >
                      {creatingCategory ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : null}
                      Criar
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Conta */}
            <div className="flex items-center gap-3 border-b border-border/70 py-3.5">
              <Landmark className="h-5 w-5 shrink-0 text-muted-foreground" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left outline-none"
                  >
                    {selectedAccount ? (
                      <span className="inline-flex max-w-[85%] items-center gap-2 rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-sm font-medium">
                        <BankIcon
                          bank={selectedAccount.icon}
                          bankName={selectedAccount.bank_name}
                          size={20}
                          rounded="full"
                        />
                        <span className="truncate">{selectedAccount.name}</span>
                      </span>
                    ) : (
                      <span className="text-sm text-muted-foreground">Conta</span>
                    )}
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-64 w-[var(--radix-dropdown-menu-trigger-width)] min-w-[240px] overflow-y-auto"
                >
                  {accounts.length === 0 ? (
                    <DropdownMenuItem disabled>
                      Nenhuma conta cadastrada
                    </DropdownMenuItem>
                  ) : (
                    accounts.map((account) => (
                      <DropdownMenuItem
                        key={account.id}
                        onSelect={() => {
                          const isCredit = account.type === "credit";
                          const nextDue = isEditing
                            ? null
                            : dueDateFromAccountDefault(account);
                          setForm((current) => {
                            const nextPaid = isCredit ? false : current.is_paid;
                            return {
                              ...current,
                              account_id: account.id,
                              // No crédito, "a pagar" = na fatura; "paga" = quitada.
                              is_paid: nextPaid,
                              date: nextDue ?? current.date,
                              payment_date: nextPaid
                                ? current.payment_date || todayISO()
                                : null,
                              payment_method: getDefaultPaymentMethod(
                                account.type,
                                current.payment_method
                              ),
                              installment_count:
                                current.recurrence === "installment"
                                  ? Math.max(
                                      2,
                                      Number(current.installment_count) || 2
                                    )
                                  : isCredit
                                    ? current.installment_count || 1
                                    : current.installment_count,
                            };
                          });
                          if (nextDue) {
                            setDatePreset(resolveDatePreset(nextDue));
                          }
                        }}
                        className={cn(
                          form.account_id === account.id && "bg-accent"
                        )}
                      >
                        <BankIcon
                          bank={account.icon}
                          bankName={account.bank_name}
                          size={22}
                          rounded="full"
                        />
                        <span className="truncate">{account.name}</span>
                        {form.account_id === account.id ? (
                          <Check className="ml-auto h-4 w-4 text-primary" />
                        ) : null}
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Anexar (visual) */}
            <button
              type="button"
              className="flex w-full items-center gap-3 border-b border-border/70 py-3.5 text-left text-sm text-muted-foreground"
              onClick={() => toast.message("Anexos em breve")}
            >
              <Paperclip className="h-5 w-5" />
              Anexar Arquivo
            </button>

            {/* Ignorar (visual / notes hint) */}
            <div className="flex items-center justify-between border-b border-border/70 py-3.5">
              <div className="flex items-center gap-3">
                <Info className="h-5 w-5 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">
                  Ignorar transação
                </span>
              </div>
              <Switch
                checked={false}
                onCheckedChange={() =>
                  toast.message("Em breve: ignorar em relatórios")
                }
              />
            </div>

            {/* Mais detalhes */}
            <button
              type="button"
              onClick={() => setShowDetails((value) => !value)}
              className="mt-3 flex w-full items-center justify-end gap-1 text-sm font-medium text-primary"
            >
              Mais detalhes
              <ChevronRight
                className={cn(
                  "h-4 w-4 transition",
                  showDetails && "rotate-90"
                )}
              />
            </button>

            {showDetails ? (
              <div className="mt-3 space-y-4 rounded-xl border border-border bg-secondary/30 p-4">
                <div className="space-y-2">
                  <Label>Natureza</Label>
                  <Select
                    value={form.recurrence ?? "once"}
                    onChange={(e) => {
                      const next = e.target
                        .value as TransactionInput["recurrence"];
                      const alreadyInstallment =
                        Number(transaction?.installment_count) >= 2;
                      // Já parcelado: não troca a natureza por aqui (edita a série).
                      if (
                        isEditing &&
                        alreadyInstallment &&
                        next !== "installment"
                      ) {
                        toast.message(
                          "Para desfazer o parcelamento, exclua as parcelas futuras."
                        );
                        return;
                      }
                      setForm((current) => ({
                        ...current,
                        recurrence: next,
                        installment_count:
                          next === "installment"
                            ? Math.max(2, Number(current.installment_count) || 2)
                            : isCreditFlow
                              ? current.installment_count || 1
                              : null,
                      }));
                    }}
                  >
                    <option value="once">
                      {transactionRecurrenceLabels.once}
                    </option>
                    <option value="fixed">
                      {transactionRecurrenceLabels.fixed}
                    </option>
                    <option value="installment">
                      {transactionRecurrenceLabels.installment}
                    </option>
                  </Select>
                </div>

                {form.recurrence === "installment" &&
                !(isEditing && Number(transaction?.installment_count) >= 2) ? (
                  <div className="space-y-2">
                    <Label>Parcelas</Label>
                    <Select
                      value={String(
                        Math.max(2, Number(form.installment_count) || 2)
                      )}
                      onChange={(e) =>
                        setForm((current) => ({
                          ...current,
                          installment_count: Number(e.target.value),
                          ...(isCreditFlow
                            ? { payment_method: "credit" as const }
                            : {}),
                        }))
                      }
                    >
                      {Array.from({ length: 47 }, (_, i) => i + 2).map((n) => (
                        <option key={n} value={n}>
                          {n}x
                        </option>
                      ))}
                    </Select>
                    {installmentPreview ? (
                      <p className="text-xs text-muted-foreground">
                        {installmentPreview.count}x de{" "}
                        {formatCurrency(installmentPreview.parcel)} · total{" "}
                        {formatCurrency(installmentPreview.total)}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {form.recurrence === "installment" &&
                !(isEditing && Number(transaction?.installment_count) >= 2)
                  ? installmentCurrentField
                  : null}

                {!isEditing &&
                isCreditFlow &&
                form.recurrence !== "installment" ? (
                  <div className="space-y-2">
                    <Label>Parcelas no crédito</Label>
                    <Select
                      value={String(form.installment_count ?? 1)}
                      onChange={(e) =>
                        setForm((current) => ({
                          ...current,
                          installment_count: Number(e.target.value),
                          payment_method: "credit",
                        }))
                      }
                    >
                      {Array.from({ length: 48 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n === 1 ? "1x (à vista)" : `${n}x`}
                        </option>
                      ))}
                    </Select>
                    {installmentPreview ? (
                      <p className="text-xs text-muted-foreground">
                        {installmentPreview.count}x de{" "}
                        {formatCurrency(installmentPreview.parcel)} · total{" "}
                        {formatCurrency(installmentPreview.total)}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {!isEditing &&
                isCreditFlow &&
                form.recurrence !== "installment"
                  ? installmentCurrentField
                  : null}

                <div className="space-y-2">
                  <Label>Observação</Label>
                  <Textarea
                    value={form.notes ?? ""}
                    onChange={(e) =>
                      setForm((current) => ({
                        ...current,
                        notes: e.target.value,
                      }))
                    }
                    placeholder="Opcional"
                  />
                </div>
              </div>
            ) : null}

          </div>

          <div className="flex shrink-0 items-center justify-end gap-4 border-t border-border/70 px-5 py-4">
            {!isEditing ? (
              <button
                type="button"
                disabled={!canSave && !keepOpenAfterSave}
                onClick={() => submit(true)}
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground transition hover:text-foreground disabled:opacity-40"
              >
                Salvar e criar nova
              </button>
            ) : null}
            <Button
              type="button"
              disabled={!canSave}
              onClick={() => submit(false)}
              className={cn(
                "min-w-[110px] rounded-full uppercase tracking-wide",
                type === "expense"
                  ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  : "bg-success text-success-foreground hover:bg-success/90"
              )}
            >
              {pending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Salvar"
              )}
            </Button>
          </div>
          </>
        )}
      </DialogContent>
    </Dialog>

    <Dialog open={scopeOpen} onOpenChange={setScopeOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Aplicar alteração em quais lançamentos?</DialogTitle>
          <DialogDescription>
            Existem outros lançamentos iguais (mesma descrição e conta). Escolha
            o alcance da edição.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-1">
          {(
            [
              {
                value: "current" as const,
                title: "Somente esta",
                hint: "Altera só o lançamento atual",
              },
              {
                value: "future" as const,
                title: "Esta e as próximas",
                hint: "Inclui as ocorrências seguintes",
              },
              {
                value: "past" as const,
                title: "Esta e as anteriores",
                hint: "Inclui as ocorrências anteriores",
              },
              {
                value: "all" as const,
                title: "Todas as iguais",
                hint: "Anteriores, atual e próximas",
              },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setEditScope(option.value)}
              className={cn(
                "flex w-full items-start gap-3 rounded-xl border px-3 py-3 text-left transition",
                editScope === option.value
                  ? "border-primary bg-primary/5"
                  : "border-border/70 hover:bg-secondary/50"
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                  editScope === option.value
                    ? "border-primary"
                    : "border-muted-foreground/40"
                )}
              >
                {editScope === option.value ? (
                  <span className="h-2 w-2 rounded-full bg-primary" />
                ) : null}
              </span>
              <span>
                <span className="block text-sm font-medium">{option.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {option.hint}
                </span>
              </span>
            </button>
          ))}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setScopeOpen(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={confirmSeriesEdit}
            disabled={pending}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
