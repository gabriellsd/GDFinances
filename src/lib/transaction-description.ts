import type { PaymentMethod } from "@/types";

const DOCUMENT_MASK =
  /^(•••\.\d{3}\.\d{3}-••|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})$/i;
const BANK_TAIL =
  /\b(ag[eê]ncia|conta|banco|ispb|nu pagamentos|bco |caixa economica|ita[uú] unibanco)\b/i;
const REDUNDANT_SUFFIX = /\s*\((transfer[eê]ncia\s+(enviada|recebida)|pix)\)\s*$/i;
const PAYMENT_IN_TEXT =
  /\b(pelo\s+pix|via\s+pix|com\s+pix|no\s+pix|pelo\s+d[eé]bito|via\s+d[eé]bito|pelo\s+cr[eé]dito|via\s+cr[eé]dito|pelo\s+boleto|via\s+ted|via\s+doc)\b/gi;
const SENT_ACTION = /\b(enviada|enviado|pagamento|compra|sa[ií]da)\b/i;
const RECEIVED_ACTION = /\b(recebida|recebido|dep[oó]sito|entrada)\b/i;

export type ParsedTransactionDescription = {
  label: string;
  contact: string | null;
  contactRole: "destinatario" | "remetente" | null;
};

/** Separa a descrição da pessoa (destinatário/remetente). */
export function splitTransactionDescription(
  description: string | null | undefined
): ParsedTransactionDescription {
  const raw = (description ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return { label: "", contact: null, contactRole: null };

  const withoutSuffix = raw.replace(REDUNDANT_SUFFIX, "").trim();
  const parts = withoutSuffix
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { label: "", contact: null, contactRole: null };
  }

  const label =
    parts[0]
      .replace(PAYMENT_IN_TEXT, " ")
      .replace(/\s+/g, " ")
      .trim() || withoutSuffix;

  if (parts.length === 1) {
    return { label, contact: null, contactRole: contactRoleFor(label) };
  }

  let contact: string | null = null;
  for (const part of parts.slice(1)) {
    if (DOCUMENT_MASK.test(part)) break;
    if (BANK_TAIL.test(part)) break;
    if (/\(\d{3,4}\)/.test(part)) break;
    if (/^Ag[eê]ncia:/i.test(part)) break;
    if (/^Conta:/i.test(part)) break;
    contact = part.replace(/\s+\d{11}$/, "").trim() || null;
    break;
  }

  return {
    label,
    contact,
    contactRole: contact ? contactRoleFor(label) : null,
  };
}

/** Versão limpa para guardar/importar: ação + contato, sem dados bancários. */
export function shortenTransactionDescription(
  description: string | null | undefined
) {
  const { label, contact } = splitTransactionDescription(description);
  return [label, contact].filter(Boolean).join(" - ").slice(0, 180);
}

/** Extrai a forma de pagamento embutida na descrição do extrato. */
export function inferPaymentMethodFromDescription(
  description: string | null | undefined
): PaymentMethod | null {
  const text = (description ?? "").toLowerCase();
  if (!text) return null;
  if (/\bpix\b/.test(text)) return "pix";
  if (/\bboleto\b/.test(text)) return "boleto";
  if (/\bted\b/.test(text)) return "ted";
  if (/\bdoc\b/.test(text)) return "doc";
  if (/\bd[eé]bito\b/.test(text)) return "debit";
  if (/\bcr[eé]dito\b/.test(text)) return "credit";
  if (/\bdinheiro\b|\bcash\b/.test(text)) return "cash";
  return null;
}

function contactRoleFor(label: string): "destinatario" | "remetente" | null {
  if (RECEIVED_ACTION.test(label)) return "remetente";
  if (SENT_ACTION.test(label)) return "destinatario";
  if (/^transfer/i.test(label)) return "destinatario";
  return null;
}
