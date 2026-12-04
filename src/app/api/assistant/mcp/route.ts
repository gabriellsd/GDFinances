import { NextRequest, NextResponse } from "next/server";
import { getAssistantContext, hasWriteScope, type AssistantContext } from "@/lib/assistant-api";
import { oauthIssuer, OAUTH_SCOPE, OAUTH_WRITE_SCOPE } from "@/lib/oauth-server";
import {
  writeCreateAccount,
  writeCreateCategory,
  writeCreateTransaction,
  writeDeleteAccount,
  writeDeleteCategory,
  writeDeleteTransaction,
  writePayCreditCardInvoice,
  writeUpdateAccount,
  writeUpdateCategory,
  writeUpdateTransaction,
} from "@/lib/finance-writes";
import { GET as getSummary } from "../summary/route";
import { GET as getTransactions } from "../transactions/route";
import { GET as getResources } from "../resources/route";
import { GET as getAnalytics } from "../analytics/route";

export const dynamic = "force-dynamic";

const resourceTools = [
  ["list_financial_categories", "Lista categorias de receitas e despesas.", "categories", ["type"]],
  ["list_financial_accounts", "Lista contas bancárias, carteiras e saldos.", "accounts", ["active"]],
  ["list_credit_cards", "Lista cartões, limites, fechamento e vencimento.", "credit_cards", []],
  ["list_credit_card_bills", "Lista faturas de cartão, valores, vencimentos e pagamentos.", "credit_card_bills", ["from", "to"]],
  ["list_financial_installments", "Lista parcelas, vencimentos e situação de pagamento.", "installments", ["from", "to", "status"]],
  ["list_financial_budgets", "Lista orçamentos por categoria e mês.", "budgets", ["from", "to"]],
  ["list_financial_goals", "Lista metas financeiras e progresso acumulado.", "goals", []],
  ["list_financial_subscriptions", "Lista assinaturas, valores e datas de cobrança.", "subscriptions", ["active"]],
  ["list_financial_investments", "Lista investimentos e valores cadastrados.", "investments", []],
  ["list_financial_loans", "Lista empréstimos tomados ou concedidos e saldo devedor.", "loans", ["type"]],
  ["list_financial_transfers", "Lista transferências entre contas.", "transfers", ["from", "to"]],
  ["list_financial_tags", "Lista etiquetas usadas nos lançamentos.", "tags", []],
  ["list_credit_card_transactions", "Lista compras vinculadas a cartões e faturas.", "credit_card_transactions", ["from", "to"]],
  ["list_goal_contributions", "Lista aportes realizados em metas.", "goal_contributions", ["from", "to"]],
  ["list_investment_movements", "Lista compras, vendas, dividendos e rendimentos de investimentos.", "investment_movements", ["from", "to", "type"]],
] as const;


const analyticsTools = [
  ["get_monthly_cashflow", "Analisa receitas, despesas, valores pagos, pendências e saldo projetado por período.", "cashflow", ["from", "to"]],
  ["get_spending_by_category", "Agrupa receitas e despesas por categoria e mostra onde o dinheiro está sendo gasto.", "category", ["from", "to"]],
  ["get_recurring_expenses", "Lista despesas recorrentes no período.", "recurring", ["from", "to"]],
  ["get_upcoming_payments", "Lista despesas pendentes com vencimento no período.", "upcoming", ["from", "to"]],
  ["get_credit_card_overview", "Mostra cartões e faturas no período, com limites e vencimentos.", "cards", ["from", "to"]],
  ["get_financial_health", "Consolida saldos, investimentos, metas, dívidas, receitas e despesas para avaliar a saúde financeira.", "health", ["from", "to"]],
] as const;

