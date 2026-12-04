import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { getSupabaseEnv } from "@/lib/supabase/config";

export const OAUTH_SCOPE = "finance:read";
export const OAUTH_WRITE_SCOPE = "finance:write";
export const OAUTH_OFFLINE_ACCESS_SCOPE = "offline_access";
export const OAUTH_SUPPORTED_SCOPES = [OAUTH_SCOPE, OAUTH_WRITE_SCOPE, OAUTH_OFFLINE_ACCESS_SCOPE] as const;
export const ACCESS_TOKEN_TTL = 600;
export const AUTH_CODE_TTL = 300;
export const REFRESH_TOKEN_TTL = 60 * 60 * 24 * 30;

export function oauthIssuer() {
  const issuer = process.env.OAUTH_ISSUER?.replace(/\/$/, "");
  if (!issuer) throw new Error("OAUTH_ISSUER não configurado.");
  return issuer;
}

export function mcpResource() {
  return `${oauthIssuer()}/api/assistant/mcp`;
}

export function oauthAdmin(): SupabaseClient {
  const env = getSupabaseEnv();
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env || !serviceRole) throw new Error("OAuth indisponível: configure Supabase e SUPABASE_SERVICE_ROLE_KEY no servidor.");
  return createClient(env.url, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function privateKey() {
  const pem = process.env.OAUTH_JWT_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!pem) throw new Error("OAUTH_JWT_PRIVATE_KEY não configurada.");
  return createPrivateKey(pem);
}

function publicKey() {
  const pem = process.env.OAUTH_JWT_PUBLIC_KEY?.replace(/\\n/g, "\n");
  if (!pem) throw new Error("OAUTH_JWT_PUBLIC_KEY não configurada.");
  return createPublicKey(pem);
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function encode(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function issueAccessToken(input: { userId: string; clientId: string; scope: string; resource: string }) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "RS256", typ: "JWT", kid: process.env.OAUTH_JWT_KEY_ID || "gdfinances-2026-1" });
  const payload = encode({
    iss: oauthIssuer(), sub: input.userId, aud: input.resource,
    client_id: input.clientId, scope: input.scope, iat: now,
    exp: now + ACCESS_TOKEN_TTL, jti: randomToken(16),
  });
  const data = `${header}.${payload}`;
  const signature = sign("RSA-SHA256", Buffer.from(data), privateKey()).toString("base64url");
  return `${data}.${signature}`;
}

export function verifyAccessToken(token: string, expectedResource: string) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (header.alg !== "RS256" || header.kid !== (process.env.OAUTH_JWT_KEY_ID || "gdfinances-2026-1")) return null;
    if (!verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), publicKey(), Buffer.from(parts[2], "base64url"))) return null;
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== oauthIssuer() || claims.aud !== expectedResource || !claims.sub || !claims.client_id) return null;
    if (!Number.isInteger(claims.exp) || claims.exp <= now || !Number.isInteger(claims.iat) || claims.iat > now + 60) return null;
    if (typeof claims.scope !== "string" || !claims.scope.split(" ").includes(OAUTH_SCOPE)) return null;
    return claims as { sub: string; client_id: string; scope: string; exp: number; aud: string; iss: string };
  } catch {
    return null;
  }
}

export function publicJwks() {
  const jwk = publicKey().export({ format: "jwk" });
  return {
    keys: [{
      ...jwk, use: "sig", alg: "RS256", kid: process.env.OAUTH_JWT_KEY_ID || "gdfinances-2026-1",
    }],
  };
}

export function isSafeRedirectUri(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  } catch {
    return false;
  }
}

/**
 * Normaliza loopback para localhost.
 * No authorize, 127.0.0.1 no querystring pode não bater com o valor
 * gravado no DCR (JSON body), gerando "Cliente não reconhecido".
 */
export function normalizeRedirectUri(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "[::1]")) {
      const port = url.port ? `:${url.port}` : "";
      return `http://localhost${port}${url.pathname}${url.search}${url.hash}`;
    }
    return value;
  } catch {
    return value;
  }
}

/**
 * Parse HTTP Basic user/password for OAuth token requests.
 * CIMD client_ids are URLs (contain ":"), so we must not split on the first colon.
 * Public clients typically send `base64(client_id:)` with an empty secret.
 */
