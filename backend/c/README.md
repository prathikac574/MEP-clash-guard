# Aeriod — C & JSON Backend

This directory contains the native **C11 + JSON** clash detection engine powering **Aeriod**.

## Build & Run

```bash
make
make test
```

## Runtime Integration

- **Engine Binary**: `./backend/c/clash_engine`
- **Data Store**: `./database.json` (persistent JSON document store)
- **API Bridge**: Node/Express server invokes the compiled C binary safely via `execFile` (no shell interpolation), passing structured JSON over `stdin` and reading escaped JSON results from `stdout`.
- **Fallback**: If running in an environment where GCC is unavailable, `server/clashEngine.ts` automatically falls back to the identical TypeScript sweep-and-prune implementation.

## Public Discovery Endpoints

- `GET /api/health` — Live service health and C+JSON backend engine status
- `GET /api/openapi.json` — OpenAPI 3.0 JSON specification for external app integration
- `GET /api/backend/status` — Active engine metadata and JSON schema summary
