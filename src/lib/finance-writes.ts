import type { SupabaseClient } from "@supabase/supabase-js";
import {
  accountSchema,
  categorySchema,
  extractCardLastFour,
  transactionSchema,
  type AccountInput,
  type CategoryInput,
  type TransactionInput,
} from "@/lib/validations/finance";

export type WriteResult<T = void> = {
  success?: boolean;
  error?: string;
  data?: T;
};

type Db = SupabaseClient;

function signedAmount(type: "income" | "expense", amount: number) {
  return type === "income" ? amount : -amount;
}

function addMonthsISO(dateISO: string, months: number) {
  const date = new Date(`${dateISO}T12:00:00`);
  date.setMonth(date.getMonth() + months);
  return date.toISOString().slice(0, 10);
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

async function adjustAccountBalance(
  supabase: Db,
  userId: string,
  accountId: string,
  delta: number,
) {
  const { data: account, error } = await supabase
    .from("accounts")
    .select("current_balance, type")
    .eq("id", accountId)
    .eq("user_id", userId)
    .single();

  if (error || !account) throw new Error("Conta não encontrada para atualizar saldo");
  if (account.type === "credit") return;

  const { error: updateError } = await supabase
    .from("accounts")
    .update({
      current_balance: Number(account.current_balance) + delta,
      updated_at: new Date().toISOString(),
    })
    .eq("id", accountId)
    .eq("user_id", userId);

  if (updateError) throw new Error(updateError.message);
}

export async function syncCashBalances(
  supabase: Db,
  userId: string,
  options?: { creditPaymentAccountId?: string },
): Promise<WriteResult> {
  try {
    const [cashRes, creditRes, txRes] = await Promise.all([
      supabase.from("accounts").select("id, initial_balance").eq("user_id", userId).neq("type", "credit").order("created_at", { ascending: true }),
      supabase.from("accounts").select("id").eq("user_id", userId).eq("type", "credit"),
      supabase.from("transactions").select("account_id, type, amount, is_paid, description").eq("user_id", userId).eq("is_paid", true).in("type", ["income", "expense", "transfer"]),
    ]);
    if (cashRes.error) return { error: cashRes.error.message };
    if (creditRes.error) return { error: creditRes.error.message };
    if (txRes.error) return { error: txRes.error.message };

    const creditIds = new Set((creditRes.data ?? []).map((row) => row.id));
    const cashAccounts = cashRes.data ?? [];
    const cashIds = new Set(cashAccounts.map((row) => row.id));
    const paymentAccountId =
      options?.creditPaymentAccountId && cashIds.has(options.creditPaymentAccountId)
        ? options.creditPaymentAccountId
        : (cashAccounts[0]?.id ?? null);

    const deltaByAccount = new Map<string, number>();
    let paidCreditExpenses = 0;

    for (const tx of txRes.data ?? []) {
      const amount = Number(tx.amount);
      if (creditIds.has(tx.account_id)) {
        if (tx.type === "expense") paidCreditExpenses += amount;
        continue;
      }
      if (tx.type === "transfer" && String(tx.description ?? "").toLowerCase().startsWith("pagamento fatura")) {
        continue;
      }
      const current = deltaByAccount.get(tx.account_id) ?? 0;
      deltaByAccount.set(tx.account_id, tx.type === "income" ? current + amount : current - amount);
    }

    if (paymentAccountId && paidCreditExpenses > 0) {
      deltaByAccount.set(paymentAccountId, (deltaByAccount.get(paymentAccountId) ?? 0) - paidCreditExpenses);
    }

    for (const account of cashAccounts) {
      await supabase
        .from("accounts")
        .update({
          current_balance: Number(account.initial_balance) + (deltaByAccount.get(account.id) ?? 0),
          updated_at: new Date().toISOString(),
        })
        .eq("id", account.id)
        .eq("user_id", userId);
    }
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao sincronizar saldos" };
  }
}

export async function syncCreditBalances(supabase: Db, userId: string): Promise<WriteResult> {
  try {
    const [accountsRes, txRes] = await Promise.all([
      supabase.from("accounts").select("id, credit_cards(id, credit_limit)").eq("user_id", userId).eq("type", "credit"),
      supabase.from("transactions").select("account_id, type, amount, is_paid").eq("user_id", userId).in("type", ["expense", "income"]),
    ]);
    if (accountsRes.error) return { error: accountsRes.error.message };
    if (txRes.error) return { error: txRes.error.message };

    const usageByAccount = new Map<string, number>();
    for (const tx of txRes.data ?? []) {
      const amount = Number(tx.amount);
      const current = usageByAccount.get(tx.account_id) ?? 0;
      if (tx.type === "expense" && !tx.is_paid) usageByAccount.set(tx.account_id, current + amount);
      else if (tx.type === "income" && tx.is_paid) usageByAccount.set(tx.account_id, current - amount);
    }

    for (const account of accountsRes.data ?? []) {
      const used = Math.max(0, usageByAccount.get(account.id) ?? 0);
      const linked = Array.isArray(account.credit_cards) ? account.credit_cards[0] : account.credit_cards;
      const limit = linked ? Number(linked.credit_limit) : 0;
      await supabase
        .from("accounts")
        .update({ current_balance: -used, initial_balance: 0, updated_at: new Date().toISOString() })
        .eq("id", account.id)
        .eq("user_id", userId);
      if (linked?.id) {
        await supabase
          .from("credit_cards")
          .update({ available_limit: Math.max(0, limit - used) })
          .eq("id", linked.id)
          .eq("user_id", userId);
      }
    }
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao sincronizar cartões" };
  }
}

async function syncAll(supabase: Db, userId: string, options?: { creditPaymentAccountId?: string }) {
  await Promise.all([
    syncCashBalances(supabase, userId, options),
    syncCreditBalances(supabase, userId),
  ]);
}

async function upsertCreditCard(
  supabase: Db,
  userId: string,
  accountId: string,
  input: AccountInput,
  usedOverride?: number,
) {
  const used = Math.max(0, usedOverride ?? Number(input.used_amount ?? 0));
  const limit = Math.max(0, Number(input.credit_limit ?? 0));
  const payload = {
    user_id: userId,
    account_id: accountId,
    name: input.name,
    bank_name: input.bank_name || null,
    color: input.color,
    credit_limit: limit,
    available_limit: Math.max(0, limit - used),
    closing_day: Number(input.closing_day),
    due_day: Number(input.due_day),
    card_last_four: extractCardLastFour(input.card_number),
  };

  const { data: existing } = await supabase
    .from("credit_cards")
    .select("id")
    .eq("account_id", accountId)
    .eq("user_id", userId)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await supabase.from("credit_cards").update(payload).eq("id", existing.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await supabase.from("credit_cards").insert(payload);
  if (error) throw new Error(error.message);
}

export async function writeCreateCategory(
  supabase: Db,
  userId: string,
  input: CategoryInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = categorySchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const { data, error } = await supabase
      .from("categories")
      .insert({
        user_id: userId,
        name: parsed.data.name,
        type: parsed.data.type,
        color: parsed.data.color,
        icon: parsed.data.icon ?? null,
        monthly_limit: parsed.data.monthly_limit ?? null,
        parent_id: parsed.data.parent_id ?? null,
      })
      .select("*")
      .single();
    if (error) return { error: error.message };
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao criar categoria" };
  }
}

export async function writeUpdateCategory(
  supabase: Db,
  userId: string,
  id: string,
  input: CategoryInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = categorySchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const { data, error } = await supabase
      .from("categories")
      .update({
        name: parsed.data.name,
        type: parsed.data.type,
        color: parsed.data.color,
        icon: parsed.data.icon ?? null,
        monthly_limit: parsed.data.monthly_limit ?? null,
        parent_id: parsed.data.parent_id ?? null,
      })
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) return { error: error.message };
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao atualizar categoria" };
  }
}

