import { NextRequest, NextResponse } from "next/server";
import {
  enforceLocalRateLimit,
  isTimeoutError,
  jsonError,
  rejectCrossSiteRequest,
  retryAfterHeaders,
} from "../_lib/http";

const OPENROUTER_CHAT_URL =
  "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_IMAGE_URL = "https://openrouter.ai/api/v1/images";
const DEFAULT_ANALYSIS_MODEL = "google/gemini-2.5-flash";
const DEFAULT_IMAGE_MODEL = "google/gemini-2.5-flash-image";
const ANALYSIS_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 45_000;
const MAX_IMAGE_DATA_URL_LENGTH = 6_000_000;
const MAX_REQUEST_LENGTH = 7_000_000;

class RequestBodyTooLargeError extends Error {}

interface Vector3 {
  x: number;
  y: number;
  z: number;
}

interface MeshSize {
  width: number;
  height: number;
  depth: number;
}

interface MeshAnalysis {
  name: string;
  position: Vector3;
  size: MeshSize;
  vertexCount: number;
  centerPoint: Vector3;
}

interface AnalysisResult {
  name: string;
  description: string;
  category: string;
  confidence: number;
  reasoning: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseVector3(value: unknown): Vector3 | null {
  if (!isRecord(value)) return null;

  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);
  const z = finiteNumber(value.z);
  return x === null || y === null || z === null ? null : { x, y, z };
}

function parseSize(value: unknown): MeshSize | null {
  if (!isRecord(value)) return null;

  const width = finiteNumber(value.width);
  const height = finiteNumber(value.height);
  const depth = finiteNumber(value.depth);
  return width === null || height === null || depth === null
    ? null
    : { width, height, depth };
}

function parseMeshAnalysis(value: unknown): MeshAnalysis | null {
  if (!isRecord(value)) return null;

  const name =
    typeof value.name === "string" ? value.name.trim().slice(0, 200) : "";
  const position = parseVector3(value.position);
  const size = parseSize(value.size);
  const centerPoint = parseVector3(value.centerPoint);
  const vertexCount = finiteNumber(value.vertexCount);

  if (
    !name ||
    !position ||
    !size ||
    !centerPoint ||
    vertexCount === null ||
    vertexCount < 0
  ) {
    return null;
  }

  return { name, position, size, centerPoint, vertexCount };
}

function cleanText(value: unknown, maximumLength: number): string {
  return typeof value === "string"
    ? value.trim().slice(0, maximumLength)
    : "";
}

function isSupportedImageDataUrl(value: string): boolean {
  if (value.length > MAX_IMAGE_DATA_URL_LENGTH) return false;
  const separator = value.indexOf(",");
  if (separator < 0) return false;

  const header = value.slice(0, separator).toLowerCase();
  if (
    ![
      "data:image/jpeg;base64",
      "data:image/jpg;base64",
      "data:image/png;base64",
      "data:image/webp;base64",
    ].includes(header)
  ) {
    return false;
  }

  return /^[a-z0-9+/=\r\n]+$/i.test(value.slice(separator + 1));
}

function isA10Model(modelType: string, searchQuery: string): boolean {
  const identifier = `${modelType} ${searchQuery}`.toLowerCase();
  return ["a-10", "a10", "thunderbolt", "warthog"].some((term) =>
    identifier.includes(term),
  );
}

function safePromptText(value: string): string {
  return value.replace(/[\r\n"]/g, " ");
}

function extractMessageText(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) return "";

  const firstChoice = payload.choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) return "";

  const content = firstChoice.message.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";

  return content
    .flatMap((part) =>
      isRecord(part) && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n")
    .trim();
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const withoutFence = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const candidates = [withoutFence];
  const objectMatch = withoutFence.match(/\{[\s\S]*\}/);
  if (objectMatch && objectMatch[0] !== withoutFence) {
    candidates.push(objectMatch[0]);
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Try the next candidate and then use a text fallback.
    }
  }
  return null;
}

function resultFromAnalysisText(
  text: string,
  meshAnalysis: MeshAnalysis,
): AnalysisResult {
  const parsed = parseJsonObject(text);
  const name = cleanText(parsed?.name, 200) || meshAnalysis.name;
  const description =
    cleanText(parsed?.description, 2_000) ||
    cleanText(text, 2_000) ||
    "The component was analyzed, but no detailed description was returned.";
  const category = cleanText(parsed?.category, 100) || "unknown";
  const rawConfidence = finiteNumber(parsed?.confidence);
  const confidence =
    rawConfidence === null
      ? 0
      : Math.min(100, Math.max(0, rawConfidence));
  const reasoning =
    cleanText(parsed?.reasoning, 2_000) ||
    "Identification was inferred from the supplied geometry and image.";

  return { name, description, category, confidence, reasoning };
}

