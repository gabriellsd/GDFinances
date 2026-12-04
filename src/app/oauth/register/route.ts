import { NextRequest, NextResponse } from "next/server";
import { oauthAdmin, randomToken, isSafeRedirectUri, normalizeRedirectUri, OAUTH_SUPPORTED_SCOPES } from "@/lib/oauth-server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const name = typeof body.client_name === "string" ? body.client_name.trim().slice(0, 120) : "";
    const rawRedirects: unknown[] = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const redirects: string[] = [];
    for (const item of rawRedirects) {
      if (typeof item !== "string" || item.length > 2048) continue;
      redirects.push(normalizeRedirectUri(item));
    }
    if (
      !name ||
      redirects.length < 1 ||
      redirects.length > 20 ||
      !redirects.every((uri: string) => isSafeRedirectUri(uri))
    ) {
      return NextResponse.json({ error: "invalid_client_metadata" }, { status: 400 });
    }
    if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== "none") {
      return NextResponse.json({ error: "invalid_client_metadata" }, { status: 400 });
    }

    const clientId = `gdf_client_${randomToken(24)}`;
    const admin = oauthAdmin();
    const { error } = await admin.from("oauth_clients").insert({
      client_id: clientId,
      client_name: name,
      client_uri: typeof body.client_uri === "string" ? body.client_uri : null,
      redirect_uris: redirects,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: OAUTH_SUPPORTED_SCOPES.join(" "),
      client_metadata: { registration_source: "dynamic" },
    });
    if (error) {
      console.error("OAuth DCR insert failed", {
        code: error.code || "unknown",
        message: (error.message || "").slice(0, 160),
      });
      return NextResponse.json(
        {
          error: "server_error",
          error_description:
            error.code === "42P01"
              ? "oauth_clients_table_missing_run_migration"
              : error.code === "42501"
                ? "oauth_clients_permission_denied_check_service_role"
                : "oauth_clients_insert_failed",
        },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      {
        client_id: clientId,
        client_name: name,
        redirect_uris: redirects,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: OAUTH_SUPPORTED_SCOPES.join(" "),
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("OAuth DCR unexpected failure", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message.slice(0, 200) : "Unknown error",
    });
    const message = error instanceof Error ? error.message : "";
    const description = message.includes("SUPABASE_SERVICE_ROLE_KEY")
      ? "missing_supabase_service_role_key"
      : message.includes("OAuth indisponível")
        ? "oauth_admin_not_configured"
        : "unexpected_dcr_failure";
    return NextResponse.json(
      { error: "server_error", error_description: description },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}