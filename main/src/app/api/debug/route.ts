import { NextResponse } from "next/server";
import { jsonError } from "../_lib/http";

export async function GET() {
  const apiKey = process.env.SKETCHFAB_API_KEY?.trim();

  if (!apiKey) {
    return jsonError("Sketchfab downloads are not configured", 503, {
      code: "SKETCHFAB_NOT_CONFIGURED",
    });
  }

  return NextResponse.json(
    {
      status: "ok",
      service: "sketchfab",
      configured: true,
      message: "Sketchfab download credentials are configured",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
