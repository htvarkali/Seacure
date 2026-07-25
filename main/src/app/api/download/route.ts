import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  enforceLocalRateLimit,
  isTimeoutError,
  jsonError,
  rejectCrossSiteRequest,
  retryAfterHeaders,
  SKETCHFAB_UID_PATTERN,
  upstreamErrorStatus,
} from "../_lib/http";

interface DownloadArchive {
  url: string;
  expires?: number;
  size?: number;
}

function normalizeArchive(value: unknown): DownloadArchive | undefined {
  if (!value || typeof value !== "object") return undefined;

  const archive = value as Record<string, unknown>;
  if (typeof archive.url !== "string") return undefined;

  try {
    const url = new URL(archive.url);
    if (url.protocol !== "https:") return undefined;
  } catch {
    return undefined;
  }

  return {
    url: archive.url,
    ...(typeof archive.expires === "number"
      ? { expires: archive.expires }
      : {}),
    ...(typeof archive.size === "number" ? { size: archive.size } : {}),
  };
}

export async function GET(request: NextRequest) {
  const crossSiteResponse = rejectCrossSiteRequest(request);
  if (crossSiteResponse) return crossSiteResponse;

  const rateLimitResponse = enforceLocalRateLimit(request, {
    namespace: "sketchfab-download",
    limit: 30,
    windowMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  const uid = request.nextUrl.searchParams.get("uid")?.trim() ?? "";

  if (!uid) {
    return jsonError("Model UID is required", 400, {
      code: "INVALID_MODEL_UID",
    });
  }
  if (!SKETCHFAB_UID_PATTERN.test(uid)) {
    return jsonError("Model UID is invalid", 400, {
      code: "INVALID_MODEL_UID",
    });
  }

  const apiKey = process.env.SKETCHFAB_API_KEY?.trim();
  if (!apiKey) {
    return jsonError("Sketchfab downloads are not configured", 503, {
      code: "SKETCHFAB_NOT_CONFIGURED",
    });
  }

  try {
    const response = await fetch(
      `https://api.sketchfab.com/v3/models/${encodeURIComponent(uid)}/download`,
      {
        headers: {
          Accept: "application/json",
          Authorization: `Token ${apiKey}`,
        },
        signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const status = upstreamErrorStatus(response.status);
      const message =
        status === 404
          ? "Sketchfab model or download was not found"
          : response.status === 401 || response.status === 403
            ? "Sketchfab rejected the configured download credentials"
            : status === 429
              ? "Sketchfab download rate limit reached"
              : "Sketchfab download service is temporarily unavailable";

      return jsonError(message, status, {
        code: "SKETCHFAB_DOWNLOAD_ERROR",
        headers: retryAfterHeaders(response),
      });
    }

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return jsonError("Sketchfab returned an invalid download response", 502, {
        code: "INVALID_UPSTREAM_RESPONSE",
      });
    }

    const data = payload as Record<string, unknown>;
    const glb = normalizeArchive(data.glb);
    const usdz = normalizeArchive(data.usdz);

    if (!glb) {
      return jsonError(
        "No directly loadable GLB archive is available for this model",
        422,
        { code: "NO_COMPATIBLE_ARCHIVE" },
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          glb,
          ...(usdz ? { usdz } : {}),
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    if (isTimeoutError(error)) {
      return jsonError("Sketchfab download request timed out", 504, {
        code: "SKETCHFAB_TIMEOUT",
      });
    }
    return jsonError(
      "Sketchfab download service is temporarily unavailable",
      502,
      { code: "SKETCHFAB_NETWORK_ERROR" },
    );
  }
}
