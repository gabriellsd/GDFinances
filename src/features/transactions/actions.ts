"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  transactionSchema,
  type TransactionInput,
} from "@/lib/validations/finance";
import {
  notesForImportPlanItem,
  planBankStatementImport,
} from "@/lib/bank-statement-import";
import {
  expandRecurringForMonth,
  recurringSeriesKey,
  withProjectedRecurringForCycle,
  type RecurringExpandableTransaction,
} from "@/lib/recurring-transactions";
import { getDefaultPaymentMethod } from "@/lib/constants";
import {
  expandInvoiceInstallments,
  isCreditInvoicePaymentDescription,
  isPreviousImportedInstallment,
  PREVIOUS_INSTALLMENT_NOTE,
} from "@/lib/invoice-import";
import { planCreditInvoiceImport } from "@/lib/credit-invoice-import";
import {
  cycleForDueMonth,
  lastDayOfMonth,
  listInvoiceExpenses,
  toISODate,
} from "@/lib/credit-invoice";
import {
  asOfDateForFinanceMonth,
  computeCashBalanceAsOf,
} from "@/lib/cash-balance";
import {
  extractCounterpartyBankDetails,
  formatBankImportNotes,
  inferPaymentMethodFromDescription,
  shortenTransactionDescription,
  stripInstallmentSuffix,
} from "@/lib/transaction-description";
import {
  buildCategoryHistory,
  normalizeCategoryKey,
  resolveCategoryId,
  type CategoryRef,
} from "@/lib/auto-categorize";

type TxRow = {
  id: string;
  type: string;
  account_id: string;
  category_id: string | null;
  amount: number | string;
  description: string | null;
  date: string;
  is_recurring: boolean | null;
  installment_count: number | null;
  installment_current: number | null;
  is_paid: boolean;
  notes: string | null;
  payment_method: string | null;
};
import type { PaymentMethod, Transaction } from "@/types";
import {
  syncCashBalancesFromTransactions,
  syncCreditBalancesFromTransactions,
  type ActionResult,
} from "@/features/accounts/actions";

type AuthedSupabase = Awaited<ReturnType<typeof requireUser>>["supabase"];

async function loadAutoCategorizeContext(supabase: AuthedSupabase, userId: string) {
  const [categoriesRes, historyRes] = await Promise.all([
    supabase
      .from("categories")
      .select("id, name, type")
      .eq("user_id", userId),
    supabase
      .from("transactions")
      .select("description, category_id, type")
      .eq("user_id", userId)
      .not("category_id", "is", null)
      .order("date", { ascending: false })
      .limit(1500),
  ]);

  const categories = (categoriesRes.data ?? []) as CategoryRef[];
  const history = buildCategoryHistory(
    (historyRes.data ?? []) as {
      description: string | null;
      category_id: string | null;
      type: string;
    }[]
  );

  return { categories, history };
}

/** Categoriza lançamentos sem categoria (histórico + regras). */
async function backfillUncategorized(
  supabase: AuthedSupabase,
  userId: string,
  categories: CategoryRef[],
  history: Map<string, string>,
  accountId?: string
) {
  let query = supabase
    .from("transactions")
    .select("id, description, type")
    .eq("user_id", userId)
    .is("category_id", null)
    .in("type", ["income", "expense"])
    .order("date", { ascending: false })
    .limit(500);

  if (accountId) query = query.eq("account_id", accountId);

  const { data, error } = await query;
  if (error || !data?.length) return 0;

  let updated = 0;
  for (const row of data) {
    const type = row.type === "income" ? "income" : "expense";
    const description = row.description ?? "";
    const categoryId = resolveCategoryId(
      description,
      type,
      categories,
      history
    );
    if (!categoryId) continue;

    const { error: updateError } = await supabase
      .from("transactions")
      .update({ category_id: categoryId })
      .eq("id", row.id)
      .eq("user_id", userId);

    if (updateError) continue;
    updated += 1;

    const normalized = normalizeCategoryKey(description);
    if (normalized) history.set(`${type}|${normalized}`, categoryId);
  }

  return updated;
}

export type TransactionWithRelations = Transaction & {
  accounts: {
    id: string;
    name: string;
    color: string;
    icon?: string | null;
    bank_name?: string | null;
    type?: string;
  } | null;
  categories: { id: string; name: string; color: string } | null;
};

function signedAmount(type: "income" | "expense", amount: number) {
  return type === "income" ? amount : -amount;
}

async function revalidateFinancePaths(options?: {
  creditPaymentAccountId?: string;
}) {
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/cards");
  revalidatePath("/", "layout");
  await Promise.all([
    syncCashBalancesFromTransactions(options),
    syncCreditBalancesFromTransactions(),
  ]);
}

async function adjustAccountBalance(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  accountId: string,
  delta: number
) {
  const { data: account, error } = await supabase
    .from("accounts")
    .select("current_balance, type")
    .eq("id", accountId)
    .eq("user_id", userId)
    .single();

  if (error || !account) {
    throw new Error("Conta não encontrada para atualizar saldo");
  }

  // Cartão de crédito: saldo/limite vêm só do sync (despesas a pagar).
  // Não mexe no saldo ao marcar fatura como paga/pendente.
  if (account.type === "credit") {
    return;
  }

  const next = Number(account.current_balance) + delta;
  const { error: updateError } = await supabase
    .from("accounts")
    .update({
      current_balance: next,
      updated_at: new Date().toISOString(),
    })
    .eq("id", accountId)
    .eq("user_id", userId);

  if (updateError) throw new Error(updateError.message);
}

async function listAllTransactionsForUser(
  supabase: AuthedSupabase,
  userId: string
) {
  const pageSize = 1000;
  const rows: TransactionWithRelations[] = [];

  for (let from = 0; ; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from("transactions")
      .select(
        "*, accounts!account_id(id, name, color, icon, bank_name, type), categories(id, name, color)"
      )
      .eq("user_id", userId)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) throw new Error(error.message);
    const chunk = (data ?? []) as TransactionWithRelations[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }

  return rows;
}

export async function listTransactions(): Promise<TransactionWithRelations[]> {
  const { supabase, user } = await requireUser();

  const [mainRows, recurringRes] = await Promise.all([
    listAllTransactionsForUser(supabase, user.id),
    supabase
      .from("transactions")
      .select(
        "*, accounts!account_id(id, name, color, icon, bank_name, type), categories(id, name, color)"
      )
      .eq("user_id", user.id)
      .eq("is_recurring", true)
      .order("date", { ascending: true }),
  ]);

  if (recurringRes.error) throw new Error(recurringRes.error.message);

  const byId = new Map<string, TransactionWithRelations>();
  for (const row of [...(recurringRes.data ?? []), ...mainRows]) {
    byId.set(row.id, row as TransactionWithRelations);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate !== 0) return byDate;
    return String(b.created_at).localeCompare(String(a.created_at));
  });
}

/** Materializa uma ocorrência mensal de lançamento fixo (receita/despesa). */
export async function materializeRecurringOccurrence(input: {
  sourceId: string;
  date: string;
  is_paid?: boolean;
}): Promise<ActionResult<Transaction>> {
  try {
    const { supabase, user } = await requireUser();

    const { data: source, error: sourceError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", input.sourceId)
      .eq("user_id", user.id)
      .single();

    if (sourceError || !source) {
      return { error: "Lançamento fixo não encontrado" };
    }

    if (!source.is_recurring) {
      return { error: "Este lançamento não é fixo/recorrente" };
    }

    const isPaid = input.is_paid ?? false;

    const { data, error } = await supabase
      .from("transactions")
      .insert({
        user_id: user.id,
        type: source.type,
        amount: source.amount,
        account_id: source.account_id,
        category_id: source.category_id,
        date: input.date,
        payment_date: resolvePaymentDate(isPaid, todayISODate(), input.date),
        description: source.description,
        notes: source.notes,
        payment_method: source.payment_method,
        is_paid: isPaid,
        is_recurring: true,
        installment_count: null,
        installment_current: null,
      })
      .select("*")
      .single();

    if (error) return { error: error.message };

    if (isPaid && source.type !== "transfer") {
      await adjustAccountBalance(
        supabase,
        user.id,
        source.account_id,
        signedAmount(source.type as "income" | "expense", Number(source.amount))
      );
    }

    await revalidateFinancePaths();
    return { success: true, data: data as Transaction };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao gerar ocorrência do mês",
    };
  }
}