const transactionInputProperties = {
  type: { type: "string", enum: ["income", "expense"], description: "Tipo do lançamento." },
  amount: { type: "number", description: "Valor positivo." },
  account_id: { type: "string", description: "UUID da conta ou cartão." },
  category_id: { type: "string", description: "UUID da categoria (opcional)." },
  date: { type: "string", description: "Data AAAA-MM-DD." },
  description: { type: "string", description: "Descrição (opcional)." },
  notes: { type: "string", description: "Observações (opcional)." },
  payment_method: { type: "string", enum: ["pix", "debit", "credit", "cash", "boleto", "ted", "doc"] },
  is_paid: { type: "boolean", description: "Se já foi pago/recebido. No cartão, false = na fatura." },
  recurrence: { type: "string", enum: ["once", "fixed", "installment"], description: "Padrão: once." },
  installment_count: { type: "integer", description: "Parcelas (2-48) quando recurrence=installment." },
} as const;

const categoryInputProperties = {
  name: { type: "string", description: "Nome da categoria." },
  type: { type: "string", enum: ["income", "expense"] },
  color: { type: "string", description: "Cor hex, ex. #22C55E." },
  monthly_limit: { type: "number", description: "Limite mensal opcional." },
  icon: { type: "string", description: "Ícone opcional." },
  parent_id: { type: "string", description: "UUID da categoria pai (opcional)." },
} as const;

const accountInputProperties = {
  name: { type: "string", description: "Nome da conta ou cartão." },
  type: { type: "string", enum: ["checking", "savings", "wallet", "cash", "credit", "investment", "international"] },
  color: { type: "string", description: "Cor hex." },
  currency: { type: "string", enum: ["BRL", "USD", "EUR"] },
  bank_name: { type: "string" },
  icon: { type: "string" },
  initial_balance: { type: "number", description: "Saldo inicial (contas não-crédito)." },
  is_active: { type: "boolean" },
  card_number: { type: "string", description: "Número ou últimos dígitos (cartão)." },
  credit_limit: { type: "number", description: "Obrigatório se type=credit." },
  closing_day: { type: "integer", description: "Dia de fechamento 1-31 (crédito)." },
  due_day: { type: "integer", description: "Dia de vencimento 1-31 (crédito)." },
} as const;

