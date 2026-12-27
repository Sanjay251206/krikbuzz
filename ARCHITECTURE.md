# Krikbuzz Live — Architecture

> **Every number has a receipt. No ball gets lost.**

## System Diagram

```mermaid
flowchart LR
  Fan["Fan Browser (Next.js 15 PWA on Vercel)"] -->|HTTPS REST| API["Fastify API (apps/server on Render)"]
  Fan <-->|Native WS /ws| Hub["RealtimeHub (Room + 1,500-ball Ring Buffer)"]
  Fan <-->|Email OTP / RS256 JWT| Clerk["Clerk Core 3"]
  API --> Sim["MatchSimulator (Single Queue + Advisory Lock)"]
  Sim -->|1 Atomic TX + FOR UPDATE| DB[("Supabase Postgres (Session Pooler)")]
  Sim -->|Post-Commit Fan-Out| Hub
  Sim -.->|Async, 2s Template Fallback| AI["Commentary (Gemini → Groq → Template)"]
  API -->|Keyword Router → Zod Tool Call| Stats["Pure Cricket Rules Engine (packages/rules)"]
  Stats -->|Read Stored Balls| DB
  API -->|Blocklist + 1.5s LLM| Mod["Chat Moderation (EN / HI / TA)"]
```

## Monorepo Layout
- `packages/schema` — Shared Zod schemas for all REST and WebSocket payloads.
- `packages/rules` — Pure, zero-I/O cricket logic (scorecard reducer, free hit, strike swap, prediction buckets/scoring, deterministic Catch-Me-Up, Q&A stats engine).
- `apps/server` — Fastify + native `ws`, Supabase Postgres migrations/seed, `argon2id` + JWT & Clerk RS256 verification, single-queue simulator, moderation, AI gateway.
- `apps/web` — Mobile-first Next.js App Router (Tailwind CSS), bright daylight theme, live Manhattan chart, `/proof` telemetry console, PWA offline scorecard.

## Data Model (PostgreSQL)
- `users(id, email UNIQUE, name, pass_hash, role, created_at)` — `role` is strictly `fan | admin` enforced server-side.
- `matches(id PK, teams, status, last_seq, game_no, state JSONB)` — `last_seq` monotonically increases per match across infinite game loops.
- `balls(match_id, seq, game_no, innings, over_no, ball_no, legal, striker, non_striker, bowler, runs_bat, extra_type, extra_runs, wicket JSONB, score JSONB, free_hit, ts)` — `PRIMARY KEY (match_id, seq)`.
- `overs(match_id, game_no, innings, over_no, status open|locked|scored|void, runs)` — `PRIMARY KEY (match_id, game_no, innings, over_no)`.
- `predictions(id, user_id, match_id, game_no, innings, over_no, bucket, points, created_at)` — `UNIQUE (user_id, match_id, game_no, innings, over_no)`.
- `leaderboard(match_id, user_id, points, exact, played, reached_at)` — ordered by `points DESC, exact DESC, reached_at ASC` (emails never exposed).
- `chat`, `commentary`, `commentary_cache(fact_hash PK, text, source)`, `summaries`, `push_subscriptions`.

## Key Trade-offs & Decisions
1. **Native `ws` over Socket.IO**: Matches the exact `/ws?matchId=&since=` contract with zero protocol overhead, `perMessageDeflate: false`, serialize-once broadcast, 25 s ping/pong, and a 1 MB backpressure cap.
2. **In-memory ring buffer + join-before-replay**: Sockets join the room and buffer live frames before reading `seq > since` from the 1,500-ball ring buffer (zero DB load on reconnect), flush duplicates away, then go live. Cursors older than retention get `reset` + snapshot.
3. **Zero hallucinated stats**: Ask uses a deterministic keyword router first; the LLM only returns a Zod-validated tool call (`{tool, player?, over?, innings?, count?}`). Pure TypeScript code computes every number from stored balls and returns `asOfSeq` + clickable `evidence: [seq]`.
4. **LLM off the live ball path**: Ball commits publish immediately before AI commentary runs. Commentary caches by `fact_hash`, falls back to a deterministic template after 2 s, and rejects >160 chars, milestone/record claims, unknown names, or unknown digits/number words.
5. **Race-free predictions**: Both `matches` and `overs` rows are locked with `FOR UPDATE` inside a single transaction, backed by a unique constraint (`20` parallel identical requests → `1×201, 19×409`).
6. **What breaks first at 100,000 fans**: Single-server WebSocket fan-out today (`0.1` vCPU Render Free). After horizontally scaling WS hubs, **chat fan-out** (`N×M` delivery amplification) breaks first, followed by **reconnect storms** and **prediction lock spikes** before an over begins.
7. **Free-tier trade-off**: Render Free (`0.1` vCPU, sleeps when idle) and cross-region Supabase (`eu-west-1` vs Render Singapore) achieved **0 lost balls / 0 gaps / 0 dupes** across 50 live clients with `p50: 2012 ms` raw delay (vs `11 ms` locally). Co-locating Render in **Frankfurt** and moving off `0.1` vCPU brings live latency under `1 s`.