export async function createTransaction(
  input: TransactionInput
): Promise<ActionResult<Transaction>> {
  try {
    const parsed = transactionSchema.safeParse(input);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const { supabase, user } = await requireUser();
    const values = parsed.data;
    const isRecurring = values.recurrence === "fixed";
    const isInstallment = values.recurrence === "installment";
    const installmentCount = isInstallment
      ? Number(values.installment_count)
      : null;

    const baseDescription = values.description?.trim() || null;

    if (isInstallment && installmentCount) {
      const parcelAmounts = splitAmount(values.amount, installmentCount);
      const startAt = clampInstallmentCurrent(
        values.installment_current,
        installmentCount
      );

      const rows = Array.from({ length: installmentCount - startAt + 1 }, (_, index) => {
        const installmentNumber = startAt + index;
        const date = addMonthsISO(values.date, index);
        const isFirst = index === 0;
        const isPaid = isFirst ? values.is_paid : false;
        return {
          user_id: user.id,
          type: values.type,
          amount: parcelAmounts[installmentNumber - 1],
          account_id: values.account_id,
          category_id: values.category_id || null,
          date,
          payment_date: resolvePaymentDate(
            isPaid,
            isFirst ? values.payment_date : null,
            date
          ),
          description: baseDescription
            ? `${baseDescription} (${installmentNumber}/${installmentCount})`
            : `Parcela ${installmentNumber}/${installmentCount}`,
          notes: values.notes || null,
          payment_method: values.payment_method || null,
          is_paid: isPaid,
          is_recurring: false,
          installment_count: installmentCount,
          installment_current: installmentNumber,
        };
      });

      const { data, error } = await supabase
        .from("transactions")
        .insert(rows)
        .select("*");

      if (error) return { error: error.message };

      const first = data?.[0];
      if (first?.is_paid) {
        await adjustAccountBalance(
          supabase,
          user.id,
          values.account_id,
          signedAmount(values.type, Number(first.amount))
        );
      }

      if (first) {
        const installmentRows = rows.map((row, index) => ({
          transaction_id: data![index].id,
          user_id: user.id,
          installment_number: row.installment_current!,
          amount: row.amount,
          due_date: row.date,
          is_paid: row.is_paid,
          paid_at: row.is_paid ? new Date().toISOString() : null,
        }));

        await supabase.from("transaction_installments").insert(installmentRows);
      }

      await revalidateFinancePaths();
      return { success: true, data: first as Transaction };
    }

    const { data, error } = await supabase
      .from("transactions")
      .insert({
        user_id: user.id,
        type: values.type,
        amount: values.amount,
        account_id: values.account_id,
        category_id: values.category_id || null,
        date: values.date,
        payment_date: resolvePaymentDate(
          values.is_paid,
          values.payment_date,
          values.date
        ),
        description: baseDescription,
        notes: values.notes || null,
        payment_method: values.payment_method || null,
        is_paid: values.is_paid,
        is_recurring: isRecurring,
        installment_count: null,
        installment_current: null,
      })
      .select("*")
      .single();

    if (error) return { error: error.message };

    if (values.is_paid) {
      await adjustAccountBalance(
        supabase,
        user.id,
        values.account_id,
        signedAmount(values.type, values.amount)
      );
    }

    await revalidateFinancePaths();
    return { success: true, data: data as Transaction };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao criar transação",
    };
  }
}

async function loadCreditInvoiceImportContext(accountId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) {
    return { error: "Cartão inválido" as const };
  }

  const { supabase, user } = await requireUser();
  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id, type")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();

  if (accountError || !account || account.type !== "credit") {
    return { error: "Cartão não encontrado" as const };
  }

  const { data: existing, error: existingError } = await supabase
    .from("transactions")
    .select(
      "id, date, description, amount, is_paid, installment_count, installment_current"
    )
    .eq("user_id", user.id)
    .eq("account_id", account.id)
    .eq("type", "expense");

  if (existingError) return { error: existingError.message };

  return {
    supabase,
    user,
    account,
    existing: existing ?? [],
  };
}

export async function previewCreditCardInvoice(input: {
  accountId: string;
  lines: { date: string; description: string; amount: number }[];
}): Promise<
  ActionResult<{
    items: Array<{
      status: "skip" | "skip_covered" | "insert";
      description: string;
      amount: number;
      date: string;
      slot: "previous" | "current" | "future";
    }>;
    stats: { total: number; skip: number; confirm: number; insert: number };
  }>
> {
  try {
    const lines = expandInvoiceInstallments(sanitizeInvoiceLines(input.lines));
    if (lines.length === 0) {
      return { error: "Nenhum lançamento para importar" };
    }

    const ctx = await loadCreditInvoiceImportContext(input.accountId);
    if ("error" in ctx) return { error: ctx.error };

    const plan = planCreditInvoiceImport({
      existing: ctx.existing,
      lines,
    });

    return {
      success: true,
      data: {
        stats: plan.stats,
        items: plan.items.map((item) => ({
          status: item.status,
          description: item.line.description,
          amount: item.line.amount,
          date: item.line.date,
          slot: item.line.slot,
        })),
      },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao analisar a fatura",
    };
  }
}

export async function importCreditCardInvoice(input: {
  accountId: string;
  lines: { date: string; description: string; amount: number }[];
}): Promise<ActionResult<{ inserted: number; skipped: number }>> {
  try {
    const lines = expandInvoiceInstallments(sanitizeInvoiceLines(input.lines));
    if (lines.length === 0) {
      return { error: "Nenhum lançamento para importar" };
    }

    const ctx = await loadCreditInvoiceImportContext(input.accountId);
    if ("error" in ctx) return { error: ctx.error };
    const { supabase, user, account, existing } = ctx;

    const plan = planCreditInvoiceImport({ existing, lines });
    const fresh = plan.items.filter((item) => item.status === "insert");

    const { categories, history } = await loadAutoCategorizeContext(
      supabase,
      user.id
    );

    if (fresh.length === 0) {
      await backfillUncategorized(
        supabase,
        user.id,
        categories,
        history,
        account.id
      );
      await revalidateFinancePaths();
      return {
        success: true,
        data: { inserted: 0, skipped: plan.stats.skip },
      };
    }

    const rows = fresh.map(({ line }) => {
      const isPaid = line.slot === "previous";
      return {
        user_id: user.id,
        type: "expense" as const,
        amount: line.amount,
        account_id: account.id,
        category_id: resolveCategoryId(
          line.description,
          "expense",
          categories,
          history
        ),
        date: line.date,
        payment_date: resolvePaymentDate(isPaid, line.date, line.date),
        description: line.description,
        notes:
          line.slot === "previous"
            ? PREVIOUS_INSTALLMENT_NOTE
            : "Importado da fatura",
        payment_method: "credit" as const,
        is_paid: isPaid,
        is_recurring: false,
        installment_count: line.installmentCount,
        installment_current: line.installmentCurrent,
      };
    });

    const { error } = await supabase.from("transactions").insert(rows);
    if (error) return { error: error.message };

    await backfillUncategorized(
      supabase,
      user.id,
      categories,
      history,
      account.id
    );
    await revalidateFinancePaths();
    return {
      success: true,
      data: {
        inserted: fresh.length,
        skipped: plan.stats.skip,
      },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao importar a fatura",
    };
  }
}