function extractGeneratedImage(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return null;

  const firstImage = payload.data[0];
  if (!isRecord(firstImage)) return null;

  if (typeof firstImage.b64_json === "string" && firstImage.b64_json) {
    const mediaType =
      typeof firstImage.media_type === "string" &&
      firstImage.media_type.startsWith("image/")
        ? firstImage.media_type
        : "image/png";
    return `data:${mediaType};base64,${firstImage.b64_json}`;
  }

  if (typeof firstImage.url === "string") {
    try {
      const url = new URL(firstImage.url);
      return url.protocol === "https:" ? firstImage.url : null;
    } catch {
      return null;
    }
  }

  return null;
}

function openRouterHeaders(apiKey: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer":
      process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000",
    "X-Title": "Seacure",
  };
}

function analysisUpstreamError(response: Response) {
  if (response.status === 429) {
    return jsonError("AI service rate limit reached", 429, {
      code: "OPENROUTER_RATE_LIMITED",
      headers: retryAfterHeaders(response),
    });
  }
  if (response.status === 401 || response.status === 403) {
    return jsonError("AI service credentials were rejected", 503, {
      code: "OPENROUTER_AUTH_FAILED",
    });
  }
  if (response.status === 408 || response.status === 504) {
    return jsonError("AI analysis timed out", 504, {
      code: "OPENROUTER_TIMEOUT",
    });
  }
  return jsonError("AI analysis service is temporarily unavailable", 502, {
    code: "OPENROUTER_UPSTREAM_ERROR",
  });
}

