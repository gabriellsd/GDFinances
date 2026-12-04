import { paymentMethodColors, paymentMethodLabels } from "@/lib/labels";
import type { PaymentMethod } from "@/types";

export type PaymentMethodRecord = {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  color: string;
  is_system: boolean;
  sort_order: number;
  created_at: string;
};

export const DEFAULT_PAYMENT_METHODS: Array<{
  slug: PaymentMethod;
  name: string;
  color: string;
  sort_order: number;
}> = [
  { slug: "pix", name: "PIX", color: paymentMethodColors.pix, sort_order: 1 },
  {
    slug: "debit",
    name: "Débito",
    color: paymentMethodColors.debit,
    sort_order: 2,
  },
  {
    slug: "credit",
    name: "Crédito",
    color: paymentMethodColors.credit,
    sort_order: 3,
  },
  {
    slug: "cash",
    name: "Dinheiro",
    color: paymentMethodColors.cash,
    sort_order: 4,
  },
  {
    slug: "boleto",
    name: "Boleto",
    color: paymentMethodColors.boleto,
    sort_order: 5,
  },
  { slug: "ted", name: "TED", color: paymentMethodColors.ted, sort_order: 6 },
  { slug: "doc", name: "DOC", color: paymentMethodColors.doc, sort_order: 7 },
];

export function getPaymentMethodLabel(
  slug: string | null | undefined,
  catalog?: Array<{ slug: string; name: string }> | null
) {
  if (!slug) return "";
  const fromCatalog = catalog?.find((item) => item.slug === slug)?.name;
  if (fromCatalog) return fromCatalog;
  return (
    paymentMethodLabels[slug as PaymentMethod] ??
    slug.charAt(0).toUpperCase() + slug.slice(1)
  );
}

export function getPaymentMethodColor(
  slug: string | null | undefined,
  catalog?: Array<{ slug: string; color: string }> | null
) {
  if (!slug) return "#94a3b8";
  const fromCatalog = catalog?.find((item) => item.slug === slug)?.color;
  if (fromCatalog) return fromCatalog;
  return paymentMethodColors[slug as PaymentMethod] ?? "#94a3b8";
}
