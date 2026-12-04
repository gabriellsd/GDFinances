import type { PaymentMethod } from "@/types";

const DOCUMENT_MASK =
  /^(•••\.\d{3}\.\d{3}-••|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11,14})$/i;
// Evita \\b após acentos (em JS, "ú" não é \\w → "Itaú" falhava).
const BANK_TAIL =
  /(banco|bco\b|ispb|nu pagamentos|caixa economica|ita[uú]|bradesco|santander|stone|mercado pago|sicredi|sicoob|pagseguro|pagbank|99pay)/i;
const BANKISH =
  /\b(banco|bco|s\.?\s*a\.?|ltda|pagamentos|ip|caixa|sicredi|sicoob|bradesco|santander|ita[uú]|nubank|stone|pagseguro|pagbank|mercado pago|99pay|xp)\b/i;
const KNOWN_SHORT_BANK =
  /^(nubank|ita[uú]|caixa|bradesco|santander|stone|mercado pago|sicredi|sicoob|pagbank|99pay|xp|banco do brasil)$/i;
const REDUNDANT_SUFFIX = /\s*\((transfer[eê]ncia\s+(enviada|recebida)|pix)\)\s*$/i;
const PAYMENT_IN_TEXT =
  /\b(pelo\s+pix|via\s+pix|com\s+pix|no\s+pix|pelo\s+d[eé]bito|via\s+d[eé]bito|pelo\s+cr[eé]dito|via\s+cr[eé]dito|pelo\s+boleto|via\s+ted|via\s+doc)\b/gi;
/** Prefixo de extrato que é forma/tipo, não descrição útil. */
const ACTION_LABEL =
  /^(transfer[eê]ncia\s+(enviada|recebida)|compra\s+no\s+(d[eé]bito|cr[eé]dito)|pagamento(\s+de\s+boleto)?|pix(\s+(enviado|recebido|no\s+cr[eé]dito|no\s+d[eé]bito))?)$/i;
const INSTALLMENT_SUFFIX = /\s*\(\d+\s*\/\s*\d+\)\s*$/;
const RECEIVED_HINT = /\brecebida\b/i;

export type ParsedTransactionDescription = {
  label: string;
  contact: string | null;
  bank: string | null;
};

export function isPaymentActionLabel(label: string | null | undefined) {
  return ACTION_LABEL.test((label ?? "").trim());
}

