import { NextResponse } from "next/server";
import { oauthIssuer, OAUTH_SUPPORTED_SCOPES } from "@/lib/oauth-server";
export const dynamic = "force-dynamic";
export async function GET() {
  const issuer = oauthIssuer();
  return NextResponse.json({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    // ChatGPT CIMD: none+PKCE; Basic com secret vazio; private_key_jwt com assertion.
    token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "private_key_jwt"],
    token_endpoint_auth_signing_alg_values_supported: ["RS256"],
    scopes_supported: [...OAUTH_SUPPORTED_SCOPES],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    // Não incluir "resource" aqui — não faz parte do RFC 8414 e pode quebrar o parser do ChatGPT.
  }, { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
}