async function loadStatementImportContext(accountId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) {
    return { error: "Conta inválida" as const };
  }

  const { supabase, user } = await requireUser();
  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id, type, default_due_day")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();

  if (accountError || !account || account.type === "credit") {
    return { error: "Conta não encontrada" as const };
  }

  const { data: existing, error: existingError } = await supabase
    .from("transactions")
    .select(
      "id, date, payment_date, description, amount, type, is_recurring, is_paid, category_id, installment_count, installment_current"
    )
    .eq("user_id", user.id)
    .eq("account_id", account.id)
    .in("type", ["income", "expense"]);

  if (existingError) return { error: existingError.message };

  return {
    supabase,
    user,
    account,
    existing: existing ?? [],
    defaultDueDay:
      account.default_due_day != null ? Number(account.default_due_day) : null,
  };
}

export async function previewBankStatementImport(input: {
  accountId: string;
  lines: {
    date: string;
    description: string;
    amount: number;
    type: "income" | "expense";
    paymentMethod?: PaymentMethod | null;
    notes?: string | null;
  }[];
}): Promise<
  ActionResult<{
    items: Array<{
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
    }>;
    stats: { total: number; skip: number; confirm: number; insert: number };
  }>
> {
  try {
    const lines = sanitizeBankStatementLines(input.lines);
    if (lines.length === 0) {
      return { error: "Nenhum lançamento para importar" };
    }

    const ctx = await loadStatementImportContext(input.accountId);
    if ("error" in ctx) return { error: ctx.error };

    const plan = planBankStatementImport({
      accountId: ctx.account.id,
      defaultDueDay: ctx.defaultDueDay,
      existing: ctx.existing,
      lines,
    });

    return {
      success: true,
      data: {
        stats: plan.stats,
        items: plan.items.map((item) => ({
          status: item.status,
          description: item.line.description,
          amount: item.line.amount,
          type: item.line.type,
          date: item.line.date,
          matchedAs:
            item.status === "confirm_unpaid" || item.status === "confirm_series"
              ? item.keepDescription
              : item.status === "pay_invoice"
                ? "Quita a fatura do cartão"
                : null,
          previousAmount:
            item.status === "confirm_unpaid" ? item.previousAmount : null,
        })),
      },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao analisar o extrato",
    };
  }
}

export async function importBankStatement(input: {
  accountId: string;
  lines: {
    date: string;
    description: string;
    amount: number;
    type: "income" | "expense";
    paymentMethod?: PaymentMethod | null;
    notes?: string | null;
  }[];
}): Promise<
  ActionResult<{
    inserted: number;
    confirmed: number;
    skipped: number;
    invoicesPaid?: number;
  }>
