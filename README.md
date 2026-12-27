# Krikbuzz Live

> **Every number has a receipt. No ball gets lost.**

Real-time cricket match centre with sequenced WebSocket ball streaming, deterministic reconnect replay, grounded AI commentary and Q&A with evidence receipts, race-free over predictions, and multilingual moderated fan chat.

## Live Links
- **Web App (Vercel):** https://krikbuzz-lime.vercel.app
- **Live Proof Console:** https://krikbuzz-lime.vercel.app/proof
- **API / WebSocket Server (Render Free):** https://krikbuzz-lfho.onrender.com (`GET /api/health`)
- **Demo Fan Login (for API contract tests):** `fan@krikbuzz.local` (password configured via `DEMO_FAN_PASSWORD` env var; web UI uses real **Clerk Core 3** Email OTP auth)

## Authentication & Roles (Clerk + Competition JWT Contract)
- **Primary Web Auth**: **Clerk Core 3** (`@clerk/nextjs` v7 in `apps/web`, `@clerk/backend` v3 in `apps/server`) providing real email OTP sign-up, `<SignInButton>`, `<SignUpButton>`, and `<UserButton>`. Clerk session tokens (RS256) are verified on the server and automatically synced into the Supabase Postgres `users` table (`role = 'fan'` by default).
  - *Note for India users on Clerk Development Mode*: turn **OFF** Phone Number SMS in Clerk Dashboard → **User & authentication** so sign-up uses free Email OTP.
- **Required API Contract**: `POST /api/auth/signup` and `POST /api/auth/login` remain active with `argon2id` (`19 MiB`, `2` iter, `1` par) + 24 h HS256 JWT so automated competition test suites work seamlessly.

## Bonus & Standout Features
- **Receipts**: Every `Ask` response returns `{ answer, asOfSeq, evidence: [seq] }`; tapping a receipt jumps to and highlights those exact deliveries in the live feed.
- **Proof Screen (`/proof`)**: Connected fans, latest `seq`, clock-offset-corrected client-reported `p50`/`p99` delay, gaps/duplicates counters, and **"Cut my network (10 s)"** reconnect replay test.
- **Catch Me Up**: Deterministic `"You missed N balls: X runs, Y wickets"` summary calculated with zero LLM calls.
- **Live Manhattan Chart**: Pure SVG runs-per-over chart with crimson wicket dots and hover tooltips computed strictly from stored balls.
- **PWA Offline Scorecard**: `manifest.webmanifest` + `sw.js` service worker caching the last scorecard shell for offline viewing.

## Architecture

```mermaid
flowchart LR
  Fan["Fan Browser (Next.js App Router)"] -->|HTTPS REST| API["Fastify API (apps/server)"]
  Fan <-->|Native WS /ws| Hub["RealtimeHub (Room + Ring Buffer)"]
  API --> Sim["MatchSimulator (Single Queue)"]
  Sim -->|TX + FOR UPDATE| DB[("Supabase Postgres / PGlite")]
  Sim -->|Post-Commit Broadcast| Hub
  Sim -.->|Async, 2s Fallback| AI["AI Commentary (Gemini → Groq → Template)"]
  API -->|Keyword Router → Zod Tool Call| Stats["Pure Cricket Stats Engine (packages/rules)"]
  Stats -->|Read Stored Balls| DB
  API -->|Blocklist + 1.5s LLM| Mod["Chat Moderation (EN / HI / TA)"]
```

## Monorepo Structure
- `packages/schema` — Shared Zod schemas for REST & WebSocket messages
- `packages/rules` — Pure cricket rules engine (zero I/O), delivery simulator, prediction scoring, Q&A stats engine
- `apps/server` — Fastify + native `ws` server, Postgres migrations/seed, simulator, auth (argon2id + JWT), moderation, AI
- `apps/web` — Mobile-first Next.js App Router UI with Tailwind CSS, dark/light themes, `/proof` telemetry page

## Local Setup

```bash
npm install
cp .env.example apps/server/.env
# Edit apps/server/.env (set a strong JWT_SECRET >= 24 chars; set USE_EMBEDDED_DB=true for zero-Docker local Postgres)
npm run build
npm run dev:server
# In another terminal:
npm run dev:web
```

