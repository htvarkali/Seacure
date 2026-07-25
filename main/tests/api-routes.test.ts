import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { NextRequest } from "next/server";
import { POST as explain } from "../src/app/api/ai-explain/route.ts";
import { GET as debug } from "../src/app/api/debug/route.ts";
import { GET as download } from "../src/app/api/download/route.ts";
import { GET as health } from "../src/app/api/health/route.ts";
import { GET as model } from "../src/app/api/model/route.ts";
import { GET as search } from "../src/app/api/search/route.ts";
import worker from "../worker/index.ts";

const originalFetch = globalThis.fetch;
const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;
const originalSketchfabKey = process.env.SKETCHFAB_API_KEY;

function restoreEnvironment(
  name: "OPENROUTER_API_KEY" | "SKETCHFAB_API_KEY",
  value: string | undefined,
) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  restoreEnvironment("OPENROUTER_API_KEY", originalOpenRouterKey);
  restoreEnvironment("SKETCHFAB_API_KEY", originalSketchfabKey);
});

function mockFetch(
  implementation: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>,
) {
  globalThis.fetch = implementation as typeof fetch;
}

function request(
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
) {
  return new NextRequest(`http://localhost${path}`, init);
}

function jsonResponse(value: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

async function jsonBody(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json();
  assert.ok(body && typeof body === "object" && !Array.isArray(body));
  return body as Record<string, unknown>;
}

function validAiBody() {
  return {
    modelType: "tactical drone",
    searchQuery: "drone",
    meshImage: "data:image/jpeg;base64,AA==",
    meshAnalysis: {
      name: "sensor housing",
      position: { x: 1, y: 2, z: 3 },
      size: { width: 4, height: 5, depth: 6 },
      vertexCount: 120,
      centerPoint: { x: 0, y: 0, z: 0 },
    },
  };
}

test("health endpoint reports liveness without disclosing configuration", async () => {
  const response = await health();
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.deepEqual(body, { status: "ok", service: "seacure-api" });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("search rejects blank queries without calling Sketchfab", async () => {
  let calls = 0;
  mockFetch(async () => {
    calls += 1;
    return jsonResponse({});
  });

  const response = await search(request("/api/search?q=%20%20"));
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});

test("search is anonymous, bounded, and scores object tags", async () => {
  let requestedUrl: URL | undefined;
  let authorization: string | null = "not-observed";

  mockFetch(async (input, init) => {
    requestedUrl = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    authorization = new Headers(init?.headers).get("Authorization");

    return jsonResponse({
      results: [
        {
          uid: "11111111111111111111111111111111",
          name: "Aircraft",
          isDownloadable: true,
          tags: [],
        },
        {
          uid: "22222222222222222222222222222222",
          name: "Recon Platform",
          isDownloadable: true,
          tags: [{ name: "drone", slug: "drone" }],
          thumbnails: {
            images: [
              {
                url: "https://media.sketchfab.com/drone.jpg",
                width: 720,
              },
            ],
          },
        },
      ],
    });
  });

  const response = await search(request("/api/search?q=drone"));
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.equal(body.uid, "22222222222222222222222222222222");
  assert.equal(body.matchType, 1);
  assert.equal(authorization, null);
  assert.equal(requestedUrl?.searchParams.get("count"), "10");
  assert.equal(requestedUrl?.searchParams.get("per_page"), null);
  assert.equal(requestedUrl?.searchParams.get("available_archive_type"), "glb");
});

test("search keeps the highest-scoring match when it has no thumbnail", async () => {
  mockFetch(async () =>
    jsonResponse({
      results: [
        {
          uid: "11111111111111111111111111111111",
          name: "Generic Aircraft",
          isDownloadable: true,
          tags: [],
          thumbnails: {
            images: [{ url: "https://media.sketchfab.com/aircraft.jpg" }],
          },
        },
        {
          uid: "22222222222222222222222222222222",
          name: "Recon Platform",
          isDownloadable: true,
          tags: [{ name: "drone" }],
        },
      ],
    }),
  );

  const response = await search(request("/api/search?q=drone"));
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.equal(body.uid, "22222222222222222222222222222222");
  assert.equal(body.matchType, 1);
});

test("search sanitizes upstream failures and preserves retry guidance", async () => {
  mockFetch(async () =>
    jsonResponse(
      { secretDiagnostic: "must-not-leak" },
      429,
      { "Retry-After": "30" },
    ),
  );

  const response = await search(request("/api/search?q=drone"));
  const text = await response.text();

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.doesNotMatch(text, /must-not-leak/);
});

test("model details validate UIDs and work anonymously", async () => {
  const invalid = await model(request("/api/model?uid=not-a-uid"));
  assert.equal(invalid.status, 400);

  let authorization: string | null = "not-observed";
  mockFetch(async (_input, init) => {
    authorization = new Headers(init?.headers).get("Authorization");
    return jsonResponse({
      uid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      name: "Drone",
      isDownloadable: true,
      archives: { glb: { size: 1000 } },
      user: { username: "creator" },
      license: { label: "CC BY" },
    });
  });

  const response = await model(
    request("/api/model?uid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  );
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.equal(body.name, "Drone");
  assert.equal(authorization, null);
  assert.deepEqual(body.archives, { glb: { size: 1000 } });
});

test("download requires configuration and makes one documented request", async () => {
  delete process.env.SKETCHFAB_API_KEY;
  let calls = 0;
  mockFetch(async () => {
    calls += 1;
    return jsonResponse({});
  });

  const missing = await download(
    request("/api/download?uid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  );
  assert.equal(missing.status, 503);
  assert.equal(calls, 0);

  process.env.SKETCHFAB_API_KEY = "test-token";
  let requestedUrl = "";
  mockFetch(async (input) => {
    calls += 1;
    requestedUrl = input instanceof Request ? input.url : input.toString();
    return jsonResponse({
      glb: {
        url: "https://sketchfab-prod-media.s3.amazonaws.com/model.glb",
        expires: 300,
      },
    });
  });

  const response = await download(
    request("/api/download?uid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  );
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.match(requestedUrl, /\/models\/a{32}\/download$/);
  assert.equal(body.success, true);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("download maps rejected server credentials to a sanitized gateway error", async () => {
  process.env.SKETCHFAB_API_KEY = "invalid-token";
  let calls = 0;
  mockFetch(async () => {
    calls += 1;
    return jsonResponse({ detail: "private upstream diagnostic" }, 401);
  });

  const response = await download(
    request("/api/download?uid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  );
  const text = await response.text();

  assert.equal(response.status, 502);
  assert.equal(calls, 1);
  assert.doesNotMatch(text, /private upstream diagnostic/);
});

test("download rejects glTF-only ZIP archives that the viewer cannot load", async () => {
  process.env.SKETCHFAB_API_KEY = "test-token";
  mockFetch(async () =>
    jsonResponse({
      gltf: {
        url: "https://sketchfab-prod-media.s3.amazonaws.com/model.zip",
        expires: 300,
      },
    }),
  );

  const response = await download(
    request("/api/download?uid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  );
  const body = await jsonBody(response);

  assert.equal(response.status, 422);
  assert.equal(body.code, "NO_COMPATIBLE_ARCHIVE");
});

test("AI endpoint validates JSON and serves A-10 fallback without a key", async () => {
  delete process.env.OPENROUTER_API_KEY;

  const malformed = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    }),
  );
  assert.equal(malformed.status, 400);

  const fallback = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modelType: "A-10 Thunderbolt II" }),
    }),
  );
  const body = await jsonBody(fallback);

  assert.equal(fallback.status, 200);
  assert.equal(body.annotatedImage, "/A10.png");
  assert.equal(body.source, "built-in");
});

test("AI endpoint rejects cross-site, non-JSON, and oversized bodies", async () => {
  const crossSite = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.example",
      },
      body: JSON.stringify({ modelType: "A-10 Thunderbolt II" }),
    }),
  );
  assert.equal(crossSite.status, 403);

  const wrongType = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ modelType: "A-10 Thunderbolt II" }),
    }),
  );
  assert.equal(wrongType.status, 415);

  const oversizedBody = JSON.stringify({
    modelType: "A-10 Thunderbolt II",
    padding: "x".repeat(7_000_000),
  });
  const oversized = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": "1",
      },
      body: oversizedBody,
    }),
  );
  assert.equal(oversized.status, 413);
});

