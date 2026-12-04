export type CategoryRef = {
  id: string;
  name: string;
  type: "income" | "expense";
};

export type CategorizedExample = {
  description: string | null;
  category_id: string | null;
  type: string;
};

/**
 * Banco de regras para auto-categorização.
 * A 1ª regra que casar vence — ordene do mais específico ao mais genérico.
 */
const KEYWORD_RULES: Array<{
  category: string;
  type: "income" | "expense";
  keywords: string[];
}> = [
  // —— Assinaturas / software / streaming / telecom ——
  {
    category: "Assinaturas",
    type: "expense",
    keywords: [
      "netflix",
      "spotify",
      "disney",
      "hbo",
      "prime video",
      "amazon prime",
      "youtube",
      "apple.com/bill",
      "apple com bill",
      "icloud",
      "google one",
      "microsoft",
      "office 365",
      "adobe",
      "openai",
      "chatgpt",
      "cursor",
      "ai powered ide",
      "github",
      "nuuvem",
      "steam",
      "playstation",
      "ebn playstation",
      "xbox",
      "twitch",
      "deezer",
      "paramount",
      "globoplay",
      "patreon",
      "eneba",
      "assinatura",
    ],
  },
  // —— Internet / fibra / telecom ——
  {
    category: "Internet",
    type: "expense",
    keywords: [
      "internet",
      "fibra",
      "vivo fibra",
      "claro residencial",
      "net virtua",
      "oi fibra",
      "dbug",
      "dbug servicos",
      "dbug serviços",
      "banda larga",
      "tim s a",
      "tim brasil",
      "tim live",
      "tim celular",
      "tim ",
      "vivo easy",
      "claro flex",
    ],
  },
  // —— Eletrônicos ——
  {
    category: "Eletrônicos",
    type: "expense",
    keywords: [
      "iphone",
      "ipad",
      "macbook",
      "samsung",
      "xiaomi",
      "motorola",
      "eletro",
      "electrolux",
      "jkeletretronicos",
      "jk eletro",
      "magazine luiza",
      "magalu",
      "americanas",
      "casas bahia",
      "ponto frio",
      "kabum",
      "pichau",
      "terabyte",
    ],
  },
  // —— Compras / marketplaces ——
  {
    category: "Compras",
    type: "expense",
    keywords: [
      "shopee",
      "mercadolivre",
      "mercado livre",
      "amazon",
      "havan",
      "panini",
      "mapaeldorado",
      "mapa eldorado",
      "shein",
      "aliexpress",
      "magazine",
      "centauro",
      "nike",
      "adidas",
    ],
  },
  // —— Material de construção ——
  {
    category: "Material de construção",
    type: "expense",
    keywords: [
      "tintas",
      "construcao",
      "construção",
      "madeira",
      "cortina",
      "casadecor",
      "comforthome",
      "engerama",
      "nichele",
      "material de construcao",
      "material de construção",
      "leroy",
      "telhanorte",
      "sodimac",
      "cassol",
      "c&c",
      "ciment",
      "ferragem",
      "hidraulica",
      "hidráulica",
      "eletrica",
      "elétrica",
    ],
  },
  // —— Moradia / casa / contas ——
  {
    category: "Moradia",
    type: "expense",
    keywords: [
      "aluguel",
      "condominio",
      "condomínio",
      "energia",
      "copel",
      "enel",
      "cemig",
      "light ",
      "sanepar",
      "sabesp",
      "agua",
      "água",
      "gas natural",
      "gás",
    ],
  },
  // —— Mercado ——
  {
    category: "Mercado",
    type: "expense",
    keywords: [
      "mercado",
      "supermercado",
      "hipermercado",
      "atacadao",
      "atacadão",
      "carrefour",
      "assai",
      "assaí",
      "extra ",
      "pao de acucar",
      "pão de açúcar",
      "hortifruti",
      "ifood*mercado",
      "compras ifood",
      "zefood",
      "max campo largo",
      "condor",
      "muffato",
      "festval",
      "bodegao",
    ],
  },
  // —— Transporte ——
  {
    category: "Transporte",
    type: "expense",
    keywords: [
      "uber",
      "99app",
      "99 pop",
      "99pay",
      "cabify",
      "indrive",
      "estacionamento",
      "sem parar",
      "veloe",
      "conectcar",
      "shell box",
      "posto",
      "ipiranga",
      "combustivel",
      "combustível",
      "pedagio",
      "pedágio",
      "metro",
      "metrô",
      "onibus",
      "ônibus",
      "nupay",
    ],
  },
  // —— Restaurante / delivery ——
  {
    category: "Restaurante",
    type: "expense",
    keywords: [
      "ifood",
      "rappi",
      "uber eats",
      "restaurante",
      "lanchonete",
      "mcdonald",
      "burger king",
      "subway",
      "pizza",
      "pizzaria",
      "hamburgueiro",
      "hamburguer",
      "hambúrguer",
      "padaria",
      "panificadora",
      "acai",
      "açaí",
      "sorvete",
      "doceria",
      "churrascaria",
      "outback",
      "madero",
      "spoleto",
      "china in box",
      "giraffas",
      "kfc",
      "popeyes",
      "habibs",
      "habib's",
      "delivery",
    ],
  },
  // —— Café / bebidas ——
  {
    category: "Café",
    type: "expense",
    keywords: [
      "starbucks",
      "coffee",
      "cafeteria",
      "cafe ",
      "café ",
      "padoca",
      "beans",
    ],
  },
  // —— Vestuário ——
  {
    category: "Vestuário",
    type: "expense",
    keywords: [
      "renner",
      "riachuelo",
      "c&a",
      "cea ",
      "zara",
      "hering",
      "marisa",
      "loja de roupa",
      "calcados",
      "calçados",
      "sapato",
      "tenis ",
      "tênis ",
    ],
  },
  // —— Pets ——
  {
    category: "Pets",
    type: "expense",
    keywords: [
      "petshop",
      "pet shop",
      "petz",
      "cobasi",
      "veterinar",
      "racao",
      "ração",
      "banho e tosa",
    ],
  },
  // —— Viagem ——
  {
    category: "Viagem",
    type: "expense",
    keywords: [
      "hotel",
      "airbnb",
      "booking",
      "decolar",
      "maxmilhas",
      "passagem",
      "latam",
      "gol linhas",
      "azul linhas",
      "cias aereas",
      "hospedagem",
    ],
  },
  // —— Presentes ——
  {
    category: "Presentes",
    type: "expense",
    keywords: ["presente", "floricultura", "gift card"],
  },
  // —— Serviços ——
  {
    category: "Serviços",
    type: "expense",
    keywords: [
      "manutencao",
      "manutenção",
      "conserto",
      "assistencia tecnica",
      "assistência técnica",
      "limpeza",
      "diarista",
      "encanador",
      "eletricista",
      "chaveiro",
    ],
  },
  // —— Impostos ——
  {
    category: "Impostos",
    type: "expense",
    keywords: [
      "darf",
      "das ",
      "gps inss",
      "iptu",
      "ipva",
      "irpf",
      "receita federal",
    ],
  },
  // —— Doações ——
  {
    category: "Doações",
    type: "expense",
    keywords: ["doacao", "doação", "ongs", "igreja", "dizimo", "dízimo"],
  },
  // —— Esportes ——
  {
    category: "Esportes",
    type: "expense",
    keywords: [
      "academia",
      "smart fit",
      "bluefit",
      "crossfit",
      "personal trainer",
      "esporte",
    ],
  },
  // —— Seguros ——
  {
    category: "Seguros",
    type: "expense",
    keywords: [
      "seguro",
      "porto seguro",
      "sulamerica",
      "sulamérica",
      "bradesco seguros",
    ],
  },
  // —— Lazer ——
  {
    category: "Lazer",
    type: "expense",
    keywords: [
      "cinema",
      "ingresso",
      "bar ",
      "pub ",
      "show ",
      "teatro",
      "steam games",
      "livepix",
      "live pix",
      "parque",
      "diversao",
      "diversão",
    ],
  },
  // —— Saúde ——
  {
    category: "Saúde",
    type: "expense",
    keywords: [
      "farmacia",
      "farmácia",
      "drogaria",
      "drogasil",
      "raia",
      "pacheco",
      "hospital",
      "clinica",
      "clínica",
      "laboratorio",
      "laboratório",
      "unimed",
      "amil",
      "dentista",
      "odonto",
      "psicolog",
    ],
  },
  // —— Educação ——
  {
    category: "Educação",
    type: "expense",
    keywords: [
      "escola",
      "faculdade",
      "universidade",
      "mensalidade",
      "udemy",
      "alura",
      "curso",
      "colégio",
      "colegio",
    ],
  },
  // —— Estética ——
  {
    category: "Estética",
    type: "expense",
    keywords: [
      "salao",
      "salão",
      "barbearia",
      "manicure",
      "pedicure",
      "spa ",
      "estetica",
      "estética",
      "beleza",
      "eros garcia",
    ],
  },
  // —— Tarifas / impostos bancários ——
  {
    category: "Tarifas",
    type: "expense",
    keywords: [
      "iof",
      "imposto",
      "tarifa",
      "anuidade",
      "juros de mora",
      "multa",
      "cetip",
    ],
  },
  // —— Empréstimos ——
  {
    category: "Empréstimos",
    type: "expense",
    keywords: [
      "emprestimo",
      "empréstimo",
      "resgate de emprestimo",
      "resgate de empréstimo",
      "credito pessoal",
      "crédito pessoal",
      "financiamento",
    ],
  },
  // —— Investimentos (despesa: aplicação) ——
  {
    category: "Investimentos",
    type: "expense",
    keywords: [
      "aplicacao rdb",
      "aplicação rdb",
      "aplicacao",
      "aplicação",
      "toro investimentos",
      "aporte",
      "tesouro direto",
      "compra de cotas",
    ],
  },
  // —— Transferências enviadas (genérico, depois das regras específicas) ——
  {
    category: "Transferências",
    type: "expense",
    keywords: [
      "transferencia enviada",
      "transferência enviada",
      "pix no credito",
      "pix no crédito",
      "pix enviado",
    ],
  },
  // —— Receitas ——
  {
    category: "Salário",
    type: "income",
    keywords: ["salario", "salário", "folha de pagamento", "proventos"],
  },
  {
    category: "Freelance",
    type: "income",
    keywords: [
      "freelance",
      "honorario",
      "honorário",
      "prestacao de servico",
      "prestação de serviço",
    ],
  },
  {
    category: "Investimentos",
    type: "income",
    keywords: [
      "rendimento",
      "dividendos",
      "juros",
      "tesouro",
      "resgate rdb",
      "resgate",
      "corretora",
    ],
  },
  {
    category: "Transferências",
    type: "income",
    keywords: [
      "transferencia recebida",
      "transferência recebida",
      "pix recebido",
    ],
  },
];