export async function writeDeleteCategory(
  supabase: Db,
  userId: string,
  id: string,
): Promise<WriteResult> {
  try {
    const { error } = await supabase.from("categories").delete().eq("id", id).eq("user_id", userId);
    if (error) return { error: error.message };
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao excluir categoria" };
  }
}

export async function writeCreateAccount(
  supabase: Db,
  userId: string,
  input: AccountInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = accountSchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const values = parsed.data;
    const isCredit = values.type === "credit";
    const balance = isCredit ? 0 : Number(values.initial_balance ?? 0);
    const { data, error } = await supabase
      .from("accounts")
      .insert({
        user_id: userId,
        name: values.name,
        bank_name: values.bank_name || null,
        icon: values.icon || null,
        type: values.type,
        color: values.color,
        currency: values.currency,
        initial_balance: balance,
        current_balance: balance,
        is_active: values.is_active,
      })
      .select("*")
      .single();
    if (error) return { error: error.message };

    if (isCredit) {
      try {
        await upsertCreditCard(supabase, userId, data.id, { ...values, used_amount: 0 }, 0);
      } catch (cardError) {
        await supabase.from("accounts").delete().eq("id", data.id);
        return { error: cardError instanceof Error ? cardError.message : "Erro ao salvar dados do cartão" };
      }
    }
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao criar conta" };
  }
}