## Required API Endpoints

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | Ignores any `role` field; always creates `fan` |
| `POST` | `/api/auth/login` | Public | Returns `{token,user}` (JWT 24h) |
| `GET` | `/api/matches` | Public | Lists matches with live score |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Ordered balls strictly after `seq` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Live stream + reconnect replay |
| `POST` | `/api/matches/:id/predictions` | Token | `{innings,over,bucket}` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/leaderboard` | Optional | Ordered by points, exact hits, earliest reached |
| `POST` | `/api/matches/:id/chat` | Token | 5/10s sliding window, EN/HI/TA moderation |
| `POST` | `/api/matches/:id/ask` | Token | Returns `{answer,asOfSeq,evidence,tool,source}` |
| `POST` | `/api/matches/:id/simulate` | Admin | Optional `{count}` (1..60) |

## How Reconnect Replay Works
1. Client joins room immediately and buffers any incoming live balls (`replaying = true`).
2. Server serves balls strictly after `since` from the in-memory ring buffer (1,500 balls, zero DB hit on reconnect), falling back to Postgres on cold start.
3. If `since` is older than retention, server sends a `reset` frame with the current snapshot.
4. Server flushes buffered live balls, skipping any `seq <= lastSentSeq`, then flips to live delivery.
5. Client deduplicates by `seq`, detects any gap, fetches missing balls via REST, and reconnects with exponential backoff + jitter on disconnect, tab visibility return, or `online` event.

## How AI Is Stopped From Inventing Stats
- **Ask the Match**: Uses a deterministic keyword router first, then (only if needed) asks Gemini/Groq for a **Zod-validated tool call JSON only** (`{tool, player?, over?, innings?, count?}`). The LLM **never writes numbers**. Pure TypeScript code reads the stored balls for the current game and constructs the sentence along with `asOfSeq` and `evidence: [seq]`.
- **Commentary**: Uses only the single delivery's facts (no totals), caches by fact hash, falls back to a deterministic template after 2 s, and runs a strict validator rejecting >160 chars, milestone/record claims, unknown names, or unknown numbers.

## What Breaks First at 100,000 Fans
1. **Single-server WebSocket fan-out** (CPU/event-loop & outbound socket buffers on one Render Free instance).
2. After scaling horizontally with multiple WS nodes: **chat fan-out** (N×M write amplification across rooms).
3. Next: **reconnect storms** after a brief network blip or deploy (mitigated by jittered backoff, in-memory ring buffer, and CDN/edge fan-out).
4. **Prediction lock spikes** right before the first ball of an over (mitigated by pre-warmed edge caching, queue-based ingestion, and partitioned Postgres writes).

## Test Results

All results below were measured locally against Node.js v22.18.0 with embedded PostgreSQL (PGlite). Live Render/Vercel numbers will be added after deployment.

| Suite | Result | Notes |
| --- | --- | --- |
| `@krikbuzz/rules` unit tests | **12/12 passed** | Wides, no-balls, byes/leg byes, run-outs, free hit, strike swap, innings/game end, prediction bucket edges 5/6/10/11, catch-me-up, receipts |
| `@krikbuzz/server` unit tests | **5/5 passed** | Sliding-window rate limiter (rejected attempts counted), EN/HI/TA + obfuscated moderation, cricket slang allowlist, AI commentary validator, fact hash |
| Contract & concurrency suite | **1/1 suite passed** | Health, signup role escalation blocked, 409 duplicate, 401 bad login, admin-only simulate, ordered replay, **20 parallel predictions -> 1×201 & 19×409**, no emails in leaderboard, chat 422/429, Ask 401/200 receipt |
| AI Ask evaluation (40 questions) | **40/40 passed (100.0%)** | 25 factual match questions + 15 refusals (forecasts, opinions, other matches, unknown players, prompt injections) |
| 50-client WS load test (**local**, embedded PGlite) | **PASS** | `p50: 11 ms`, `p99: 100 ms`, `max: 112 ms`, `duplicates: 0`, `gaps: 0`, `missingComparedToRest: 0` |
| 50-client WS load test (**live**, Render Free Singapore → Supabase `eu-west-1`) | **0 LOSS** | `50/50` connected, `10` dropped & reconnected, **`duplicates: 0`, `gaps: 0`, `missingComparedToRest: 0`**. Raw `Date.now() - msg.ts`: `p50: 2012 ms`, `p99: 10310 ms`, `max: 12727 ms` *(honest note: Render Free has `0.1` vCPU, is cross-region from `eu-west-1`, and `load.ts` includes replayed balls' older `ts` without clock-offset correction. Moving Render to **Frankfurt** and upgrading off `0.1` vCPU is the primary lever to hit `< 1 s` globally.)* |
| Next.js production build (Vercel) | **PASS** | Live at https://krikbuzz-lime.vercel.app (HTTP `200`) |

## Free-Tier Limits & Known Assumptions
- Designed strictly for free tiers (Vercel Hobby, Render Free, Supabase Free, Gemini/Groq free APIs).
- Render Free sleeps when idle; configure a free uptime monitor hitting `/api/health` every 5 minutes.
- argon2id tuned to 19 MiB memory, 2 iterations, parallelism 1 so auth does not OOM small containers.
- Demo match retains the last 5 games to keep Postgres storage well within Supabase Free limits.
