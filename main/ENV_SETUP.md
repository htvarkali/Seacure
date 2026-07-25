# Environment Setup

The landing page, built-in model catalogue, simulation, `/api/search`,
`/api/model`, and `/api/health` work without API keys.

## Local setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Cloudflare's Vite runtime loads `.env` and `.env.local` for local development.
Do not commit either file. If you prefer to provide secrets through the shell,
set `CLOUDFLARE_INCLUDE_PROCESS_ENV=true` when starting the dev server.

## OpenRouter

`OPENROUTER_API_KEY` enables live component analysis through
`POST /api/ai-explain`.

```env
OPENROUTER_API_KEY=sk-or-v1-your-key
OPENROUTER_MODEL=google/gemini-2.5-flash
OPENROUTER_IMAGE_MODEL=google/gemini-2.5-flash-image
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_PRODUCTION_DEMO=false
```

- `OPENROUTER_MODEL` is the vision/text analysis model.
- `OPENROUTER_IMAGE_MODEL` is the optional annotation model.
- `NEXT_PUBLIC_PRODUCTION_DEMO=false` makes the viewer call the live AI route
  instead of using the credential-free built-in annotations.
- If annotation generation fails, the endpoint still returns the text analysis.
- The built-in A-10 response does not require an API key.

Model availability and pricing can change. Verify overrides against the
[OpenRouter models list](https://openrouter.ai/models).

## Sketchfab

Anonymous model search and model details do not require a credential.
`SKETCHFAB_API_KEY` is required only to request temporary download archives and
to enable the download endpoint.

```env
SKETCHFAB_API_KEY=your-sketchfab-api-token
```

Sketchfab download URLs are short-lived archives. They must not be cached or
written to logs. Only models marked downloadable can be requested, and
Sketchfab's licensing and attribution requirements still apply.
Use a shared download token only when your Sketchfab application is authorized
for that access model; otherwise implement Sketchfab end-user OAuth before
enabling downloads.

The viewer accepts only Sketchfab GLB archives. The API deliberately rejects
glTF-only ZIP archives because they require extraction and URI rewriting before
`GLTFLoader` can consume them.

## Production deployment

Configure `OPENROUTER_API_KEY` and `SKETCHFAB_API_KEY` as runtime secrets in the
deployment platform. Do not place secret values in `vite.config.ts`, committed
environment files, or client-side `NEXT_PUBLIC_*` variables.

After deployment, use these checks:

```bash
curl https://your-host.example/api/health
curl "https://your-host.example/api/search?q=drone"
curl "https://your-host.example/api/model?uid=MODEL_UID"
curl https://your-host.example/api/debug
```

Expected behavior:

- `/api/health` returns `200`.
- Search and model details work without secrets.
- `/api/debug` reports whether the Sketchfab download token is configured
  without sending the credential to an upstream diagnostic call.
- Live AI and model downloads return `503` when their corresponding secret is
  not configured.

Credential-backed endpoints reject cross-site browser requests and include a
best-effort per-isolate abuse guard. Public deployments must also configure a
platform-level rate-limit rule or application authentication; an in-process
counter is not an edge-wide quota.

## Automated API checks

```bash
npm run test:api
```

These tests mock external services and never use real credentials.