export async function writeUpdateAccount(
  supabase: Db,
  userId: string,
  id: string,
  input: AccountInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = accountSchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const values = parsed.data;

    const { data: current, error: currentError } = await supabase
      .from("accounts")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .single();
    if (currentError || !current) return { error: "Conta não encontrada" };

    const isCredit = values.type === "credit";
    const nextInitial = isCredit ? Number(current.initial_balance) : Number(values.initial_balance ?? 0);
    const nextBalance = isCredit
      ? Number(current.current_balance)
      : Number(current.current_balance) + (nextInitial - Number(current.initial_balance));

    const { data, error } = await supabase
      .from("accounts")
      .update({
        name: values.name,
        bank_name: values.bank_name || null,
        icon: values.icon || null,
        type: values.type,
        color: values.color,
        currency: values.currency,
        initial_balance: nextInitial,
        current_balance: nextBalance,
        is_active: values.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) return { error: error.message };

    if (isCredit) {
      await upsertCreditCard(supabase, userId, id, values, Math.max(0, -nextBalance));
    } else if (current.type === "credit") {
      await supabase.from("credit_cards").delete().eq("account_id", id).eq("user_id", userId);
    }
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao atualizar conta" };
  }
}

export async function writeDeleteAccount(
  supabase: Db,
  userId: string,
  id: string,
): Promise<WriteResult> {
  try {
    const { count } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("account_id", id)
      .eq("user_id", userId);
    if ((count ?? 0) > 0) {
      return { error: "Esta conta tem transações. Remova ou mova as transações antes de excluir." };
    }
    await supabase.from("credit_cards").delete().eq("account_id", id).eq("user_id", userId);
    const { error } = await supabase.from("accounts").delete().eq("id", id).eq("user_id", userId);
    if (error) return { error: error.message };
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao excluir conta" };
  }
}

