import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  isTimeoutError,
  jsonError,
  retryAfterHeaders,
  SKETCHFAB_UID_PATTERN,
  upstreamErrorStatus,
} from "../_lib/http";

const SKETCHFAB_MODELS_URL = "https://api.sketchfab.com/v3/models";

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export async function GET(request: NextRequest) {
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

  try {
    const response = await fetch(
      `${SKETCHFAB_MODELS_URL}/${encodeURIComponent(uid)}`,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const status = upstreamErrorStatus(response.status);
      return jsonError(
        status === 404
          ? "Sketchfab model not found"
          : "Sketchfab model service is temporarily unavailable",
        status,
        {
          code: "SKETCHFAB_UPSTREAM_ERROR",
          headers: retryAfterHeaders(response),
        },
      );
    }

    const payload: unknown = await response.json();
    const model = objectValue(payload);
    if (!model || typeof model.uid !== "string" || typeof model.name !== "string") {
      return jsonError("Sketchfab returned an invalid response", 502, {
        code: "INVALID_UPSTREAM_RESPONSE",
      });
    }

    const user = objectValue(model.user);
    const license = objectValue(model.license);

    return NextResponse.json(
      {
        uid: model.uid,
        name: model.name,
        description: stringValue(model.description),
        embedUrl: stringValue(model.embedUrl),
        viewerUrl: stringValue(model.viewerUrl),
        thumbnails: model.thumbnails,
        isDownloadable: booleanValue(model.isDownloadable) ?? false,
        archives: objectValue(model.archives) ?? {},
        user: user
          ? {
              uid: stringValue(user.uid),
              username: stringValue(user.username),
              displayName: stringValue(user.displayName),
              profileUrl: stringValue(user.profileUrl),
            }
          : undefined,
        license: license
          ? {
              uid: stringValue(license.uid),
              label: stringValue(license.label),
              fullName: stringValue(license.fullName),
              requirements: stringValue(license.requirements),
              url: stringValue(license.url),
            }
          : undefined,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=300",
        },
      },
    );
  } catch (error: unknown) {
    if (isTimeoutError(error)) {
      return jsonError("Sketchfab model request timed out", 504, {
        code: "SKETCHFAB_TIMEOUT",
      });
    }
    return jsonError(
      "Sketchfab model service is temporarily unavailable",
      502,
      { code: "SKETCHFAB_NETWORK_ERROR" },
    );
  }
}
