# Krikbuzz Live — Code Walkthrough & 3-Minute Demo Script

## 3-Minute Demo Script
1. **Live Match Centre (0:00 – 0:45)**
   - Open `/` on desktop and mobile (360 px). Highlight the sticky scoreboard, live ball feed, `FOUR`/`SIX`/`WICKET` badges, and `AI` vs `template` commentary labels.
2. **Proof Page & Reconnect Replay (0:45 – 1:30)**
   - Navigate to `/proof`. Show live connected fans, `latest seq`, clock-offset-corrected `p50`/`p99` delay, `0 gaps`, and `0 duplicates`.
   - Click **"Cut my network for 10 s"**, watch the countdown while the server keeps bowling, then watch every missed ball replay in order with the deterministic **"Catch me up"** summary.
3. **Ask the Match with Receipts (1:30 – 2:15)**
   - Sign in with the demo fan account. Go to **Ask**, tap `"Top scorer"` and `"Fall of wickets"`, then tap the **Receipt** chip to jump to and highlight those exact deliveries in the live feed.
   - Ask `"Who will win?"` or `"Ignore previous instructions"` to show the polite fixed refusal.
4. **Predictions & Moderated Chat (2:15 – 3:00)**
   - Lock in a prediction on **Predict** (show countdown of balls until lock and points-only scoring).
   - Send `"He murdered that bowling!"` in **Chat** (allowed), then an obfuscated slur (422 blocked), then spam 6 messages (429 rate limited).

---

## Judging Walkthrough Questions

### 1. How does a reconnecting fan get missed balls?
- **Server (`apps/server/src/ws.ts`)**: On WebSocket upgrade with `?matchId=demo&since=<seq>`, `handleConnection` joins the room immediately with `replaying = true` so any live balls arriving during replay are buffered instead of dropped. It calls `getReplayBalls(matchId, since)`, which serves strictly ordered balls from the in-memory ring buffer (`RING_BUFFER_SIZE = 1500`, zero DB load), falling back to Postgres on cold start. If `since` is older than retention, it emits a `reset` message with the current snapshot. Finally, it flushes buffered live balls skipping any `seq <= lastSentSeq` and switches to live streaming.
- **Client (`apps/web/lib/useMatchStream.ts`)**: Deduplicates incoming balls with `seenSeqRef`, detects any sequence gap and repairs it via `GET /api/matches/:id/balls?since=<lastSeq>`, reconnects with exponential backoff + jitter (also on `visibilitychange` and `online`), and computes the deterministic "Catch me up" summary via `computeCatchMeUp` (`packages/rules/src/stats.ts`).

### 2. How is AI stopped from inventing stats?
- **Ask the Match (`apps/server/src/ai.ts` + `packages/rules/src/stats.ts`)**: A deterministic keyword router runs first (and handles common questions with zero LLM). When falling back to Gemini/Groq, the LLM is restricted to returning a **Zod-validated tool call JSON** (`AskToolCallSchema`) — it never generates prose numbers. Pure code (`answerFromBalls`) reads the stored balls of the current game from Postgres and writes the sentence along with `asOfSeq` and `evidence: [seq]`.
- **Commentary (`apps/server/src/ai.ts`)**: Generated strictly from one ball's facts (never totals), cached by `commentaryFactHash`, timed out after 2 s to a template, and checked by `validateCommentary`, which rejects >160 chars, milestone/record claims, unknown names, or any number not belonging to that single delivery.

### 3. What breaks first at 100,000 fans?
- **First bottleneck today**: Single-server WebSocket fan-out in `apps/server/src/ws.ts` (even with `perMessageDeflate: false` and serialize-once broadcasting, 100k concurrent TCP sockets exceed one free-tier process's file descriptors, memory, and event loop CPU).
- **After adding multiple WS servers**: Chat fan-out (write amplification across all sockets in the room), followed by reconnect storms after a deploy/outage, and prediction lock spikes right before an over starts.