export function normalizeCategoryKey(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s*-\s*parcela\s+\d+\s*\/\s*\d+/gi, " ")
    .replace(/\b\d+\s*\/\s*\d+\b/g, " ")
    .replace(/[^a-z0-9\s*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function merchantFingerprint(normalized: string) {
  const stop = new Set([
    "compra",
    "debito",
    "credito",
    "pix",
    "transferencia",
    "enviada",
    "recebida",
    "pagamento",
    "pagto",
    "no",
    "na",
    "de",
    "do",
    "da",
    "em",
    "pelo",
    "pela",
    "parcelamento",
  ]);
  const tokens = normalized
    .split(" ")
    .filter(
      (token) => token.length > 2 && !/^\d+$/.test(token) && !stop.has(token)
    );
  return tokens.slice(0, 3).join(" ");
}

/** Exemplos mais recentes primeiro: a 1ª ocorrência vence. */
export function buildCategoryHistory(
  examples: CategorizedExample[]
): Map<string, string> {
  const map = new Map<string, string>();

  for (const example of examples) {
    if (!example.category_id || !example.description) continue;
    const type = example.type === "income" ? "income" : "expense";
    const normalized = normalizeCategoryKey(example.description);
    if (!normalized) continue;

    const fullKey = `${type}|${normalized}`;
    if (!map.has(fullKey)) map.set(fullKey, example.category_id);

    const fingerprint = merchantFingerprint(normalized);
    if (fingerprint.length >= 4) {
      const fpKey = `${type}|fp:${fingerprint}`;
      if (!map.has(fpKey)) map.set(fpKey, example.category_id);
    }
  }

  return map;
}

export function resolveCategoryId(
  description: string,
  type: "income" | "expense",
  categories: CategoryRef[],
  history: Map<string, string>
): string | null {
  const normalized = normalizeCategoryKey(description);
  if (!normalized) return null;

  const typedCategories = categories.filter((category) => category.type === type);
  const validIds = new Set(typedCategories.map((category) => category.id));

  const fromHistory =
    history.get(`${type}|${normalized}`) ??
    (() => {
      const fingerprint = merchantFingerprint(normalized);
      return fingerprint.length >= 4
        ? history.get(`${type}|fp:${fingerprint}`)
        : undefined;
    })();

  if (fromHistory && validIds.has(fromHistory)) return fromHistory;

  const byName = new Map(
    typedCategories.map((category) => [
      normalizeCategoryKey(category.name),
      category.id,
    ])
  );

  for (const rule of KEYWORD_RULES) {
    if (rule.type !== type) continue;
    const categoryId = byName.get(normalizeCategoryKey(rule.category));
    if (!categoryId) continue;
    const hit = rule.keywords.some((keyword) =>
      normalized.includes(normalizeCategoryKey(keyword))
    );
    if (hit) return categoryId;
  }

  // Fallback: Outras despesas / Outras receitas
  const fallbackName =
    type === "income" ? "outras receitas" : "outras despesas";
  return byName.get(fallbackName) ?? null;
}
