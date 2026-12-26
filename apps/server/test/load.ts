import WebSocket from "ws";

const BASE_API = process.env.LOAD_API_URL ?? "http://localhost:4000";
const BASE_WS = process.env.LOAD_WS_URL ?? "ws://localhost:4000/ws";
const MATCH_ID = process.env.LOAD_MATCH_ID ?? "demo";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@krikbuzz.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "change-me-admin-password-123";
const CLIENT_COUNT = Number(process.env.LOAD_CLIENTS ?? 50);
const BALLS_TO_SEND = Number(process.env.LOAD_BALLS ?? 12);

interface ClientStat {
  id: number;
  ws: WebSocket;
  seen: Set<number>;
  dupes: number;
  gaps: number;
  lastSeq: number;
  latencies: number[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function connectClient(id: number, since?: number): Promise<ClientStat> {
  const qs = since !== undefined ? `matchId=${MATCH_ID}&since=${since}` : `matchId=${MATCH_ID}`;
  const ws = new WebSocket(`${BASE_WS}?${qs}`);
  const stat: ClientStat = {
    id,
    ws,
    seen: new Set(),
    dupes: 0,
    gaps: 0,
    lastSeq: since ?? 0,
    latencies: [],
  };

  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString()) as { type: string; seq?: number; ts?: number; state?: { lastSeq: number } };
      if (msg.type === "state" && msg.state) {
        stat.lastSeq = msg.state.lastSeq;
        return;
      }
      if (msg.type === "ball" && typeof msg.seq === "number" && typeof msg.ts === "number") {
        if (stat.seen.has(msg.seq)) {
          stat.dupes += 1;
          return;
        }
        if (stat.lastSeq > 0 && msg.seq > stat.lastSeq + 1) {
          stat.gaps += msg.seq - stat.lastSeq - 1;
        }
        stat.seen.add(msg.seq);
        stat.lastSeq = Math.max(stat.lastSeq, msg.seq);
        stat.latencies.push(Math.max(0, Date.now() - msg.ts));
      }
    } catch {
      // ignore
    }
  });

  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Client ${id} connect timeout`)), 10_000);
    ws.once("open", () => {
      clearTimeout(t);
      resolve();
    });
    ws.once("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
  });

  return stat;
}

async function main() {
  console.log(`[load] Connecting ${CLIENT_COUNT} WS clients to ${BASE_WS} (matchId=${MATCH_ID})...`);
  const clients: ClientStat[] = [];
  for (let i = 0; i < CLIENT_COUNT; i++) {
    clients.push(await connectClient(i));
  }
  console.log(`[load] All ${clients.length} clients connected.`);

  // Login as admin to trigger deterministic burst of balls
  const loginRes = await fetch(`${BASE_API}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!loginRes.ok) {
    throw new Error(`Admin login failed (${loginRes.status})`);
  }
  const { token } = (await loginRes.json()) as { token: string };

  const startSeq = clients[0].lastSeq;

  // Send first half of balls
  const firstHalf = Math.floor(BALLS_TO_SEND / 2);
  await fetch(`${BASE_API}/api/matches/${MATCH_ID}/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ count: firstHalf }),
  });

  await new Promise((r) => setTimeout(r, 800));

  // Drop 10 clients to test reconnect replay
  const dropCount = Math.min(10, clients.length);
  const droppedCursors: number[] = [];
  for (let i = 0; i < dropCount; i++) {
    droppedCursors.push(clients[i].lastSeq);
    clients[i].ws.close();
  }
  console.log(`[load] Dropped ${dropCount} clients. Sending remaining balls...`);

  // Send remaining balls while those 10 are offline
  await fetch(`${BASE_API}/api/matches/${MATCH_ID}/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ count: BALLS_TO_SEND - firstHalf }),
  });

  // Reconnect dropped clients with their exact `since` cursor
  for (let i = 0; i < dropCount; i++) {
    const prevSeen = clients[i].seen;
    const reconnected = await connectClient(i, droppedCursors[i]);
    // Merge previously seen set to verify no gaps or dupes across disconnect
    for (const s of prevSeen) reconnected.seen.add(s);
    clients[i] = reconnected;
  }

  await new Promise((r) => setTimeout(r, 1500));

  // Compare with REST ground truth log
  const restRes = await fetch(`${BASE_API}/api/matches/${MATCH_ID}/balls?since=${startSeq}`);
  const restJson = (await restRes.json()) as { balls: Array<{ seq: number }> };
  const expectedSeqs = restJson.balls.map((b) => b.seq);

  const allLatencies = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
  const totalDupes = clients.reduce((s, c) => s + c.dupes, 0);
  const totalGaps = clients.reduce((s, c) => s + c.gaps, 0);
  let missingFromRest = 0;
  for (const c of clients) {
    for (const seq of expectedSeqs) {
      if (!c.seen.has(seq)) missingFromRest += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        clients: CLIENT_COUNT,
        expectedBalls: expectedSeqs.length,
        droppedAndReconnected: dropCount,
        latencyMs: {
          p50: percentile(allLatencies, 50),
          p99: percentile(allLatencies, 99),
          max: allLatencies[allLatencies.length - 1] ?? 0,
        },
        duplicates: totalDupes,
        gaps: totalGaps,
        missingComparedToRest: missingFromRest,
      },
      null,
      2
    )
  );

  for (const c of clients) c.ws.close();
  if (missingFromRest > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[load] Failed:", err);
  process.exit(1);
});