> {
  try {
    const lines = sanitizeBankStatementLines(input.lines);
    if (lines.length === 0) {
      return { error: "Nenhum lançamento para importar" };
    }

    const ctx = await loadStatementImportContext(input.accountId);
    if ("error" in ctx) return { error: ctx.error };

    const { supabase, user, account, existing, defaultDueDay } = ctx;
    const plan = planBankStatementImport({
      accountId: account.id,
      defaultDueDay,
      existing,
      lines,
    });

    const fallbackMethod = getDefaultPaymentMethod(
      account.type as
        | "checking"
        | "savings"
        | "wallet"
        | "cash"
        | "investment"
        | "international"
    );

    const { categories, history } = await loadAutoCategorizeContext(
      supabase,
      user.id
    );

    const rows: Record<string, unknown>[] = [];
    let confirmed = 0;
    let invoicesPaid = 0;

    for (const item of plan.items) {
      if (item.status === "skip" || item.status === "skip_covered") continue;

      const line = item.line;
      const paymentMethod = line.paymentMethod ?? fallbackMethod;

      if (item.status === "pay_invoice") {
        const paid = await applyInvoicePaymentFromStatement(
          supabase,
          user.id,
          account.id,
          line.date,
          line.amount
        );
        if (paid.error) return { error: paid.error };
        if (paid.data?.count) {
          invoicesPaid += 1;
          confirmed += 1;
        }
        continue;
      }

      const notes = notesForImportPlanItem(item);

      if (item.status === "confirm_unpaid") {
        // Não mexe em categoria/descrição: só confirma pagamento do que já existe.
        const { error: updateError } = await supabase
          .from("transactions")
          .update({
            amount: line.amount,
            payment_date: line.date,
            is_paid: true,
            notes,
            payment_method: paymentMethod,
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.unpaidId)
          .eq("user_id", user.id);

        if (updateError) return { error: updateError.message };

        if (item.kind === "installment") {
          await supabase
            .from("transaction_installments")
            .update({
              is_paid: true,
              paid_at: new Date().toISOString(),
              amount: line.amount,
            })
            .eq("transaction_id", item.unpaidId)
            .eq("user_id", user.id);
        }

        confirmed += 1;
        continue;
      }

      if (item.status === "confirm_series") {
        // Nova ocorrência da série: herda categoria da série; auto-categoriza só se não houver.
        rows.push({
          user_id: user.id,
          type: line.type,
          amount: line.amount,
          account_id: account.id,
          category_id:
            item.categoryId ??
            resolveCategoryId(
              line.categorizeFrom || line.description,
              line.type,
              categories,
              history
            ) ??
            null,
          date: item.dueDate,
          payment_date: line.date,
          description: item.keepDescription || line.description,
          notes,
          payment_method: paymentMethod,
          is_paid: true,
          is_recurring: true,
          installment_count: null,
          installment_current: null,
        });
        confirmed += 1;
        continue;
      }

      // insert — lançamento novo: aí sim resolve categoria
      const categoryId =
        resolveCategoryId(
          line.categorizeFrom || line.description,
          line.type,
          categories,
          history
        ) ?? null;

      rows.push({
        user_id: user.id,
        type: line.type,
        amount: line.amount,
        account_id: account.id,
        category_id: categoryId,
        date: item.dueDate,
        payment_date: line.date,
        description: line.description,
        notes,
        payment_method: paymentMethod,
        is_paid: true,
        is_recurring: false,
        installment_count: null,
        installment_current: null,
      });
    }

    if (rows.length > 0) {
      const { error } = await supabase.from("transactions").insert(rows);
      if (error) return { error: error.message };
    }

    await backfillUncategorized(
      supabase,
      user.id,
      categories,
      history,
      account.id
    );
    await syncCashBalancesFromTransactions();
    await revalidateFinancePaths();

    const insertedOnly = plan.stats.insert;
    return {
      success: true,
      data: {
        inserted: insertedOnly,
        confirmed,
        skipped: plan.stats.skip,
        invoicesPaid,
      },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao importar o extrato",
    };
  }
}

/**
 * Usa o "Pagamento de fatura" do extrato para quitar despesas abertas do cartão
 * cujo total do ciclo (já deduplicado) bate com o valor pago, e registra o débito
 * na conta corrente.
 */
async function applyInvoicePaymentFromStatement(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  paymentAccountId: string,
  paymentDate: string,
  paymentAmount: number
): Promise<ActionResult<{ count: number; amount: number }>> {
  const { data: cards, error: cardsError } = await supabase
    .from("accounts")
    .select("id, credit_cards(closing_day, due_day)")
    .eq("user_id", userId)
    .eq("type", "credit");

  if (cardsError) return { error: cardsError.message };
  if (!cards?.length) {
    return { success: true, data: { count: 0, amount: 0 } };
  }

  const payDate = paymentDate.slice(0, 10);
  const pay = new Date(`${payDate}T12:00:00`);

  type Candidate = {
    creditAccountId: string;
    ids: string[];
    total: number;
    rel: number;
  };
  let best: Candidate | null = null;

  for (const card of cards) {
    const cc = Array.isArray(card.credit_cards)
      ? card.credit_cards[0]
      : card.credit_cards;
    const closingDay = Number(cc?.closing_day ?? 1);
    const dueDay = Number(cc?.due_day ?? 10);

    // Ciclos com vencimento no mês do pagamento, anterior e seguinte.
    for (const monthDelta of [0, -1, 1]) {
      const cycle = cycleForDueMonth(
        closingDay,
        dueDay,
        pay.getFullYear(),
        pay.getMonth() + monthDelta
      );
      const from = toISODate(cycle.start);
      const to = toISODate(cycle.end);

      const { data: cycleExpenses, error } = await supabase
        .from("transactions")
        .select(
          "id, account_id, type, date, amount, description, notes, is_paid, is_recurring, installment_current, installment_count"
        )
        .eq("user_id", userId)
        .eq("account_id", card.id)
        .eq("type", "expense")
        .gte("date", from)
        .lte("date", to);

      if (error) return { error: error.message };

      const rows = cycleExpenses ?? [];
      const unpaidIds = rows
        .filter(
          (tx) =>
            !tx.is_paid &&
            !isPreviousImportedInstallment(tx.notes as string | null)
        )
        .map((tx) => tx.id);
      if (unpaidIds.length === 0) continue;

      // Mesmo total que a UI da fatura (sem espelhos Pix no Crédito / parcelas duplicadas).
      const outstanding = listInvoiceExpenses(rows, card.id, cycle)
        .filter((line) => !line.isPaid)
        .reduce((sum, line) => sum + line.amount, 0);
      if (outstanding <= 0) continue;

      const rel =
        Math.abs(outstanding - paymentAmount) /
        Math.max(outstanding, paymentAmount, 0.01);
      // Aceita diferença pequena (centavos) ou até 5%.
      if (rel > 0.05 && Math.abs(outstanding - paymentAmount) > 2) continue;

      if (!best || rel < best.rel) {
        best = {
          creditAccountId: card.id,
          ids: unpaidIds,
          total: outstanding,
          rel,
        };
      }
    }
  }

  if (!best) {
    return { success: true, data: { count: 0, amount: 0 } };
  }

  const { error: markError } = await supabase
    .from("transactions")
    .update({
      is_paid: true,
      payment_date: payDate,
      updated_at: new Date().toISOString(),
    })
    .in("id", best.ids)
    .eq("user_id", userId);

  if (markError) return { error: markError.message };

  // Débito na corrente: o sync ignora fatura importada; sem este lançamento o saldo não cai.
  const { data: existingPay } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("account_id", paymentAccountId)
    .eq("type", "expense")
    .eq("date", payDate)
    .eq("amount", paymentAmount)
    .ilike("description", "pagamento de fatura%")
    .limit(1);

  if (!existingPay?.length) {
    const { error: insertError } = await supabase.from("transactions").insert({
      user_id: userId,
      type: "expense",
      amount: paymentAmount,
      account_id: paymentAccountId,
      category_id: null,
      date: payDate,
      payment_date: payDate,
      description: "Pagamento de fatura",
      notes: "Pagamento de fatura (extrato)",
      payment_method: "debit",
      is_paid: true,
      is_recurring: false,
      installment_count: null,
      installment_current: null,
    });
    if (insertError) return { error: insertError.message };
  }

  await syncCashBalancesFromTransactions({
    creditPaymentAccountId: paymentAccountId,
  });
  await revalidateFinancePaths({ creditPaymentAccountId: paymentAccountId });
  return {
    success: true,
    data: { count: best.ids.length, amount: best.total },
  };
}

function sanitizeBankStatementLines(
  lines: {
    date: string;
    description: string;
    amount: number;
    type: "income" | "expense";
    paymentMethod?: PaymentMethod | null;
    notes?: string | null;
  }[]
) {
  const seen = new Set<string>();
  const clean: {
    date: string;
    description: string;
    categorizeFrom: string;
    amount: number;
    type: "income" | "expense";
    paymentMethod: PaymentMethod | null;
    notes: string | null;
  }[] = [];

  for (const line of lines.slice(0, 400)) {
    const type = line.type === "income" ? "income" : "expense";
    const date = String(line.date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const [year, month, day] = date.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      continue;
    }

    const amount = Math.round(Number(line.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) continue;

    const rawDescription = String(line.description ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);

    if (isCreditInvoicePaymentDescription(rawDescription)) {
      const key = `expense|${invoiceLineKey(date, "Pagamento de fatura", amount)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push({
        date,
        description: "Pagamento de fatura",
        categorizeFrom: rawDescription,
        amount,
        type: "expense",
        paymentMethod: line.paymentMethod ?? "debit",
        notes: "Pagamento de fatura (extrato)",
      });
      continue;
    }

    const description =
      shortenTransactionDescription(rawDescription, {
        keepBank: type === "income",
      }) || "Lançamento";
    const paymentMethod =
      line.paymentMethod ??
      inferPaymentMethodFromDescription(rawDescription);
    const notesFromLine =
      typeof line.notes === "string" && line.notes.trim()
        ? line.notes.trim()
        : null;
    const notes =
      notesFromLine ??
      (type === "income"
        ? formatBankImportNotes(
            extractCounterpartyBankDetails(rawDescription)
          )
        : "Importado do extrato");

    const key = `${type}|${invoiceLineKey(date, description, amount)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      date,
      description,
      categorizeFrom: rawDescription || description,
      amount,
      type,
      paymentMethod,
      notes,
    });
  }

  return clean;
}

function sanitizeInvoiceLines(
  lines: { date: string; description: string; amount: number }[]
) {
  const seen = new Set<string>();
  const clean: { date: string; description: string; amount: number }[] = [];

  for (const line of lines.slice(0, 400)) {
    const date = String(line.date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const [year, month, day] = date.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      continue;
    }

    const amount = Math.round(Number(line.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) continue;

    const description = String(line.description ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180) || "Lançamento";

    const key = invoiceLineKey(date, description, amount);
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ date, description, amount });
  }

  return clean;
}

function invoiceLineKey(
  date: string,
  description: string | null,
  amount: number
) {
  return `${date.slice(0, 10)}|${(description ?? "").trim().toLowerCase()}|${amount.toFixed(2)}`;
}

function addMonthsISO(dateISO: string, months: number) {
  const date = new Date(`${dateISO}T12:00:00`);
  date.setMonth(date.getMonth() + months);
  return date.toISOString().slice(0, 10);
}

/** Pagamento efetivo; null se pendente. */
function resolvePaymentDate(
  isPaid: boolean,
  paymentDate: string | null | undefined,
  dueDate: string
) {
  if (!isPaid) return null;
  const value = (paymentDate || dueDate || "").slice(0, 10);
  return value || dueDate.slice(0, 10);
}

function todayISODate() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Divide o total em N parcelas em centavos; a última absorve o resto. */
function clampInstallmentCurrent(
  current: number | null | undefined,
  count: number
) {
  const value = Math.trunc(Number(current) || 1);
  return Math.min(Math.max(value, 1), count);
}

function splitAmount(total: number, count: number): number[] {
  const totalCents = Math.round(total * 100);
  const base = Math.floor(totalCents / count);
  const remainder = totalCents - base * count;
  return Array.from({ length: count }, (_, index) => {
    const cents = index < remainder ? base + 1 : base;
    return cents / 100;
  });
}

/** Só altera pago/pendente — não mexe em fixa/parcela/avulso. */
export async function setTransactionPaid(
  id: string,
  isPaid: boolean,
  paymentDate?: string | null
): Promise<ActionResult<Transaction>> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return { error: "Transação inválida" };
    }

    const { supabase, user } = await requireUser();
    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    if (current.type === "transfer") {
      return { error: "Transferências não podem ser editadas por aqui" };
    }

    if (current.is_paid === isPaid) {
      return { success: true, data: current as Transaction };
    }

    const due = String(current.date).slice(0, 10);
    const nextPaymentDate = isPaid
      ? String(
          paymentDate ??
            (current as { payment_date?: string | null }).payment_date ??
            due
        ).slice(0, 10)
      : null;

    // Ajuste de saldo da conta (mesma regra do update completo).
    if (current.is_paid) {
      await adjustAccountBalance(
        supabase,
        user.id,
        current.account_id,
        -signedAmount(
          current.type as "income" | "expense",
          Number(current.amount)
        )
      );
    }

    const { data, error } = await supabase
      .from("transactions")
      .update({
        is_paid: isPaid,
        payment_date: nextPaymentDate,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error || !data) {
      return { error: error?.message ?? "Erro ao atualizar pagamento" };
    }

    if (isPaid) {
      await adjustAccountBalance(
        supabase,
        user.id,
        current.account_id,
        signedAmount(
          current.type as "income" | "expense",
          Number(current.amount)
        )
      );
    }

    await syncCashBalancesFromTransactions();
    await revalidateFinancePaths();
    return { success: true, data: data as Transaction };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao atualizar pagamento",
    };
  }
}