function normalizeKey(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Nome curto do banco a partir do trecho do MEMO do OFX. */
export function prettyBankName(rawBank: string | null | undefined) {
  if (!rawBank) return null;
  const cleaned = rawBank
    .split(/\s+Ag[eê]ncia:/i)[0]
    .replace(/\s*\(\d{3,4}\)\s*/g, " ")
    .replace(/\s*-\s*IP\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;

  const key = normalizeKey(cleaned);
  const aliases: Array<[RegExp, string]> = [
    [/nu pagamentos|nubank/, "Nubank"],
    [/itau/, "Itaú"],
    [/caixa/, "Caixa"],
    [/bradesco/, "Bradesco"],
    [/santander/, "Santander"],
    [/banco do brasil|bco do brasil/, "Banco do Brasil"],
    [/stone/, "Stone"],
    [/mercado pago/, "Mercado Pago"],
    [/sicredi/, "Sicredi"],
    [/sicoob/, "Sicoob"],
    [/banco xp|\bxp\b/, "XP"],
    [/99pay/, "99Pay"],
    [/pagseguro|pagbank/, "PagBank"],
  ];
  for (const [re, name] of aliases) {
    if (re.test(key)) return name;
  }
  return cleaned.slice(0, 40);
}

function looksLikeBankPart(part: string) {
  const trimmed = part.trim();
  return (
    KNOWN_SHORT_BANK.test(trimmed) ||
    BANK_TAIL.test(trimmed) ||
    BANKISH.test(trimmed) ||
    /\(\d{3,4}\)/.test(trimmed) ||
    /^Ag[eê]ncia:/i.test(trimmed) ||
    /^Conta:/i.test(trimmed)
  );
}

export type CounterpartyBankDetails = {
  bank: string;
  bankFull: string | null;
  compe: string | null;
  agency: string | null;
  account: string | null;
  document: string | null;
};

const IMPORT_NOTE_PREFIX = "Importado do extrato";

/** Extrai banco/agência/conta/documento do MEMO completo do extrato. */
export function extractCounterpartyBankDetails(
  description: string | null | undefined
): CounterpartyBankDetails | null {
  const raw = (description ?? "").replace(/\s+/g, " ").trim();
  if (!raw || !RECEIVED_HINT.test(raw)) return null;

  const parts = raw
    .replace(REDUNDANT_SUFFIX, "")
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  let document: string | null = null;
  let bankStart = -1;

  for (let index = 1; index < parts.length; index += 1) {
    const part = parts[index];
    if (DOCUMENT_MASK.test(part)) {
      document = document ?? part;
      if (bankStart < 0) bankStart = index + 1;
      continue;
    }
    if (bankStart < 0 && looksLikeBankPart(part)) {
      bankStart = index;
    }
  }

  const bankPart =
    bankStart >= 0 && bankStart < parts.length
      ? parts.slice(bankStart).join(" - ")
      : null;

  if (!bankPart || !looksLikeBankPart(bankPart)) return null;

  const compe = bankPart.match(/\((\d{3,4})\)/)?.[1] ?? null;
  const agency =
    bankPart.match(/Ag[eê]ncia:\s*([0-9.\-]+)/i)?.[1] ?? null;
  const account =
    bankPart.match(/Conta:\s*([0-9.\-]+)/i)?.[1] ?? null;
  const bankFull =
    bankPart
      .split(/\s+Ag[eê]ncia:/i)[0]
      .replace(/\s*\(\d{3,4}\)\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim() || null;
  const bank = prettyBankName(bankPart);
  if (!bank) return null;

  return {
    bank,
    bankFull,
    compe,
    agency,
    account,
    document,
  };
}

/** Extrai só o nome curto do banco da contraparte. */
export function extractCounterpartyBank(
  description: string | null | undefined
) {
  return (
    extractCounterpartyBankDetails(description)?.bank ??
    splitTransactionDescription(description).bank
  );
}

/** Monta notes do import com os dados bancários disponíveis. */
export function formatBankImportNotes(
  details: CounterpartyBankDetails | null | undefined
) {
  if (!details) return IMPORT_NOTE_PREFIX;
  const lines = [IMPORT_NOTE_PREFIX, `Banco: ${details.bankFull || details.bank}`];
  if (details.compe) lines.push(`Código: ${details.compe}`);
  if (details.agency) lines.push(`Agência: ${details.agency}`);
  if (details.account) lines.push(`Conta: ${details.account}`);
  if (details.document) lines.push(`Documento: ${details.document}`);
  return lines.join("\n");
}

/** Lê os dados bancários salvos em notes (ou fallback do nome na descrição). */
export function parseCounterpartyBankNotes(
  notes: string | null | undefined,
  description?: string | null
): CounterpartyBankDetails | null {
  const text = String(notes ?? "").trim();
  if (text.startsWith(IMPORT_NOTE_PREFIX) && text.includes("\n")) {
    const pick = (label: string) => {
      const match = text.match(
        new RegExp(`^${label}:\\s*(.+)$`, "im")
      );
      return match?.[1]?.trim() || null;
    };
    const bankFull = pick("Banco");
    const compe = pick("Código");
    const agency = pick("Agência");
    const account = pick("Conta");
    const document = pick("Documento");
    const bank = prettyBankName(bankFull) || bankFull;
    if (bank) {
      return { bank, bankFull, compe, agency, account, document };
    }
  }

  const fromDescription = extractCounterpartyBank(description);
  if (!fromDescription) return null;
  return {
    bank: fromDescription,
    bankFull: null,
    compe: null,
    agency: null,
    account: null,
    document: null,
  };
}

/** Remove sufixo de parcela `(2/4)` / `parcela 2/4` do texto. */
export function stripInstallmentSuffix(description: string | null | undefined) {
  if (!description) return "";
  return description
    .replace(/\s*\(\d+\s*\/\s*\d+\)\s*$/i, "")
    .replace(/\s*-\s*parcela\s+\d+\s*\/\s*\d+/gi, "")
    .trim();
}

/** Separa a descrição da instituição/pessoa/banco. */
export function splitTransactionDescription(
  description: string | null | undefined
): ParsedTransactionDescription {
  const raw = (description ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return { label: "", contact: null, bank: null };

  const withoutSuffix = raw.replace(REDUNDANT_SUFFIX, "").trim();
  const parts = withoutSuffix
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { label: "", contact: null, bank: null };
  }

  const label =
    stripInstallmentSuffix(
      parts[0]
        .replace(PAYMENT_IN_TEXT, " ")
        .replace(/\s+/g, " ")
        .trim() || withoutSuffix
    ) || withoutSuffix;

  if (parts.length === 1) {
    return { label, contact: null, bank: null };
  }

  let contact: string | null = null;
  let bank: string | null = null;
  for (const part of parts.slice(1)) {
    if (DOCUMENT_MASK.test(part)) continue;
    if (/^Ag[eê]ncia:/i.test(part) || /^Conta:/i.test(part)) continue;
    if (looksLikeBankPart(part)) {
      bank = bank ?? prettyBankName(part);
      continue;
    }
    if (!contact) {
      contact =
        stripInstallmentSuffix(part.replace(/\s+\d{11}$/, "").trim()) || null;
    }
  }

  // Descrição já salva como "Nome - Itaú"
  if (!bank && contact && looksLikeBankPart(contact)) {
    bank = prettyBankName(contact);
    contact = null;
  }

  return { label, contact, bank };
}

/** Título amigável na lista: pessoa/estabelecimento (sem banco). */
export function transactionDisplayTitle(
  description: string | null | undefined
) {
  const { label, contact, bank } = splitTransactionDescription(description);
  // "Transferência enviada - Mercado Pago" → título = Mercado Pago (não o rótulo genérico).
  if (contact && (!label || isPaymentActionLabel(label))) return contact;
  if (isPaymentActionLabel(label) && bank && !contact) return bank;
  return label || contact || bank || "";
}

/** Banco da contraparte guardado na descrição (recebidos). */
export function transactionCounterpartyBank(
  description: string | null | undefined
) {
  return splitTransactionDescription(description).bank;
}

/** Junta nome + banco para persistir em recebidos. */
export function composeDescriptionWithBank(
  name: string | null | undefined,
  bank: string | null | undefined
) {
  const core = (name ?? "").replace(/\s+/g, " ").trim();
  const bankName = prettyBankName(bank) || (bank ?? "").trim() || null;
  if (!core) return bankName ?? "";
  if (
    bankName &&
    !normalizeKey(core).includes(normalizeKey(bankName))
  ) {
    return `${core} - ${bankName}`.slice(0, 180);
  }
  return core.slice(0, 180);
}

export type ShortenDescriptionOptions = {
  /** Mantém o banco da contraparte (recebidos). */
  keepBank?: boolean;
};

/** Versão limpa para guardar/importar. */
export function shortenTransactionDescription(
  description: string | null | undefined,
  options?: ShortenDescriptionOptions
) {
  const raw = (description ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const suffix = raw.match(INSTALLMENT_SUFFIX)?.[0] ?? "";
  const keepBank = Boolean(options?.keepBank) || RECEIVED_HINT.test(raw);
  const { label, contact, bank: splitBank } = splitTransactionDescription(raw);
  const bank = keepBank
    ? extractCounterpartyBank(raw) || splitBank
    : null;
  // Em despesa, instituição tipo Mercado Pago ainda serve de título se o rótulo for genérico.
  const titleBank = bank || splitBank;

  let core =
    contact && (!label || isPaymentActionLabel(label))
      ? contact
      : isPaymentActionLabel(label) && !contact && titleBank
        ? titleBank
        : [label, contact].filter(Boolean).join(" - ");
  if (!core) core = raw.replace(INSTALLMENT_SUFFIX, "").trim();
  // Evita persistir só o rótulo genérico quando há contraparte/banco útil.
  if (isPaymentActionLabel(core) && (contact || titleBank)) {
    core = contact || titleBank || core;
  }

  if (bank && !normalizeKey(core).includes(normalizeKey(bank))) {
    core = `${core} - ${bank}`;
  }

  if (suffix && !INSTALLMENT_SUFFIX.test(core)) {
    core = `${core}${suffix}`;
  }
  return core.slice(0, 180);
}

function normalizePaymentText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extrai a forma de pagamento embutida na descrição do extrato. */
export function inferPaymentMethodFromDescription(
  description: string | null | undefined
): PaymentMethod | null {
  const text = normalizePaymentText(description ?? "");
  if (!text) return null;
  // Débito/crédito antes de PIX: "compra no débito" não pode virar PIX.
  if (/\bdebito\b/.test(text)) return "debit";
  if (/\bcredito\b/.test(text) && !/\bpix\b/.test(text)) return "credit";
  // Pix no crédito/débito do cartão: forma = crédito/débito.
  if (/\bpix\s+no\s+credito\b/.test(text)) return "credit";
  if (/\bpix\s+no\s+debito\b/.test(text)) return "debit";
  if (/\bpix\b/.test(text)) return "pix";
  if (/\btransferencia\b/.test(text)) return "pix";
  if (/\bboleto\b/.test(text)) return "boleto";
  if (/\bted\b/.test(text)) return "ted";
  if (/\bdoc\b/.test(text)) return "doc";
  if (/\bdinheiro\b|\bcash\b/.test(text)) return "cash";
  return null;
}