test("AI endpoint returns 503 for a valid live request without a key", async () => {
  delete process.env.OPENROUTER_API_KEY;

  const response = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validAiBody()),
    }),
  );

  assert.equal(response.status, 503);
});

test("AI endpoint applies its in-process client-IP abuse guard", async () => {
  delete process.env.OPENROUTER_API_KEY;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const response = await explain(
      request("/api/ai-explain", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.10",
        },
        body: JSON.stringify(validAiBody()),
      }),
    );
    assert.equal(response.status, 503);
  }

  const limited = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.10",
      },
      body: JSON.stringify(validAiBody()),
    }),
  );

  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("Retry-After")) >= 1);
});

test("AI endpoint preserves text analysis when optional image generation fails", async () => {
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  let calls = 0;

  mockFetch(async (input) => {
    calls += 1;
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/chat/completions")) {
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "Electro-optical Sensor Housing",
                description: "Protects the primary optical sensor package.",
                category: "sensor",
                confidence: 0,
                reasoning: "Forward position and compact geometry.",
              }),
            },
          },
        ],
      });
    }
    return jsonResponse({ error: "image provider failed" }, 500);
  });

  const response = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validAiBody()),
    }),
  );
  const body = await jsonBody(response);

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.equal(body.name, "Electro-optical Sensor Housing");
  assert.equal(body.confidence, 0);
  assert.equal(body.annotatedImage, null);
  assert.match(String(body.annotationWarning), /temporarily unavailable/);
});