export async function updateTransaction(
  id: string,
  input: TransactionInput
): Promise<ActionResult<Transaction>> {
  try {
    const parsed = transactionSchema.safeParse({
      ...input,
      recurrence:
        input.recurrence === "installment" ? "once" : input.recurrence ?? "once",
      installment_count: null,
      installment_current: null,
    });
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const { supabase, user } = await requireUser();
    const values = parsed.data;

    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    if (current.type === "transfer") {
      return { error: "Transferências não podem ser editadas por aqui" };
    }

    const result = await applySingleTransactionUpdate(
      supabase,
      user.id,
      current,
      {
        type: values.type,
        amount: values.amount,
        account_id: values.account_id,
        category_id: values.category_id || null,
        date: values.date,
        payment_date: resolvePaymentDate(
          values.is_paid,
          values.payment_date ??
            (values.is_paid && !current.is_paid
              ? todayISODate()
              : (current as { payment_date?: string | null }).payment_date),
          values.date
        ),
        description: values.description?.trim() || null,
        notes: values.notes || null,
        payment_method: values.payment_method || null,
        is_paid: values.is_paid,
        is_recurring: values.recurrence === "fixed",
        // Preserva parcela se o form não estiver convertendo a série.
        installment_count: current.installment_count ?? null,
        installment_current: current.installment_current ?? null,
      }
    );

    if (result.error || !result.data) {
      return { error: result.error ?? "Erro ao atualizar transação" };
    }

    await revalidateFinancePaths();
    return { success: true, data: result.data };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao atualizar transação",
    };
  }
}

export type TransactionEditScope = "current" | "future" | "past" | "all";

/**
 * Converte um lançamento avulso/fixo em série parcelada (1/N + cria as demais).
 */
export async function convertTransactionToInstallments(
  id: string,
  input: TransactionInput
): Promise<ActionResult<{ count: number }>> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return { error: "Transação inválida" };
    }

    const parsed = transactionSchema.safeParse({
      ...input,
      recurrence: "installment",
    });
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const values = parsed.data;
    const installmentCount = Number(values.installment_count);
    if (!Number.isFinite(installmentCount) || installmentCount < 2) {
      return { error: "Informe ao menos 2 parcelas" };
    }

    const { supabase, user } = await requireUser();
    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    if (current.type === "transfer") {
      return { error: "Transferências não podem ser parceladas por aqui" };
    }

    if (Number(current.installment_count ?? 0) >= 2) {
      return { error: "Este lançamento já é parcelado" };
    }

    const parcelAmounts = splitAmount(values.amount, installmentCount);
    const startAt = clampInstallmentCurrent(
      values.installment_current,
      installmentCount
    );
    const baseDescription =
      stripInstallmentSuffix(values.description) ||
      stripInstallmentSuffix(current.description) ||
      null;
    const firstDate = values.date.slice(0, 10);
    const firstPaid = values.is_paid;

    const updated = await applySingleTransactionUpdate(
      supabase,
      user.id,
      current,
      {
        type: values.type,
        amount: parcelAmounts[startAt - 1],
        account_id: values.account_id,
        category_id: values.category_id || null,
        date: firstDate,
        payment_date: resolvePaymentDate(
          firstPaid,
          values.payment_date,
          firstDate
        ),
        description: baseDescription
          ? `${baseDescription} (${startAt}/${installmentCount})`
          : `Parcela ${startAt}/${installmentCount}`,
        notes: values.notes || null,
        payment_method: values.payment_method || null,
        is_paid: firstPaid,
        is_recurring: false,
        installment_count: installmentCount,
        installment_current: startAt,
      }
    );

    if (updated.error || !updated.data) {
      return { error: updated.error ?? "Erro ao parcelar o lançamento" };
    }

    const extraRows = Array.from(
      { length: installmentCount - startAt },
      (_, index) => {
        const installmentNumber = startAt + index + 1;
        const date = addMonthsISO(firstDate, index + 1);
        return {
          user_id: user.id,
          type: values.type,
          amount: parcelAmounts[installmentNumber - 1],
          account_id: values.account_id,
          category_id: values.category_id || null,
          date,
          payment_date: null,
          description: baseDescription
            ? `${baseDescription} (${installmentNumber}/${installmentCount})`
            : `Parcela ${installmentNumber}/${installmentCount}`,
          notes: values.notes || null,
          payment_method: values.payment_method || null,
          is_paid: false,
          is_recurring: false,
          installment_count: installmentCount,
          installment_current: installmentNumber,
        };
      }
    );

    const { data: inserted, error: insertError } =
      extraRows.length > 0
        ? await supabase
            .from("transactions")
            .insert(extraRows)
            .select("id, installment_current, amount, date, is_paid")
        : { data: [], error: null };

    if (insertError) return { error: insertError.message };

    const installmentRows = [
      {
        transaction_id: updated.data.id,
        user_id: user.id,
        installment_number: startAt,
        amount: parcelAmounts[startAt - 1],
        due_date: firstDate,
        is_paid: firstPaid,
        paid_at: firstPaid ? new Date().toISOString() : null,
      },
      ...(inserted ?? []).map((row) => ({
        transaction_id: row.id,
        user_id: user.id,
        installment_number: Number(row.installment_current),
        amount: Number(row.amount),
        due_date: String(row.date).slice(0, 10),
        is_paid: Boolean(row.is_paid),
        paid_at: null as string | null,
      })),
    ];

    await supabase.from("transaction_installments").insert(installmentRows);
    await revalidateFinancePaths();
    return {
      success: true,
      data: { count: installmentCount - startAt + 1 },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao converter em parcelas",
    };
  }
}

function stripInstallmentLabel(description: string | null | undefined) {
  return stripInstallmentSuffix(description);
}

function seriesFingerprint(tx: {
  type: string;
  account_id: string;
  category_id?: string | null;
  amount?: number | string;
  description: string | null;
}) {
  return recurringSeriesKey(tx);
}

function relatedDescriptionKey(description: string | null | undefined) {
  return normalizeCategoryKey(stripInstallmentLabel(description));
}