const writeTools = [
  {
    name: "create_financial_transaction",
    description: "Cria um lançamento (receita/despesa), inclusive fixo ou parcelado.",
    inputSchema: {
      type: "object",
      properties: transactionInputProperties,
      required: ["type", "amount", "account_id", "date"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "update_financial_transaction",
    description: "Atualiza um lançamento existente pelo id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "UUID do lançamento." }, ...transactionInputProperties },
      required: ["id", "type", "amount", "account_id", "date"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "delete_financial_transaction",
    description: "Exclui um lançamento pelo id e ajusta saldos.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "UUID do lançamento." } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: "create_financial_category",
    description: "Cria uma categoria de receita ou despesa.",
    inputSchema: {
      type: "object",
      properties: categoryInputProperties,
      required: ["name", "type", "color"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "update_financial_category",
    description: "Atualiza uma categoria pelo id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, ...categoryInputProperties },
      required: ["id", "name", "type", "color"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "delete_financial_category",
    description: "Exclui uma categoria pelo id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: "create_financial_account",
    description: "Cria uma conta ou cartão de crédito (type=credit).",
    inputSchema: {
      type: "object",
      properties: accountInputProperties,
      required: ["name", "type", "color", "currency"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "update_financial_account",
    description: "Atualiza uma conta ou cartão pelo id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, ...accountInputProperties },
      required: ["id", "name", "type", "color", "currency"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "delete_financial_account",
    description: "Exclui uma conta sem lançamentos vinculados.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: "pay_credit_card_invoice",
    description: "Marca como pagas as despesas em aberto do cartão no ciclo e debita a conta de pagamento via sync.",
    inputSchema: {
      type: "object",
      properties: {
        credit_account_id: { type: "string", description: "UUID da conta type=credit." },
        payment_account_id: { type: "string", description: "UUID da conta de onde sai o pagamento." },
        cycle_start: { type: "string", description: "Início do ciclo AAAA-MM-DD." },
        cycle_end: { type: "string", description: "Fim do ciclo AAAA-MM-DD." },
      },
      required: ["credit_account_id", "payment_account_id", "cycle_start", "cycle_end"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
] as const;

const tools = [
  {
    name: "get_financial_summary",
    description: "Consulta contas ativas, receitas e despesas do mês atual e lançamentos previstos para o próximo mês.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_financial_transactions",
    description: "Lista lançamentos financeiros com filtros opcionais de data, status e tipo.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Data inicial AAAA-MM-DD." },
        to: { type: "string", description: "Data final AAAA-MM-DD." },
        status: { type: "string", enum: ["paid", "pending"] },
        type: { type: "string", enum: ["income", "expense"] },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  ...analyticsTools.map(([name, description, , filters]) => ({
    name, description,
    inputSchema: { type: "object", properties: Object.fromEntries(filters.map((filter) => [filter, { type: "string", description: "Data AAAA-MM-DD." }])), additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  })),
  ...resourceTools.map(([name, description, resource, filters]) => ({
    name,
    description,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(filters.map((filter) => [
        filter,
        filter === "status" ? { type: "string", enum: ["paid", "pending"] } :
        filter === "type" && resource === "categories" ? { type: "string", enum: ["income", "expense"] } :
        filter === "type" && resource === "loans" ? { type: "string", enum: ["borrowed", "lent"] } :
        filter === "active" ? { type: "boolean" } : { type: "string", description: "Data AAAA-MM-DD." }
      ])),
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  })),
  ...writeTools,
];

function rpc(id: unknown, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result }, {
    headers: { "Cache-Control": "no-store" },
  });
}

function toolResult(data: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function writeDeniedResult(resourceMetadata: string) {
  return {
    content: [{
      type: "text",
      text: JSON.stringify({
        error: "Escopo finance:write necessário. Reconecte o plugin no ChatGPT autorizando escrita.",
        required_scope: OAUTH_WRITE_SCOPE,
      }),
    }],
    isError: true,
    _meta: {
      "mcp/www_authenticate": [
        `Bearer resource_metadata="${resourceMetadata}", scope="${OAUTH_SCOPE} ${OAUTH_WRITE_SCOPE}", error="insufficient_scope", error_description="finance:write required"`,
      ],
    },
  };
}

async function runWriteTool(
  context: AssistantContext,
  name: string,
  args: Record<string, unknown>,
  resourceMetadata: string,
) {
  const isWrite = writeTools.some((tool) => tool.name === name);
  if (!isWrite) return null;
  if (!hasWriteScope(context)) return writeDeniedResult(resourceMetadata);
  const { supabase, user } = context;
  const str = (key: string) => (typeof args[key] === "string" ? args[key] as string : "");
  const num = (key: string) => (typeof args[key] === "number" ? args[key] as number : Number(args[key]));
  const bool = (key: string, fallback: boolean) => (typeof args[key] === "boolean" ? args[key] as boolean : fallback);

  let result;
  switch (name) {
    case "create_financial_transaction":
      result = await writeCreateTransaction(supabase, user.id, {
        type: str("type") as "income" | "expense",
        amount: num("amount"),
        account_id: str("account_id"),
        category_id: str("category_id") || null,
        date: str("date"),
        description: str("description") || null,
        notes: str("notes") || null,
        payment_method: (str("payment_method") || null) as never,
        is_paid: bool("is_paid", true),
        recurrence: (str("recurrence") || "once") as "once" | "fixed" | "installment",
        installment_count: args.installment_count == null ? null : num("installment_count"),
      });
      break;
    case "update_financial_transaction":
      result = await writeUpdateTransaction(supabase, user.id, str("id"), {
        type: str("type") as "income" | "expense",
        amount: num("amount"),
        account_id: str("account_id"),
        category_id: str("category_id") || null,
        date: str("date"),
        description: str("description") || null,
        notes: str("notes") || null,
        payment_method: (str("payment_method") || null) as never,
        is_paid: bool("is_paid", true),
        recurrence: (str("recurrence") || "once") as "once" | "fixed" | "installment",
      });
      break;
    case "delete_financial_transaction":
      result = await writeDeleteTransaction(supabase, user.id, str("id"));
      break;
    case "create_financial_category":
      result = await writeCreateCategory(supabase, user.id, {
        name: str("name"),
        type: str("type") as "income" | "expense",
        color: str("color"),
        monthly_limit: args.monthly_limit == null ? null : num("monthly_limit"),
        icon: str("icon") || null,
        parent_id: str("parent_id") || null,
      });
      break;
    case "update_financial_category":
      result = await writeUpdateCategory(supabase, user.id, str("id"), {
        name: str("name"),
        type: str("type") as "income" | "expense",
        color: str("color"),
        monthly_limit: args.monthly_limit == null ? null : num("monthly_limit"),
        icon: str("icon") || null,
        parent_id: str("parent_id") || null,
      });
      break;
    case "delete_financial_category":
      result = await writeDeleteCategory(supabase, user.id, str("id"));
      break;
    case "create_financial_account":
      result = await writeCreateAccount(supabase, user.id, {
        name: str("name"),
        type: str("type") as never,
        color: str("color"),
        currency: (str("currency") || "BRL") as "BRL" | "USD" | "EUR",
        bank_name: str("bank_name") || null,
        icon: str("icon") || null,
        initial_balance: args.initial_balance == null ? 0 : num("initial_balance"),
        is_active: bool("is_active", true),
        card_number: str("card_number") || null,
        credit_limit: args.credit_limit == null ? null : num("credit_limit"),
        closing_day: args.closing_day == null ? null : num("closing_day"),
        due_day: args.due_day == null ? null : num("due_day"),
      });
      break;
    case "update_financial_account":
      result = await writeUpdateAccount(supabase, user.id, str("id"), {
        name: str("name"),
        type: str("type") as never,
        color: str("color"),
        currency: (str("currency") || "BRL") as "BRL" | "USD" | "EUR",
        bank_name: str("bank_name") || null,
        icon: str("icon") || null,
        initial_balance: args.initial_balance == null ? 0 : num("initial_balance"),
        is_active: bool("is_active", true),
        card_number: str("card_number") || null,
        credit_limit: args.credit_limit == null ? null : num("credit_limit"),
        closing_day: args.closing_day == null ? null : num("closing_day"),
        due_day: args.due_day == null ? null : num("due_day"),
      });
      break;
    case "delete_financial_account":
      result = await writeDeleteAccount(supabase, user.id, str("id"));
      break;
    case "pay_credit_card_invoice":
      result = await writePayCreditCardInvoice(supabase, user.id, {
        creditAccountId: str("credit_account_id"),
        paymentAccountId: str("payment_account_id"),
        cycleStartISO: str("cycle_start"),
        cycleEndISO: str("cycle_end"),
      });
      break;
    default:
      return { content: [{ type: "text", text: "Ferramenta de escrita não encontrada." }], isError: true };
  }

  if (result.error) {
    return { content: [{ type: "text", text: JSON.stringify({ error: result.error }) }], isError: true };
  }
  return toolResult({ success: true, ...(result.data ? { data: result.data } : {}) });
}

export async function POST(request: NextRequest) {
  const context = await getAssistantContext(request);
  if ("response" in context) {
    let resourceMetadata = `${new URL(request.url).origin}/.well-known/oauth-protected-resource/api/assistant/mcp`;
    try {
      resourceMetadata = `${oauthIssuer()}/.well-known/oauth-protected-resource/api/assistant/mcp`;
    } catch {
      // OAUTH_ISSUER may be missing in local preview; fall back to request origin.
    }
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Não autorizado. Faça login via OAuth." } },
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store",
          "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadata}", scope="${OAUTH_SCOPE} ${OAUTH_WRITE_SCOPE}"`,
        },
      },
    );
  }

  let body: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido." } },
      { status: 400 },
    );
  }

  const id = body.id ?? null;
  if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return NextResponse.json(
      { jsonrpc: "2.0", id, error: { code: -32600, message: "Requisição JSON-RPC inválida." } },
      { status: 400 },
    );
  }

  if (body.method.startsWith("notifications/")) return new NextResponse(null, { status: 202 });

  if (body.method === "initialize") {
    return rpc(id, {
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "gdfinances-assistant", version: "1.2.0" },
    });
  }
  if (body.method === "ping") return rpc(id, {});
  if (body.method === "tools/list") return rpc(id, { tools });

  if (body.method === "tools/call") {
    const params = body.params ?? {};
    const name = typeof params.name === "string" ? params.name : "";
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const origin = new URL(request.url).origin;
    const headers = new Headers();
    const authorization = request.headers.get("authorization");
    const apiKey = request.headers.get("x-api-key");
    if (authorization) headers.set("Authorization", authorization);
    if (apiKey) headers.set("X-API-Key", apiKey);

    let resourceMetadata = `${origin}/.well-known/oauth-protected-resource/api/assistant/mcp`;
    try {
      resourceMetadata = `${oauthIssuer()}/.well-known/oauth-protected-resource/api/assistant/mcp`;
    } catch {
      // fall back to request origin
    }
    const writeResult = await runWriteTool(context, name, args, resourceMetadata);
    if (writeResult) return rpc(id, writeResult);

    let response: Response | null = null;
    if (name === "get_financial_summary") {
      response = (await getSummary(new NextRequest(`${origin}/api/assistant/summary`, { headers }))) ?? NextResponse.json({ error: "Falha ao consultar resumo financeiro." }, { status: 500 });
    } else if (name === "list_financial_transactions") {
      const query = new URLSearchParams();
      for (const key of ["from", "to", "status", "type"] as const) {
        const value = args[key];
        if (typeof value === "string" && value.length > 0) query.set(key, value);
      }
      response = (await getTransactions(new NextRequest(`${origin}/api/assistant/transactions?${query.toString()}`, { headers }))) ?? NextResponse.json({ error: "Falha ao consultar lançamentos." }, { status: 500 });
    } else {
      const analyticsTool = analyticsTools.find(([toolName]) => toolName === name);
      if (analyticsTool) {
        const [, , report, filters] = analyticsTool;
        const query = new URLSearchParams({ report });
        for (const key of filters) {
          const value = args[key];
          if (typeof value === "string" && value.length > 0) query.set(key, value);
        }
        response = (await getAnalytics(new NextRequest(`${origin}/api/assistant/analytics?${query.toString()}`, { headers }))) ?? NextResponse.json({ error: "Falha ao gerar análise financeira." }, { status: 500 });
      }
      const resourceTool = resourceTools.find(([toolName]) => toolName === name);
      if (resourceTool) {
        const [, , resource, filters] = resourceTool;
        const query = new URLSearchParams({ resource });
        for (const key of filters) {
          const value = args[key];
          if (typeof value === "string" || typeof value === "boolean") query.set(key, String(value));
        }
        response = (await getResources(new NextRequest(`${origin}/api/assistant/resources?${query.toString()}`, { headers }))) ?? NextResponse.json({ error: "Falha ao consultar recursos financeiros." }, { status: 500 });
      }
    }

    if (!response) return rpc(id, { content: [{ type: "text", text: "Ferramenta não encontrada." }], isError: true });
    const data = await response.json().catch(() => ({ error: "Resposta inválida da API financeira." }));
    if (!response.ok) return rpc(id, { content: [{ type: "text", text: JSON.stringify(data) }], isError: true });
    return rpc(id, toolResult(data));
  }

  return NextResponse.json(
    { jsonrpc: "2.0", id, error: { code: -32601, message: "Método não encontrado." } },
    { status: 404 },
  );
}