function a10FallbackResponse() {
  return NextResponse.json(
    {
      name: "A-10 Thunderbolt II Component",
      description:
        "Specialized close air support aircraft featuring twin turbofan engines, a titanium cockpit enclosure, and the GAU-8/A Avenger 30 mm rotary cannon.",
      category: "aircraft",
      confidence: 95,
      reasoning:
        "The A-10 is identified by its distinctive twin-engine configuration and close-air-support airframe.",
      annotatedImage: "/A10.png",
      source: "built-in",
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}

async function readJsonBody(request: NextRequest): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Request body is empty");

  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > MAX_REQUEST_LENGTH) {
      await reader.cancel();
      throw new RequestBodyTooLargeError();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return JSON.parse(new TextDecoder().decode(body)) as unknown;
}

export async function POST(request: NextRequest) {
  const crossSiteResponse = rejectCrossSiteRequest(request);
  if (crossSiteResponse) return crossSiteResponse;

  const rateLimitResponse = enforceLocalRateLimit(request, {
    namespace: "ai-explain",
    limit: 12,
    windowMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  const contentType = request.headers.get("Content-Type")?.toLowerCase() ?? "";
  if (
    !contentType.startsWith("application/json") &&
    !/^application\/[^;]+\+json(?:;|$)/.test(contentType)
  ) {
    return jsonError("Content-Type must be application/json", 415, {
      code: "UNSUPPORTED_MEDIA_TYPE",
    });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) {
    return jsonError("Request body is too large", 413, {
      code: "REQUEST_TOO_LARGE",
    });
  }

  let payload: unknown;
  try {
    payload = await readJsonBody(request);
  } catch (error: unknown) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonError("Request body is too large", 413, {
        code: "REQUEST_TOO_LARGE",
      });
    }
    return jsonError("Request body must be valid JSON", 400, {
      code: "INVALID_JSON",
    });
  }

  if (!isRecord(payload)) {
    return jsonError("Request body must be a JSON object", 400, {
      code: "INVALID_REQUEST",
    });
  }

  const modelType = cleanText(payload.modelType, 120);
  const searchQuery = cleanText(payload.searchQuery, 200);

  // The built-in demo response is intentionally available without credentials.
  if (isA10Model(modelType, searchQuery)) {
    return a10FallbackResponse();
  }

  if (!modelType) {
    return jsonError("Model type is required", 400, {
      code: "INVALID_MODEL_TYPE",
    });
  }

  const meshAnalysis = parseMeshAnalysis(payload.meshAnalysis);
  if (!meshAnalysis) {
    return jsonError("Mesh analysis is missing or invalid", 400, {
      code: "INVALID_MESH_ANALYSIS",
    });
  }

  const meshImage = cleanText(payload.meshImage, MAX_IMAGE_DATA_URL_LENGTH + 1);
  if (!meshImage || !isSupportedImageDataUrl(meshImage)) {
    return jsonError(
      `Mesh image must be a base64 JPEG, PNG, or WebP data URL no larger than ${MAX_IMAGE_DATA_URL_LENGTH} characters`,
      400,
      { code: "INVALID_MESH_IMAGE" },
    );
  }

  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return jsonError("AI analysis is not configured", 503, {
      code: "OPENROUTER_NOT_CONFIGURED",
    });
  }

  const analysisModel =
    process.env.OPENROUTER_MODEL?.trim() || DEFAULT_ANALYSIS_MODEL;
  const imageModel =
    process.env.OPENROUTER_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL;

  const analysisPrompt = `
You are a military equipment analyst. Identify the selected 3D component using
specific technical nomenclature and return JSON only.

Equipment: "${safePromptText(modelType)}"
Component: "${safePromptText(meshAnalysis.name)}"
${searchQuery ? `Search context: "${safePromptText(searchQuery)}"` : ""}
Position: (${meshAnalysis.position.x.toFixed(2)}, ${meshAnalysis.position.y.toFixed(2)}, ${meshAnalysis.position.z.toFixed(2)})
Dimensions: ${meshAnalysis.size.width.toFixed(2)} × ${meshAnalysis.size.height.toFixed(2)} × ${meshAnalysis.size.depth.toFixed(2)}
Vertices: ${Math.round(meshAnalysis.vertexCount)}
Center: (${meshAnalysis.centerPoint.x.toFixed(2)}, ${meshAnalysis.centerPoint.y.toFixed(2)}, ${meshAnalysis.centerPoint.z.toFixed(2)})

Return:
{
  "name": "specific component name",
  "description": "function, important sub-components, and operational significance",
  "category": "propulsion|weapons|avionics|armor|structural|landing gear|control surface|sensor|communications|unknown",
  "confidence": 0-100,
  "reasoning": "geometric and equipment-specific reasoning"
}`.trim();

  let analysisResponse: Response;
  try {
    analysisResponse = await fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      headers: openRouterHeaders(apiKey),
      body: JSON.stringify({
        model: analysisModel,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: analysisPrompt },
              { type: "image_url", image_url: { url: meshImage } },
            ],
          },
        ],
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    if (isTimeoutError(error)) {
      return jsonError("AI analysis timed out", 504, {
        code: "OPENROUTER_TIMEOUT",
      });
    }
    return jsonError("AI analysis service is unreachable", 502, {
      code: "OPENROUTER_NETWORK_ERROR",
    });
  }

  if (!analysisResponse.ok) {
    return analysisUpstreamError(analysisResponse);
  }

  let analysisPayload: unknown;
  try {
    analysisPayload = (await analysisResponse.json()) as unknown;
  } catch {
    return jsonError("AI analysis returned an invalid response", 502, {
      code: "INVALID_UPSTREAM_RESPONSE",
    });
  }

  const analysisText = extractMessageText(analysisPayload);
  if (!analysisText) {
    return jsonError("AI analysis returned an empty response", 502, {
      code: "INVALID_UPSTREAM_RESPONSE",
    });
  }

  const analysis = resultFromAnalysisText(analysisText, meshAnalysis);
  let annotatedImage: string | null = null;
  let annotationWarning: string | undefined;

  try {
    const imageResponse = await fetch(OPENROUTER_IMAGE_URL, {
      method: "POST",
      headers: openRouterHeaders(apiKey),
      body: JSON.stringify({
        model: imageModel,
        prompt:
          "Keep the reference image intact and turn it into a clean technical infographic. Overlay high-contrast white wireframe lines, arrows, concise labels, and a title. Highlight only the selected component in purple.",
        input_references: [
          {
            type: "image_url",
            image_url: { url: meshImage },
          },
        ],
        output_format: "png",
      }),
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });

    if (imageResponse.ok) {
      const imagePayload: unknown = await imageResponse.json();
      annotatedImage = extractGeneratedImage(imagePayload);
      if (!annotatedImage) {
        annotationWarning = "Annotated image was not returned by the AI service.";
      }
    } else {
      annotationWarning = "Annotated image generation is temporarily unavailable.";
    }
  } catch (error: unknown) {
    annotationWarning = isTimeoutError(error)
      ? "Annotated image generation timed out."
      : "Annotated image generation is temporarily unavailable.";
  }

  return NextResponse.json(
    {
      ...analysis,
      annotatedImage,
      ...(annotationWarning ? { annotationWarning } : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