function findRelatedSeries(current: TxRow, allRows: TxRow[]): TxRow[] {
  const installmentTotal = Number(current.installment_count ?? 0);
  if (installmentTotal >= 2) {
    const base = stripInstallmentLabel(current.description);
    const amount = Number(current.amount);
    const byLabel = allRows.filter(
      (tx) =>
        Number(tx.installment_count) === installmentTotal &&
        tx.account_id === current.account_id &&
        tx.type === current.type &&
        stripInstallmentLabel(tx.description) === base
    );
    if (byLabel.length > 1) return byLabel;

    // Fallback: mesma conta/valor/total de parcelas (descrição já editada numa).
    return allRows.filter(
      (tx) =>
        Number(tx.installment_count) === installmentTotal &&
        tx.account_id === current.account_id &&
        tx.type === current.type &&
        Number(tx.amount) === amount
    );
  }

  if (current.is_recurring) {
    const fingerprint = seriesFingerprint(current);
    return allRows.filter(
      (tx) => tx.is_recurring && seriesFingerprint(tx) === fingerprint
    );
  }

  // Mesma descrição + mesmo valor: evita juntar PIX/transferências
  // para a mesma pessoa com valores diferentes (ex.: 520 e 350).
  const key = relatedDescriptionKey(current.description);
  if (!key) return [current];

  const amount = Number(current.amount);
  const related = allRows.filter(
    (tx) =>
      tx.account_id === current.account_id &&
      tx.type === current.type &&
      Number(tx.amount) === amount &&
      relatedDescriptionKey(tx.description) === key
  );
  return related.length > 0 ? related : [current];
}

/** Quantos lançamentos seriam afetados por uma edição em lote. */
export async function countRelatedTransactions(
  id: string
): Promise<ActionResult<{ count: number }>> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return { error: "Transação inválida" };
    }

    const { supabase, user } = await requireUser();
    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    const { data: allRows, error: listError } = await supabase
      .from("transactions")
      .select("*")
      .eq("user_id", user.id)
      .in("type", ["income", "expense"]);

    if (listError) return { error: listError.message };

    const series = findRelatedSeries(
      current as TxRow,
      (allRows ?? []) as TxRow[]
    );
    return { success: true, data: { count: series.length } };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao verificar lançamentos relacionados",
    };
  }
}

async function applySingleTransactionUpdate(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  current: {
    id: string;
    type: string;
    amount: number | string;
    account_id: string;
    is_paid: boolean;
  },
  next: {
    type: "income" | "expense";
    amount: number;
    account_id: string;
    category_id: string | null;
    date: string;
    payment_date?: string | null;
    description: string | null;
    notes: string | null;
    payment_method: string | null;
    is_paid: boolean;
    is_recurring: boolean;
    installment_count?: number | null;
    installment_current?: number | null;
  }
): Promise<ActionResult<Transaction>> {
  if (current.type === "transfer") {
    return { error: "Transferências não podem ser editadas por aqui" };
  }

  const needsBalanceAdjust =
    current.is_paid !== next.is_paid ||
    Number(current.amount) !== next.amount ||
    current.account_id !== next.account_id ||
    current.type !== next.type;

  if (needsBalanceAdjust && current.is_paid) {
    await adjustAccountBalance(
      supabase,
      userId,
      current.account_id,
      -signedAmount(
        current.type as "income" | "expense",
        Number(current.amount)
      )
    );
  }

  const payload: Record<string, unknown> = {
    type: next.type,
    amount: next.amount,
    account_id: next.account_id,
    category_id: next.category_id,
    date: next.date,
    payment_date: resolvePaymentDate(
      next.is_paid,
      next.payment_date,
      next.date
    ),
    description: next.description,
    notes: next.notes,
    payment_method: next.payment_method,
    is_paid: next.is_paid,
    is_recurring: next.is_recurring,
    updated_at: new Date().toISOString(),
  };

  if (next.installment_count !== undefined) {
    payload.installment_count = next.installment_count;
  }
  if (next.installment_current !== undefined) {
    payload.installment_current = next.installment_current;
  }

  const { data, error } = await supabase
    .from("transactions")
    .update(payload)
    .eq("id", current.id)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error) {
    if (needsBalanceAdjust && current.is_paid) {
      await adjustAccountBalance(
        supabase,
        userId,
        current.account_id,
        signedAmount(
          current.type as "income" | "expense",
          Number(current.amount)
        )
      );
    }
    return { error: error.message };
  }

  if (needsBalanceAdjust && next.is_paid) {
    await adjustAccountBalance(
      supabase,
      userId,
      next.account_id,
      signedAmount(next.type, next.amount)
    );
  }

  return { success: true, data: data as Transaction };
}

/**
 * Edita uma ocorrência e, opcionalmente, as demais da série (fixa / parcelas).
 */
export async function updateTransactionWithScope(
  id: string,
  input: TransactionInput,
  scope: TransactionEditScope
): Promise<ActionResult<{ count: number }>> {
  try {
    const parsed = transactionSchema.safeParse({
      ...input,
      recurrence:
        input.recurrence === "installment" ? "once" : input.recurrence ?? "once",
      installment_count: null,
      installment_current: null,
    });
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const { supabase, user } = await requireUser();
    const values = parsed.data;

    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    if (current.type === "transfer") {
      return { error: "Transferências não podem ser editadas por aqui" };
    }

    const { data: allRows, error: listError } = await supabase
      .from("transactions")
      .select("*")
      .eq("user_id", user.id)
      .in("type", ["income", "expense"]);

    if (listError) return { error: listError.message };

    const installmentTotal = Number(current.installment_count ?? 0);
    const isInstallmentSeries = installmentTotal >= 2;
    const isFixedSeries = Boolean(current.is_recurring);
    const series = findRelatedSeries(
      current as TxRow,
      (allRows ?? []) as TxRow[]
    );

    const refDate = String(current.date).slice(0, 10);
    const targets = series.filter((tx) => {
      if (tx.id === current.id) return true;
      const date = String(tx.date).slice(0, 10);
      if (scope === "current") return false;
      if (scope === "future") return date >= refDate;
      if (scope === "past") return date <= refDate;
      return true;
    });

    const baseDescription =
      stripInstallmentLabel(values.description ?? "") ||
      stripInstallmentLabel(current.description);

    // Natureza (Fixa/Avulso) só muda se o usuário alterou o campo Natureza.
    // Pago/pendente, valor, etc. não podem trocar Fixa ↔ Avulso sozinhos.
    const wantFixed = values.recurrence === "fixed";
    const natureUnchanged =
      wantFixed === isFixedSeries ||
      (isInstallmentSeries && values.recurrence === "installment");

    const results = await Promise.all(
      targets.map(async (member) => {
        const installmentCurrent = member.installment_current
          ? Number(member.installment_current)
          : null;
        const description =
          isInstallmentSeries && installmentCurrent && installmentTotal
            ? baseDescription
              ? `${baseDescription} (${installmentCurrent}/${installmentTotal})`
              : `Parcela ${installmentCurrent}/${installmentTotal}`
            : values.description?.trim() || null;

        const isPrimary = member.id === current.id;
        const sameAmount = Number(member.amount) === Number(current.amount);
        const memberPaid = isPrimary
          ? values.is_paid
          : Boolean(member.is_paid);
        const memberDue = isPrimary
          ? values.date
          : String(member.date).slice(0, 10);
        const memberPaymentDate = isPrimary
          ? values.payment_date
          : (member as { payment_date?: string | null }).payment_date;

        const memberRecurring = isPrimary
          ? wantFixed
          : natureUnchanged
            ? Boolean(member.is_recurring)
            : wantFixed;

        return applySingleTransactionUpdate(supabase, user.id, member, {
          type: values.type,
          amount:
            isPrimary || sameAmount ? values.amount : Number(member.amount),
          account_id: values.account_id,
          category_id: values.category_id || null,
          date: memberDue,
          payment_date: resolvePaymentDate(
            memberPaid,
            memberPaymentDate ??
              (isPrimary && values.is_paid && !current.is_paid
                ? todayISODate()
                : null),
            memberDue
          ),
          description,
          notes: values.notes || null,
          payment_method: values.payment_method || null,
          is_paid: memberPaid,
          is_recurring: memberRecurring,
          installment_count: member.installment_count,
          installment_current: member.installment_current,
        });
      })
    );

    const failed = results.find((result) => result.error);
    if (failed?.error) {
      return {
        error: `Falha ao atualizar uma ocorrência: ${failed.error}`,
      };
    }

    await revalidateFinancePaths();
    return { success: true, data: { count: results.length } };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao atualizar a série de lançamentos",
    };
  }
}

