const DOCUMENT_MASK =
  /^(•••\.\d{3}\.\d{3}-••|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})$/i;
const BANK_TAIL =
  /\b(ag[eê]ncia|conta|banco|ispb|nu pagamentos|bco |caixa economica|ita[uú] unibanco)\b/i;
const REDUNDANT_SUFFIX = /\s*\((transfer[eê]ncia\s+(enviada|recebida)|pix)\)\s*$/i;

/** Mostra só o essencial da descrição bancária, sem CPF, CNPJ, agência e conta. */
export function shortenTransactionDescription(
  description: string | null | undefined
) {
  const raw = (description ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";

  const withoutSuffix = raw.replace(REDUNDANT_SUFFIX, "").trim();
  const parts = withoutSuffix
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length <= 1) return withoutSuffix;

  const kept: string[] = [parts[0]];
  for (const part of parts.slice(1)) {
    if (DOCUMENT_MASK.test(part)) break;
    if (BANK_TAIL.test(part)) break;
    if (/\(\d{3,4}\)/.test(part)) break;
    if (/^Ag[eê]ncia:/i.test(part)) break;
    if (/^Conta:/i.test(part)) break;
    kept.push(part.replace(/\s+\d{11}$/, "").trim());
    if (kept.length >= 2) break;
  }

  return kept.filter(Boolean).join(" - ").slice(0, 180);
}