export function parseBasicAuthCredentials(headerValue: string) {
  const raw = headerValue.trim();
  if (!raw.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = Buffer.from(raw.slice(6).trim(), "base64").toString("utf8");
    if (!decoded) return null;

    let user = decoded;
    let pass = "";
    if (decoded.startsWith("http://") || decoded.startsWith("https://")) {
      const separator = decoded.lastIndexOf(":");
      if (separator > "https://".length) {
        user = decoded.slice(0, separator);
        pass = decoded.slice(separator + 1);
      }
    } else {
      const separator = decoded.indexOf(":");
      if (separator >= 0) {
        user = decoded.slice(0, separator);
        pass = decoded.slice(separator + 1);
      }
    }

    const clientId = decodeURIComponent(user.trim());
    if (!clientId) return null;
    return { clientId, clientSecret: pass };
  } catch {
    return null;
  }
}

/**
 * Resolve client_id for the token endpoint.
 * ChatGPT sometimes sends credentials via HTTP Basic even when the AS
 * advertises token_endpoint_auth_methods_supported: ["none"].
 * Public clients may use Basic with an empty secret (client_id:).
 */
export function resolveTokenClientId(request: Request, formClientId: string) {
  const fromBody = formClientId.trim();
  const header = request.headers.get("authorization");
  if (!header || !header.toLowerCase().startsWith("basic ")) {
    return { clientId: fromBody || null, source: fromBody ? "body" as const : null };
  }

  const basic = parseBasicAuthCredentials(header);
  const fromBasic = basic?.clientId?.trim() || "";
  if (!fromBasic) {
    return { clientId: fromBody || null, source: fromBody ? "body" as const : null };
  }
  if (fromBody && fromBody !== fromBasic) {
    return { clientId: null, source: "mismatch" as const };
  }
  return { clientId: fromBasic, source: fromBody ? "both" as const : "basic" as const };
}

/**
 * Ensure a CIMD (URL) client exists locally so token exchange can proceed.
 * Fetches the ChatGPT client metadata document and upserts redirect URIs.
 */
export async function loadOAuthClient(clientId: string) {
  const admin = oauthAdmin();
  const { data, error } = await admin
    .from("oauth_clients")
    .select("client_id,client_name,redirect_uris,disabled_at,token_endpoint_auth_method,client_metadata")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  if (data && !data.disabled_at) return data;
  if (data?.disabled_at) return null;
  return ensureCimdOAuthClient(clientId);
}

export function clientJwksUri(client: {
  client_id: string;
  client_metadata?: unknown;
}) {
  const meta =
    client.client_metadata && typeof client.client_metadata === "object"
      ? (client.client_metadata as { jwks_uri?: unknown })
      : null;
  if (typeof meta?.jwks_uri === "string" && /^https:\/\//i.test(meta.jwks_uri)) {
    return meta.jwks_uri;
  }
  // Stable ChatGPT CIMD JWKS fallback.
  if (/^https:\/\/chatgpt\.com\//i.test(client.client_id)) {
    return "https://chatgpt.com/oauth/jwks.json";
  }
  return null;
}

function isAllowedCimdAuthMethod(method: string, supported: string[]) {
  return method === "none" || method === "private_key_jwt" || supported.includes("none") || supported.includes("private_key_jwt");
}

