# Crossbreed

Combine two website references, compare live offspring, select a design, and export its React source.

The local sample workflow works without API credentials. Crossbreed includes a deterministic breeding engine, a browser editor, optional Gemini and OpenRouter adapters, IndexedDB project storage, and a standalone React ZIP export.

## Requirements

- Node.js 24 and npm
- Chromium or Google Chrome for website URL capture. Set `CHROMIUM_PATH` if it is not installed at a standard Linux path.
- Docker for the container deployment path (optional)

## Run locally

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

Open `http://localhost:5173`. Vite serves the editor and proxies `/api` to the Express server on port `8787`. A provider key is not needed to start a sample project, edit traits, breed, preview, save, or export.

Useful checks and production commands:

```powershell
npm run typecheck
npm test
npm run export-check
npm run build
npm start
```

`npm start` serves the production client and API on `http://localhost:8787` by default. Set `PORT` and `HOST` to override the local listener.

## Configuration

Copy `.env.example` to `.env` for local server configuration. Provider credentials stay on the server and must never use a `VITE_` prefix.

| Variable | Purpose |
| --- | --- |
| `CHROMIUM_PATH` | Optional path to Chromium or Chrome for website captures. The Docker image includes Chromium. |
| `DATABASE_URL` | Optional PostgreSQL connection string. Run `npm run migrate` against the database before use. |
| `PORT` | HTTP port; defaults to `8787` locally. Hosting platforms can supply their assigned port. |
| `HOST` | Bind address; defaults to `0.0.0.0` for container hosting. |
| `AI_DEFAULT_PROVIDER` | Optional `gemini` or `openrouter`; otherwise Crossbreed selects the first configured provider. |
| `GEMINI_API_KEY`, `GEMINI_MODELS` | Optional Gemini server credential and comma-separated account-supported model IDs. Both are required to enable Gemini. |
| `GEMINI_DEFAULT_MODEL` | Optional Gemini model selected initially; defaults to the first item in `GEMINI_MODELS`. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODELS` | Optional OpenRouter server credential and comma-separated account-supported model IDs. Both are required to enable OpenRouter. |
| `OPENROUTER_DEFAULT_MODEL` | Optional OpenRouter model selected initially; defaults to the first item in `OPENROUTER_MODELS`. |
| `AI_REQUEST_TIMEOUT_MS` | Provider request deadline; default `60000`. |
| `AI_MAX_ATTEMPTS` | Bounded adapter attempts; default `2`, maximum `2`. |
| `AI_ANALYSIS_CACHE_TTL_SECONDS` | In-memory analysis cache lifetime; default `3600`. |
| `AI_REQUESTS_PER_IP_PER_HOUR` | Per-process request limit per IP; default `10`. |
| `CAPTURE_NAVIGATION_TIMEOUT_MS` | Website capture page-load deadline in milliseconds; default `30000`, adjustable from `5000` to `60000`. |

Without provider credentials, sample mode and manual screenshot trait review remain available. Model IDs and API quotas depend on the provider account and are not guaranteed by Crossbreed.

For example, put `provider/model-one,provider/model-two` in `OPENROUTER_MODELS`, then select either model from the **Model** dropdown in Provider setup. Use provider model IDs, not display names. Existing `GEMINI_MODEL` and `OPENROUTER_MODEL` single-model settings remain supported as fallbacks. Restart the server after changing environment variables so the app reloads the configured options.

## Deploy with Docker

The root `Dockerfile` builds the client and server, then creates a production image containing only runtime dependencies and built files. It works on OCI container hosts that support Dockerfiles.

```powershell
docker build -t crossbreed .
docker run --rm -p 8787:8787 -e PORT=8787 crossbreed
```

For a hosted container, configure the platform's assigned `PORT` and `HOST=0.0.0.0`; Crossbreed listens on `process.env.PORT`. Add provider keys and model IDs as server-side secrets in the hosting dashboard only if you want AI analysis. Do not bake `.env` or credentials into the image. For local AI use, pass `--env-file .env` after copying `.env.example` to `.env`.

## Deploy on Render

The root [`render.yaml`](render.yaml) defines a Docker web service and `/api/health` health check. Connect the repository to Render and create a Blueprint from this file. The service can deploy without AI configuration; add optional provider secrets and model IDs later in the Render service's Environment settings. Render supplies the web service port, which Crossbreed reads from `PORT`.

The blueprint selects Render's free compute plan where available to the account. Free-plan availability, limits, and sleep behavior are controlled by Render and can change. No Render deployment has been run from this workspace.

Other Docker-capable hosts can use the same Dockerfile and health endpoint. Configure their required listen port and server-side environment variables in the host dashboard.

## What is stored and sent

- Projects, uploaded references, edits, generations, and history are stored in the current browser's IndexedDB. When `DATABASE_URL` is configured and migrated, projects are also stored on the server. There are no accounts; anyone with access to that server can access its stored projects.
- Sample parents use original, manually authored genomes and fixtures. They are labeled as samples and were not produced by screenshot analysis.
- Website URLs are fetched by the server to capture the visible desktop viewport. Public HTTP(S) websites are supported; pages requiring login may not render. The captured image is stored with the project and can be reviewed or analyzed like an uploaded screenshot.
- Screenshot analysis and optional refinement send the selected image or genome to the configured provider. A failed request leaves local data available for manual review and retry.
- Rate limits and the temporary analysis cache are in process memory. They reset when the server restarts and are not shared across multiple replicas.
- The renderer only accepts schema-validated genomes and its supported component registry. Screenshot appearance is an approximation; exact fonts, hidden sections, and unshown mobile behavior cannot be inferred reliably.
- The exported React project runs independently and contains no Crossbreed server dependency or provider credentials.

## Verification status

Typecheck, focused tests, production build, and the independent exported-project install/build passed. Live provider requests and public deployment have not been performed.