export async function writeCreateTransaction(
  supabase: Db,
  userId: string,
  input: TransactionInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = transactionSchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const values = parsed.data;
    const isRecurring = values.recurrence === "fixed";
    const isInstallment = values.recurrence === "installment";
    const installmentCount = isInstallment ? Number(values.installment_count) : null;
    const baseDescription = values.description?.trim() || null;

    if (isInstallment && installmentCount) {
      const parcelAmounts = splitAmount(values.amount, installmentCount);
      const rows = Array.from({ length: installmentCount }, (_, index) => {
        const installmentNumber = index + 1;
        const date = addMonthsISO(values.date, index);
        const isPaid = installmentNumber === 1 ? values.is_paid : false;
        return {
          user_id: userId,
          type: values.type,
          amount: parcelAmounts[index],
          account_id: values.account_id,
          category_id: values.category_id || null,
          date,
          payment_date: isPaid ? (values.payment_date || date) : null,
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

      const { data, error } = await supabase.from("transactions").insert(rows).select("*");
      if (error) return { error: error.message };
      const first = data?.[0];
      if (first?.is_paid) {
        await adjustAccountBalance(supabase, userId, values.account_id, signedAmount(values.type, Number(first.amount)));
      }
      if (first && data) {
        await supabase.from("transaction_installments").insert(
          rows.map((row, index) => ({
            transaction_id: data[index].id,
            user_id: userId,
            installment_number: row.installment_current!,
            amount: row.amount,
            due_date: row.date,
            is_paid: row.is_paid,
            paid_at: row.is_paid ? new Date().toISOString() : null,
          })),
        );
      }
      await syncAll(supabase, userId);
      return { success: true, data: first as Record<string, unknown> };
    }

    const { data, error } = await supabase
      .from("transactions")
      .insert({
        user_id: userId,
        type: values.type,
        amount: values.amount,
        account_id: values.account_id,
        category_id: values.category_id || null,
        date: values.date,
        payment_date: values.is_paid
          ? values.payment_date || values.date
          : null,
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
      await adjustAccountBalance(supabase, userId, values.account_id, signedAmount(values.type, values.amount));
    }
    await syncAll(supabase, userId);
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao criar lançamento" };
  }
}

export async function writeUpdateTransaction(
  supabase: Db,
  userId: string,
  id: string,
  input: TransactionInput,
): Promise<WriteResult<Record<string, unknown>>> {
  try {
    const parsed = transactionSchema.safeParse({
      ...input,
      recurrence: input.recurrence === "installment" ? "once" : input.recurrence ?? "once",
      installment_count: null,
      installment_current: null,
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    const values = parsed.data;

    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .single();
    if (currentError || !current) return { error: "Lançamento não encontrado" };
    if (current.type === "transfer") return { error: "Transferências não podem ser editadas por aqui" };

    if (current.is_paid) {
      await adjustAccountBalance(
        supabase,
        userId,
        current.account_id,
        -signedAmount(current.type as "income" | "expense", Number(current.amount)),
      );
    }

    const { data, error } = await supabase
      .from("transactions")
      .update({
        type: values.type,
        amount: values.amount,
        account_id: values.account_id,
        category_id: values.category_id || null,
        date: values.date,
        description: values.description?.trim() || null,
        notes: values.notes || null,
        payment_method: values.payment_method || null,
        is_paid: values.is_paid,
        is_recurring: values.recurrence === "fixed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single();

    if (error) {
      if (current.is_paid) {
        await adjustAccountBalance(
          supabase,
          userId,
          current.account_id,
          signedAmount(current.type as "income" | "expense", Number(current.amount)),
        );
      }
      return { error: error.message };
    }

    if (values.is_paid) {
      await adjustAccountBalance(supabase, userId, values.account_id, signedAmount(values.type, values.amount));
    }
    await syncAll(supabase, userId);
    return { success: true, data: data as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao atualizar lançamento" };
  }
}

export async function writeDeleteTransaction(
  supabase: Db,
  userId: string,
  id: string,
): Promise<WriteResult> {
  try {
    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .single();
    if (currentError || !current) return { error: "Lançamento não encontrado" };

    const { error } = await supabase.from("transactions").delete().eq("id", id).eq("user_id", userId);
    if (error) return { error: error.message };

    if (current.is_paid && current.type !== "transfer") {
      await adjustAccountBalance(
        supabase,
        userId,
        current.account_id,
        -signedAmount(current.type as "income" | "expense", Number(current.amount)),
      );
    }
    await syncAll(supabase, userId);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao excluir lançamento" };
  }
}

export async function writePayCreditCardInvoice(
  supabase: Db,
  userId: string,
  input: {
    creditAccountId: string;
    paymentAccountId: string;
    cycleStartISO: string;
    cycleEndISO: string;
  },
): Promise<WriteResult<{ amount: number; count: number }>> {
  try {
    const [creditRes, paymentRes] = await Promise.all([
      supabase.from("accounts").select("id, name, type").eq("id", input.creditAccountId).eq("user_id", userId).single(),
      supabase.from("accounts").select("id, name, type").eq("id", input.paymentAccountId).eq("user_id", userId).single(),
    ]);
    if (creditRes.error || !creditRes.data || creditRes.data.type !== "credit") {
      return { error: "Cartão de crédito não encontrado" };
    }
    if (paymentRes.error || !paymentRes.data || paymentRes.data.type === "credit") {
      return { error: "Selecione uma conta (não cartão) para pagar a fatura" };
    }

    const { data: openExpenses, error: txError } = await supabase
      .from("transactions")
      .select("id, amount")
      .eq("user_id", userId)
      .eq("account_id", input.creditAccountId)
      .eq("type", "expense")
      .eq("is_paid", false)
      .gte("date", input.cycleStartISO)
      .lte("date", input.cycleEndISO);
    if (txError) return { error: txError.message };

    const expenses = openExpenses ?? [];
    if (expenses.length === 0) return { error: "Nenhuma despesa em aberto nesta fatura." };

    const amount = expenses.reduce((sum, tx) => sum + Number(tx.amount), 0);
    const { error: markError } = await supabase
      .from("transactions")
      .update({ is_paid: true, updated_at: new Date().toISOString() })
      .in("id", expenses.map((tx) => tx.id))
      .eq("user_id", userId);
    if (markError) return { error: markError.message };

    await syncAll(supabase, userId, { creditPaymentAccountId: input.paymentAccountId });
    return { success: true, data: { amount, count: expenses.length } };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Erro ao pagar a fatura" };
  }
}