test("AI endpoint preserves analysis rate-limit status", async () => {
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  mockFetch(async () =>
    jsonResponse(
      { error: "private provider detail" },
      429,
      { "Retry-After": "12" },
    ),
  );

  const response = await explain(
    request("/api/ai-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validAiBody()),
    }),
  );
  const text = await response.text();

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "12");
  assert.doesNotMatch(text, /private provider detail/);
});

test("debug endpoint reports configuration without spending upstream quota", async () => {
  delete process.env.SKETCHFAB_API_KEY;
  const missing = await debug();
  const missingText = await missing.text();

  assert.equal(missing.status, 503);
  assert.doesNotMatch(missingText, /apiKeyLength|apiKeyPresent/);

  process.env.SKETCHFAB_API_KEY = "test-token";
  let calls = 0;
  mockFetch(async () => {
    calls += 1;
    throw new TypeError("upstream should not be called");
  });

  const configured = await debug();
  const configuredBody = await jsonBody(configured);

  assert.equal(configured.status, 200);
  assert.equal(configuredBody.configured, true);
  assert.equal(calls, 0);
});

test("image optimizer falls back to direct assets when bindings are absent", async () => {
  let requestedPath = "";
  mockFetch(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    requestedPath = url.pathname;
    return new Response(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { "Content-Type": "image/png" },
    });
  });

  const response = await worker.fetch(
    new Request(
      "http://localhost/_vinext/image?url=%2Fhero.png&w=640&q=75",
      { headers: { Accept: "image/webp,image/*" } },
    ),
    {},
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.equal(requestedPath, "/hero.png");
  assert.equal(response.headers.get("Content-Type"), "image/png");
});