/**
 * Quita a fatura do cartão. O valor sai do saldo atual no sync
 * (despesa de crédito paga reduz a conta principal).
 */
export async function payCreditCardInvoice(input: {
  creditAccountId: string;
  paymentAccountId: string;
  cycleStartISO: string;
  cycleEndISO: string;
}): Promise<ActionResult<{ amount: number; count: number }>> {
  try {
    const { supabase, user } = await requireUser();

    const [creditRes, paymentRes] = await Promise.all([
      supabase
        .from("accounts")
        .select("id, name, type")
        .eq("id", input.creditAccountId)
        .eq("user_id", user.id)
        .single(),
      supabase
        .from("accounts")
        .select("id, name, type")
        .eq("id", input.paymentAccountId)
        .eq("user_id", user.id)
        .single(),
    ]);

    if (creditRes.error || !creditRes.data || creditRes.data.type !== "credit") {
      return { error: "Cartão de crédito não encontrado" };
    }
    if (
      paymentRes.error ||
      !paymentRes.data ||
      paymentRes.data.type === "credit"
    ) {
      return { error: "Selecione uma conta (não cartão) para pagar a fatura" };
    }

    const { data: openExpenses, error: txError } = await supabase
      .from("transactions")
      .select("id, amount")
      .eq("user_id", user.id)
      .eq("account_id", input.creditAccountId)
      .eq("type", "expense")
      .eq("is_paid", false)
      .gte("date", input.cycleStartISO)
      .lte("date", input.cycleEndISO);

    if (txError) return { error: txError.message };

    const expenses = openExpenses ?? [];
    if (expenses.length === 0) {
      return { error: "Nenhuma despesa em aberto nesta fatura." };
    }

    const amount = expenses.reduce((sum, tx) => sum + Number(tx.amount), 0);
    const ids = expenses.map((tx) => tx.id);
    const paidAt = new Date().toISOString();

    const { error: markError } = await supabase
      .from("transactions")
      .update({
        is_paid: true,
        payment_date: todayISODate(),
        updated_at: paidAt,
      })
      .in("id", ids)
      .eq("user_id", user.id);

    if (markError) return { error: markError.message };

    await revalidateFinancePaths({
      creditPaymentAccountId: input.paymentAccountId,
    });
    return { success: true, data: { amount, count: expenses.length } };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao pagar a fatura",
    };
  }
}

export async function deleteTransaction(id: string): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();

    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (currentError || !current) {
      return { error: "Transação não encontrada" };
    }

    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) return { error: error.message };

    if (current.is_paid && current.type !== "transfer") {
      await adjustAccountBalance(
        supabase,
        user.id,
        current.account_id,
        -signedAmount(current.type as "income" | "expense", Number(current.amount))
      );
    }

    await revalidateFinancePaths();
    return { success: true };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Erro ao excluir transação",
    };
  }
}