export async function ensureCimdOAuthClient(clientId: string) {
  if (!/^https:\/\//i.test(clientId)) return null;

  let metadata: {
    client_name?: string;
    redirect_uris?: unknown;
    jwks_uri?: unknown;
    token_endpoint_auth_method?: string;
    token_endpoint_auth_methods_supported?: unknown;
  };
  try {
    const response = await fetch(clientId, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    metadata = await response.json();
  } catch {
    return null;
  }

  const redirects = Array.isArray(metadata.redirect_uris)
    ? metadata.redirect_uris
        .filter((uri): uri is string => typeof uri === "string" && isSafeRedirectUri(uri))
        .map((uri) => normalizeRedirectUri(uri))
    : [];
  if (redirects.length < 1) return null;

  const methods = Array.isArray(metadata.token_endpoint_auth_methods_supported)
    ? metadata.token_endpoint_auth_methods_supported.map(String)
    : [];
  const preferred =
    typeof metadata.token_endpoint_auth_method === "string"
      ? metadata.token_endpoint_auth_method
      : methods.includes("private_key_jwt")
        ? "private_key_jwt"
        : "none";
  if (!isAllowedCimdAuthMethod(preferred, methods)) return null;

  const jwksUri =
    typeof metadata.jwks_uri === "string" && /^https:\/\//i.test(metadata.jwks_uri)
      ? metadata.jwks_uri
      : null;
  if (preferred === "private_key_jwt" && !jwksUri && !methods.includes("none")) return null;

  const admin = oauthAdmin();
  const clientName =
    typeof metadata.client_name === "string" && metadata.client_name.trim()
      ? metadata.client_name.trim().slice(0, 120)
      : "ChatGPT";

  const authMethod = preferred === "private_key_jwt" ? "private_key_jwt" : "none";

  const { data, error } = await admin
    .from("oauth_clients")
    .upsert(
      {
        client_id: clientId,
        client_name: clientName,
        client_uri: clientId,
        redirect_uris: redirects,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: authMethod,
        scope: OAUTH_SUPPORTED_SCOPES.join(" "),
        disabled_at: null,
        client_metadata: {
          registration_source: "cimd",
          metadata_url: clientId,
          jwks_uri: jwksUri,
          token_endpoint_auth_methods_supported: methods,
        },
      },
      { onConflict: "client_id" },
    )
    .select("client_id,client_name,redirect_uris,disabled_at,token_endpoint_auth_method,client_metadata")
    .maybeSingle();

  if (error) {
    console.error("OAuth CIMD upsert failed", { code: error.code || "unknown" });
    return null;
  }
  return data;
}

type Jwk = {
  kty?: string;
  kid?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
};

async function fetchJwks(jwksUri: string): Promise<Jwk[]> {
  const response = await fetch(jwksUri, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) return [];
  const body = (await response.json()) as { keys?: unknown };
  return Array.isArray(body.keys) ? (body.keys as Jwk[]) : [];
}

function audienceMatches(aud: unknown, accepted: string[]) {
  if (typeof aud === "string") return accepted.includes(aud);
  if (Array.isArray(aud)) return aud.some((value) => typeof value === "string" && accepted.includes(value));
  return false;
}

/**
 * RFC 7523 private_key_jwt — used by ChatGPT CIMD token exchange.
 */
export async function verifyPrivateKeyJwt(input: {
  assertion: string;
  clientId: string;
  jwksUri: string;
  tokenEndpoint: string;
  issuer: string;
}) {
  const parts = input.assertion.split(".");
  if (parts.length !== 3) return { ok: false as const, reason: "malformed_jwt" };

  let header: { alg?: string; kid?: string; typ?: string };
  let claims: {
    iss?: string;
    sub?: string;
    aud?: unknown;
    exp?: number;
    iat?: number;
    nbf?: number;
    jti?: string;
  };
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false as const, reason: "jwt_parse_failed" };
  }

  if (header.alg !== "RS256") return { ok: false as const, reason: "unsupported_alg" };
  if (!header.kid) return { ok: false as const, reason: "missing_kid" };

  let keys: Jwk[];
  try {
    keys = await fetchJwks(input.jwksUri);
  } catch {
    return { ok: false as const, reason: "jwks_fetch_failed" };
  }
  const jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk?.n || !jwk?.e) return { ok: false as const, reason: "jwk_not_found" };

  let validSig = false;
  try {
    const keyObject = createPublicKey({ key: jwk, format: "jwk" });
    validSig = verify(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      keyObject,
      Buffer.from(parts[2], "base64url"),
    );
  } catch {
    return { ok: false as const, reason: "signature_verify_error" };
  }
  if (!validSig) return { ok: false as const, reason: "invalid_signature" };

  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== input.clientId || claims.sub !== input.clientId) {
    return { ok: false as const, reason: "iss_sub_mismatch" };
  }
  const acceptedAud = [input.tokenEndpoint, input.issuer, `${input.issuer}/`];
  if (!audienceMatches(claims.aud, acceptedAud)) {
    return { ok: false as const, reason: "aud_mismatch" };
  }
  if (!Number.isInteger(claims.exp) || (claims.exp as number) <= now) {
    return { ok: false as const, reason: "expired" };
  }
  if (Number.isInteger(claims.nbf) && (claims.nbf as number) > now + 60) {
    return { ok: false as const, reason: "not_yet_valid" };
  }
  if (Number.isInteger(claims.iat) && (claims.iat as number) > now + 60) {
    return { ok: false as const, reason: "iat_in_future" };
  }

  return { ok: true as const };
}

export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [oauthIssuer()],
    bearer_methods_supported: ["header"],
    scopes_supported: [OAUTH_SCOPE, OAUTH_WRITE_SCOPE],
  };
}
