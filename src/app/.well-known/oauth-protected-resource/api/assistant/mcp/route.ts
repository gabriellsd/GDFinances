import { NextResponse } from "next/server";
import { protectedResourceMetadata } from "@/lib/oauth-server";

export const dynamic = "force-dynamic";

/** RFC 9728 path-aware protected resource metadata for /api/assistant/mcp */
export async function GET() {
  try {
    return NextResponse.json(protectedResourceMetadata(), {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return NextResponse.json({ error: "OAuth não configurado." }, { status: 503 });
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
    },
  });
}
