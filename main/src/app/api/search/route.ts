import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  isTimeoutError,
  jsonError,
  retryAfterHeaders,
  upstreamErrorStatus,
} from "../_lib/http";

const SKETCHFAB_SEARCH_URL = "https://api.sketchfab.com/v3/search";
const MAX_QUERY_LENGTH = 100;

interface SketchfabTag {
  name?: unknown;
  slug?: unknown;
}

interface SketchfabThumbnail {
  url?: unknown;
  width?: unknown;
  size?: unknown;
}

interface SketchfabModel {
  uid?: unknown;
  name?: unknown;
  description?: unknown;
  thumbnails?: {
    images?: unknown;
  };
  downloadable?: unknown;
  isDownloadable?: unknown;
  tags?: unknown;
}

interface NormalizedModel {
  uid: string;
  name: string;
  description?: string;
  thumbnail?: string;
  tags: string[];
  downloadable: boolean;
}

function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((tag) => {
    if (typeof tag === "string" && tag.trim()) return [tag.trim()];
    if (!tag || typeof tag !== "object") return [];

    const candidate = tag as SketchfabTag;
    if (typeof candidate.name === "string" && candidate.name.trim()) {
      return [candidate.name.trim()];
    }
    if (typeof candidate.slug === "string" && candidate.slug.trim()) {
      return [candidate.slug.trim()];
    }
    return [];
  });
}

function getThumbnail(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;

  const images = value
    .filter(
      (image): image is SketchfabThumbnail =>
        Boolean(image) && typeof image === "object",
    )
    .filter((image) => typeof image.url === "string");

  const preferred =
    images.find(
      (image) => typeof image.width === "number" && image.width >= 512,
    ) ?? images[0];

  return typeof preferred?.url === "string" ? preferred.url : undefined;
}

function normalizeModel(model: SketchfabModel): NormalizedModel | null {
  if (typeof model.uid !== "string" || typeof model.name !== "string") {
    return null;
  }

  const downloadable =
    model.downloadable === true || model.isDownloadable === true;
  if (!downloadable) return null;

  return {
    uid: model.uid,
    name: model.name,
    ...(typeof model.description === "string"
      ? { description: model.description }
      : {}),
    ...(getThumbnail(model.thumbnails?.images)
      ? { thumbnail: getThumbnail(model.thumbnails?.images) }
      : {}),
    tags: normalizeTags(model.tags),
    downloadable,
  };
}

// Score: 3 = exact, 2 = starts with, 1 = exact tag, 0 = fallback.
function scoreModel(model: NormalizedModel, keyword: string): number {
  const name = model.name.toLowerCase();
  if (name === keyword) return 3;
  if (name.startsWith(keyword)) return 2;
  if (model.tags.some((tag) => tag.toLowerCase() === keyword)) return 1;
  return 0;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";

  if (!query) {
    return jsonError("Query parameter is required", 400, {
      code: "INVALID_QUERY",
    });
  }
  if (query.length > MAX_QUERY_LENGTH) {
    return jsonError(
      `Query must be ${MAX_QUERY_LENGTH} characters or fewer`,
      400,
      { code: "INVALID_QUERY" },
    );
  }

  const searchUrl = new URL(SKETCHFAB_SEARCH_URL);
  searchUrl.searchParams.set("type", "models");
  searchUrl.searchParams.set("q", query);
  searchUrl.searchParams.set("downloadable", "true");
  searchUrl.searchParams.set("staffpicked", "false");
  searchUrl.searchParams.set("sort_by", "-relevance");
  searchUrl.searchParams.set("count", "10");
  searchUrl.searchParams.set("max_face_count", "100000");
  searchUrl.searchParams.set("min_face_count", "100");
  searchUrl.searchParams.set("available_archive_type", "glb");

  try {
    const response = await fetch(searchUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
    });

    if (!response.ok) {
      const status = upstreamErrorStatus(response.status);
      return jsonError(
        status === 404
          ? "No Sketchfab models found"
          : "Sketchfab search is temporarily unavailable",
        status,
        {
          code: "SKETCHFAB_UPSTREAM_ERROR",
          headers: retryAfterHeaders(response),
        },
      );
    }

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") {
      return jsonError("Sketchfab returned an invalid response", 502, {
        code: "INVALID_UPSTREAM_RESPONSE",
      });
    }

    const results = (payload as { results?: unknown }).results;
    if (!Array.isArray(results)) {
      return jsonError("Sketchfab returned an invalid response", 502, {
        code: "INVALID_UPSTREAM_RESPONSE",
      });
    }

    const downloadableModels = results
      .filter(
        (model): model is SketchfabModel =>
          Boolean(model) && typeof model === "object",
      )
      .map(normalizeModel)
      .filter((model): model is NormalizedModel => model !== null);

    if (!downloadableModels.length) {
      return jsonError("No downloadable models found for this search", 404, {
        code: "NO_MODELS_FOUND",
      });
    }

    const keyword = query.toLowerCase();
    const scored = downloadableModels
      .map((model) => ({ model, score: scoreModel(model, keyword) }))
      .sort((left, right) => right.score - left.score);

    const topScore = scored[0].score;
    const bestMatches = scored
      .filter(({ score }) => score === topScore)
      .map(({ model }) => model);
    const selectedModel =
      bestMatches.find((model) => model.thumbnail) ?? bestMatches[0];

    return NextResponse.json(
      {
        ...selectedModel,
        bestMatches: bestMatches.map(({ uid, name, thumbnail }) => ({
          uid,
          name,
          thumbnail,
        })),
        matchType: topScore,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=300",
        },
      },
    );
  } catch (error: unknown) {
    if (isTimeoutError(error)) {
      return jsonError("Sketchfab search timed out", 504, {
        code: "SKETCHFAB_TIMEOUT",
      });
    }
    return jsonError("Sketchfab search is temporarily unavailable", 502, {
      code: "SKETCHFAB_NETWORK_ERROR",
    });
  }
}