export async function getDashboardStats(options?: {
  year?: number;
  month?: number; // 0-11
}) {
  await Promise.all([
    syncCashBalancesFromTransactions(),
    syncCreditBalancesFromTransactions(),
  ]);

  const { supabase, user } = await requireUser();
  const now = new Date();
  const year = options?.year ?? now.getFullYear();
  const month = options?.month ?? now.getMonth();

  const txSelect =
    "id, type, amount, is_paid, date, payment_date, account_id, category_id, description, notes, is_recurring, payment_method, created_at, categories(id, name, color)";

  const [accountsRes, recurringRes] = await Promise.all([
    supabase
      .from("accounts")
      .select(
        "id, name, current_balance, initial_balance, color, currency, is_active, bank_name, icon, type, created_at, credit_cards(available_limit, credit_limit, closing_day, due_day)"
      )
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: true }),
    supabase
      .from("transactions")
      .select(txSelect)
      .eq("user_id", user.id)
      .eq("is_recurring", true)
      .order("date", { ascending: true }),
  ]);

  if (accountsRes.error) throw new Error(accountsRes.error.message);
  if (recurringRes.error) throw new Error(recurringRes.error.message);

  const mainRows: RecurringExpandableTransaction[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from("transactions")
      .select(txSelect)
      .eq("user_id", user.id)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to);
    if (error) throw new Error(error.message);
    const chunk = (data ?? []) as RecurringExpandableTransaction[];
    mainRows.push(...chunk);
    if (chunk.length < pageSize) break;
  }

  const accounts = (accountsRes.data ?? []).map((row) => {
    const linked = Array.isArray(row.credit_cards)
      ? row.credit_cards[0]
      : row.credit_cards;

    return {
      id: row.id,
      name: row.name,
      current_balance: Number(row.current_balance),
      initial_balance: Number(row.initial_balance),
      color: row.color,
      currency: row.currency,
      is_active: row.is_active,
      bank_name: row.bank_name,
      icon: row.icon,
      type: row.type,
      available_limit: linked ? Number(linked.available_limit) : null,
      credit_limit: linked ? Number(linked.credit_limit) : null,
      closing_day: linked ? Number(linked.closing_day) : null,
      due_day: linked ? Number(linked.due_day) : null,
    };
  });

  const byId = new Map<string, RecurringExpandableTransaction>();
  for (const row of [...(recurringRes.data ?? []), ...mainRows]) {
    byId.set(row.id, row as RecurringExpandableTransaction);
  }

  const allTx = Array.from(byId.values());
  const monthTx = expandRecurringForMonth(allTx, year, month);

  const creditAccountIds = new Set(
    accounts
      .filter((account) => account.type === "credit")
      .map((account) => account.id)
  );

  const countsAsSpent = (tx: RecurringExpandableTransaction) =>
    tx.type === "expense" && !isPreviousImportedInstallment(tx.notes);

  // Pagamento de fatura já está na fatura do cartão — não somar de novo no caixa.
  const isCashExpense = (tx: RecurringExpandableTransaction) =>
    countsAsSpent(tx) &&
    !creditAccountIds.has(tx.account_id) &&
    !isCreditInvoicePaymentDescription(tx.description);

  const pendingIncome = monthTx
    .filter((tx) => tx.type === "income" && !tx.is_paid)
    .reduce((sum, tx) => sum + Number(tx.amount), 0);

  const receivedIncome = monthTx
    .filter((tx) => tx.type === "income" && tx.is_paid)
    .reduce((sum, tx) => sum + Number(tx.amount), 0);

  const income = pendingIncome + receivedIncome;

  // Despesas do card = só conta corrente/caixa. Crédito entra no card "Cartão".
  const cashExpense = monthTx
    .filter(isCashExpense)
    .reduce((sum, tx) => sum + Number(tx.amount), 0);

  const cashPendingExpense = monthTx
    .filter((tx) => isCashExpense(tx) && !tx.is_paid)
    .reduce((sum, tx) => sum + Number(tx.amount), 0);

  const cashPaidExpense = monthTx
    .filter((tx) => isCashExpense(tx) && tx.is_paid)
    .reduce((sum, tx) => sum + Number(tx.amount), 0);

  // Fatura que vence no mês selecionado (igual Transações), não a fatura aberta atual.
  const invoiceLinesByAccount = accounts
    .filter((account) => account.type === "credit")
    .map((account) => {
      const cycle = cycleForDueMonth(
        account.closing_day ?? 1,
        account.due_day ?? 10,
        year,
        month
      );
      return {
        accountId: account.id,
        lines: listInvoiceExpenses(
          withProjectedRecurringForCycle(allTx, cycle),
          account.id,
          cycle
        ),
      };
    });

  const creditCardMonth = invoiceLinesByAccount.reduce(
    (sum, entry) =>
      sum + entry.lines.reduce((invoiceSum, line) => invoiceSum + line.amount, 0),
    0
  );

  const creditCardDebt = invoiceLinesByAccount.reduce(
    (sum, entry) =>
      sum +
      entry.lines
        .filter((line) => !line.isPaid)
        .reduce((invoiceSum, line) => invoiceSum + line.amount, 0),
    0
  );

  // Card Despesas = caixa + fatura do mês (Cartão continua separado no 4º card).
  const expense = cashExpense + creditCardMonth;
  const pendingExpense = cashPendingExpense + creditCardDebt;
  const paidExpense =
    cashPaidExpense + Math.max(0, creditCardMonth - creditCardDebt);

  // Saldo no fim do mês financeiro selecionado (não puxa lançamentos de meses seguintes).
  // Previsto = esse saldo ± pendências do mês (caixa + fatura a pagar).
  const totalBalance = computeCashBalanceAsOf(
    accounts,
    allTx,
    asOfDateForFinanceMonth(year, month)
  );

  const projectedBalance =
    totalBalance + pendingIncome - (cashPendingExpense + creditCardDebt);

  const daysInMonth = lastDayOfMonth(year, month);
  const dayOfMonth =
    now.getFullYear() === year && now.getMonth() === month
      ? now.getDate()
      : daysInMonth;
  const daysRemaining = Math.max(0, daysInMonth - dayOfMonth);
  const spendForBurn = cashExpense + creditCardMonth;
  const dailyBurn = dayOfMonth > 0 ? spendForBurn / dayOfMonth : 0;
  const savingsRate =
    income > 0 ? ((income - spendForBurn) / income) * 100 : 0;

  type CategoryBucket = {
    id: string;
    name: string;
    color: string;
    value: number;
  };

  const invoiceLines = invoiceLinesByAccount.flatMap((entry) => entry.lines);
  const txById = new Map(allTx.map((tx) => [tx.id, tx]));

  function categoryFromTx(tx: RecurringExpandableTransaction | undefined) {
    if (!tx) return null;
    const raw = tx as RecurringExpandableTransaction & {
      categories?:
        | { id?: string; name?: string; color?: string }
        | Array<{ id?: string; name?: string; color?: string }>
        | null;
    };
    const category = Array.isArray(raw.categories)
      ? raw.categories[0]
      : raw.categories;
    return category ?? null;
  }

  function aggregateByCategory(
    type: "income" | "expense",
    fallbackColor: string
  ): CategoryBucket[] {
    const map = new Map<string, CategoryBucket>();

    const bump = (
      category: { id?: string; name?: string; color?: string } | null,
      amount: number
    ) => {
      const id = category?.id ?? (category?.name ? `name:${category.name}` : "uncategorized");
      const name = category?.name ?? "Sem categoria";
      const color = category?.color ?? fallbackColor;
      const current = map.get(id) ?? { id, name, color, value: 0 };
      current.value += amount;
      map.set(id, current);
    };

    for (const tx of monthTx) {
      if (type === "income") {
        if (tx.type !== "income") continue;
        bump(categoryFromTx(tx), Number(tx.amount));
        continue;
      }
      if (!isCashExpense(tx)) continue;
      bump(categoryFromTx(tx), Number(tx.amount));
    }

    if (type === "expense") {
      for (const line of invoiceLines) {
        const source = txById.get(line.id);
        const category = categoryFromTx(source) ?? {
          name: line.category ?? undefined,
        };
        bump(category, line.amount);
      }
    }

    return Array.from(map.values()).sort((a, b) => b.value - a.value);
  }

  function mapTxSummary(
    tx: RecurringExpandableTransaction,
    source: "cash" | "credit" = creditAccountIds.has(tx.account_id)
      ? "credit"
      : "cash"
  ) {
    const raw = tx as RecurringExpandableTransaction & {
      categories?:
        | { name?: string; color?: string }
        | Array<{ name?: string; color?: string }>
        | null;
      payment_method?: string | null;
    };
    const category = Array.isArray(raw.categories)
      ? raw.categories[0]
      : raw.categories;
    return {
      id: tx.id,
      type: tx.type,
      amount: Number(tx.amount),
      description: tx.description,
      date: tx.date,
      is_paid: Boolean(tx.is_paid),
      payment_method: raw.payment_method ?? null,
      source,
      categories: category
        ? { name: category.name, color: category.color }
        : null,
    };
  }

  const cashExpenseTx = monthTx.filter(isCashExpense);
  const topExpenseCandidates = [
    ...cashExpenseTx.map((tx) => mapTxSummary(tx, "cash")),
    ...invoiceLines.map((line) => {
      const source = txById.get(line.id);
      const category = categoryFromTx(source);
      return {
        id: line.id,
        type: "expense" as const,
        amount: line.amount,
        description: line.description,
        date: line.date,
        is_paid: line.isPaid,
        payment_method: "credit" as string | null,
        source: "credit" as const,
        categories: category
          ? { name: category.name, color: category.color }
          : line.category
            ? { name: line.category, color: undefined }
            : null,
      };
    }),
  ];

  const topExpenses = topExpenseCandidates
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 8);

  type MethodBucket = {
    id: string;
    name: string;
    color: string;
    value: number;
  };

  const expensesByMethodMap = new Map<string, MethodBucket>();
  for (const tx of cashExpenseTx) {
    const raw = tx as RecurringExpandableTransaction & {
      payment_method?: string | null;
    };
    const slug = raw.payment_method || "other";
    const current = expensesByMethodMap.get(slug) ?? {
      id: slug,
      name: slug,
      color: "#94a3b8",
      value: 0,
    };
    current.value += Number(tx.amount);
    expensesByMethodMap.set(slug, current);
  }
  if (creditCardMonth > 0) {
    const current = expensesByMethodMap.get("credit_card") ?? {
      id: "credit_card",
      name: "credit_card",
      color: "#94a3b8",
      value: 0,
    };
    current.value += creditCardMonth;
    expensesByMethodMap.set("credit_card", current);
  }
  const expensesByMethod = Array.from(expensesByMethodMap.values()).sort(
    (a, b) => b.value - a.value
  );

  return {
    totalBalance,
    projectedBalance,
    income,
    expense,
    expenseTotal: expense,
    pendingIncome,
    receivedIncome,
    pendingExpense,
    paidExpense,
    savings: income - spendForBurn,
    savingsRate,
    dailyBurn,
    daysRemaining,
    daysInMonth,
    dayOfMonth,
    creditCardMonth,
    creditCardDebt,
    expensesByCategory: aggregateByCategory("expense", "#ef4444"),
    incomeByCategory: aggregateByCategory("income", "#22c55e"),
    expensesByMethod,
    topExpenses,
    accounts,
    monthLabel: new Date(year, month, 1).toLocaleDateString("pt-BR", {
      month: "long",
      year: "numeric",
    }),
  };
}
