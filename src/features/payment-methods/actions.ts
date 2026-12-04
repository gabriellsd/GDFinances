"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  paymentMethodSchema,
  type PaymentMethodInput,
} from "@/lib/validations/finance";
import {
  DEFAULT_PAYMENT_METHODS,
  type PaymentMethodRecord,
} from "@/lib/payment-methods";
import type { ActionResult } from "@/features/accounts/actions";

export type PaymentMethodListItem = PaymentMethodRecord & {
  transaction_count: number;
};

async function ensureDefaultPaymentMethods(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string
) {
  const { data: existing, error } = await supabase
    .from("payment_methods")
    .select("slug")
    .eq("user_id", userId);

  if (error) throw new Error(error.message);

  const have = new Set((existing ?? []).map((row) => row.slug));
  const missing = DEFAULT_PAYMENT_METHODS.filter((item) => !have.has(item.slug));
  if (missing.length === 0) return;

  const { error: insertError } = await supabase.from("payment_methods").insert(
    missing.map((item) => ({
      user_id: userId,
      slug: item.slug,
      name: item.name,
      color: item.color,
      is_system: true,
      sort_order: item.sort_order,
    }))
  );

  if (insertError) throw new Error(insertError.message);
}

export async function listPaymentMethods(): Promise<PaymentMethodListItem[]> {
  const { supabase, user } = await requireUser();
  await ensureDefaultPaymentMethods(supabase, user.id);

  const [{ data, error }, { data: counts, error: countError }] =
    await Promise.all([
      supabase
        .from("payment_methods")
        .select("*")
        .eq("user_id", user.id)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("transactions")
        .select("payment_method")
        .eq("user_id", user.id)
        .not("payment_method", "is", null),
    ]);

  if (error) throw new Error(error.message);
  if (countError) throw new Error(countError.message);

  const countMap = new Map<string, number>();
  for (const row of counts ?? []) {
    const slug = row.payment_method as string | null;
    if (!slug) continue;
    countMap.set(slug, (countMap.get(slug) ?? 0) + 1);
  }

  return (data ?? []).map((row) => ({
    ...(row as PaymentMethodRecord),
    transaction_count: countMap.get(row.slug) ?? 0,
  }));
}

function slugifyName(name: string) {
  const base = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base || "forma";
}

export async function createPaymentMethod(
  input: PaymentMethodInput
): Promise<ActionResult<PaymentMethodRecord>> {
  try {
    const parsed = paymentMethodSchema.safeParse(input);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const { supabase, user } = await requireUser();
    await ensureDefaultPaymentMethods(supabase, user.id);

    let slug = slugifyName(parsed.data.name);
    const { data: existing } = await supabase
      .from("payment_methods")
      .select("slug")
      .eq("user_id", user.id)
      .like("slug", `${slug}%`);

    const taken = new Set((existing ?? []).map((row) => row.slug));
    if (taken.has(slug)) {
      let i = 2;
      while (taken.has(`${slug}-${i}`)) i += 1;
      slug = `${slug}-${i}`;
    }

    const { data: maxSort } = await supabase
      .from("payment_methods")
      .select("sort_order")
      .eq("user_id", user.id)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data, error } = await supabase
      .from("payment_methods")
      .insert({
        user_id: user.id,
        slug,
        name: parsed.data.name.trim(),
        color: parsed.data.color,
        is_system: false,
        sort_order: (maxSort?.sort_order ?? 10) + 1,
      })
      .select("*")
      .single();

    if (error) return { error: error.message };

    revalidatePath("/payment-methods");
    revalidatePath("/transactions");
    return { success: true, data: data as PaymentMethodRecord };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao criar forma de pagamento",
    };
  }
}

export async function updatePaymentMethod(
  id: string,
  input: PaymentMethodInput
): Promise<ActionResult<PaymentMethodRecord>> {
  try {
    const parsed = paymentMethodSchema.safeParse(input);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
    }

    const { supabase, user } = await requireUser();
    const { data, error } = await supabase
      .from("payment_methods")
      .update({
        name: parsed.data.name.trim(),
        color: parsed.data.color,
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error) return { error: error.message };

    revalidatePath("/payment-methods");
    revalidatePath("/transactions");
    return { success: true, data: data as PaymentMethodRecord };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao atualizar forma de pagamento",
    };
  }
}

export async function deletePaymentMethod(
  id: string
): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const { data: method, error: findError } = await supabase
      .from("payment_methods")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (findError || !method) {
      return { error: findError?.message ?? "Forma não encontrada" };
    }
    if (method.is_system) {
      return { error: "Formas padrão não podem ser excluídas" };
    }

    const { count } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("payment_method", method.slug);

    if ((count ?? 0) > 0) {
      return {
        error: "Há lançamentos usando esta forma. Altere-os antes de excluir.",
      };
    }

    const { error } = await supabase
      .from("payment_methods")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("is_system", false);

    if (error) return { error: error.message };

    revalidatePath("/payment-methods");
    revalidatePath("/transactions");
    return { success: true };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Erro ao excluir forma de pagamento",
    };
  }
}
