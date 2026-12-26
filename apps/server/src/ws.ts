import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { BallMessage, MatchStateSnapshot, WsMessage } from "@krikbuzz/schema";

const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB backpressure cap
const HEARTBEAT_INTERVAL_MS = 25_000;
const RING_BUFFER_SIZE = 1500; // Holds ~5 full T20 games in memory (zero DB hits on reconnect)

interface ClientMeta {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  buffer: Array<{ seq: number | null; raw: string }>;
  lastSentSeq: number;
}

export class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private rooms = new Map<string, Set<ClientMeta>>();
  private ballCache = new Map<string, BallMessage[]>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly getStateSnapshot: (matchId: string) => Promise<MatchStateSnapshot | null>,
    private readonly loadBallsFromDb: (
      matchId: string,
      since: number
    ) => Promise<{ balls: BallMessage[]; minSeq: number }>
  ) {}

  attach(server: Server): void {
    this.wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: false, // Compression OFF to save CPU on Render Free
      maxPayload: 16 * 1024,
    });

    server.on("upgrade", (req: IncomingMessage, socket, head) => {
      try {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (url.pathname !== "/ws") {
          socket.destroy();
          return;
        }
        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          this.wss!.emit("connection", ws, req);
        });
      } catch {
        socket.destroy();
      }
    });

    this.wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
      void this.handleConnection(ws, req);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (client.ws.readyState !== WebSocket.OPEN) {
            room.delete(client);
            continue;
          }
          if (!client.isAlive) {
            client.ws.terminate();
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {
            room.delete(client);
          }
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const matchId = url.searchParams.get("matchId")?.trim() || "demo";
    const sinceParam = url.searchParams.get("since");
    const hasSince = sinceParam !== null && sinceParam !== "";
    const since = hasSince ? Number(sinceParam) : NaN;

    const meta: ClientMeta = {
      ws,
      matchId,
      isAlive: true,
      replaying: true, // Buffer live balls until replay completes
      buffer: [],
      lastSentSeq: 0,
    };

    // 1. Join room immediately so no live ball can slip through the gap
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(meta);

    ws.on("pong", () => {
      meta.isAlive = true;
    });

    ws.on("message", (data) => {
      try {
        const text = data.toString();
        const parsed = JSON.parse(text) as { type?: string; ts?: number };
        if (parsed.type === "ping") {
          this.sendRaw(
            meta,
            JSON.stringify({ type: "pong", ts: parsed.ts ?? Date.now(), serverTs: Date.now() })
          );
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    const cleanup = () => {
      meta.buffer = [];
      const r = this.rooms.get(matchId);
      if (r) {
        r.delete(meta);
        if (r.size === 0) this.rooms.delete(matchId);
      }
    };
    ws.on("close", cleanup);
    ws.on("error", cleanup);

    try {
      const snapshot = await this.getStateSnapshot(matchId);
      if (!snapshot) {
        ws.close(4404, "Unknown match");
        return;
      }

      if (!hasSince || Number.isNaN(since) || since < 0) {
        // No cursor: send snapshot state then go live
        meta.lastSentSeq = snapshot.lastSeq;
        this.sendRaw(
          meta,
          JSON.stringify({
            type: "state",
            matchId,
            state: { ...snapshot, connectedFans: this.getConnectedCount(matchId) },
            ts: Date.now(),
          })
        );
      } else {
        // Cursor provided: serve from in-memory ring buffer first, fallback to DB
        const { balls, minSeq, stale } = await this.getReplayBalls(matchId, since);
        if (stale) {
          // Cursor older than retention: send reset + snapshot
          meta.lastSentSeq = snapshot.lastSeq;
          this.sendRaw(
            meta,
            JSON.stringify({
              type: "reset",
              matchId,
              reason: "cursor_older_than_retention",
              minSeq,
              state: { ...snapshot, connectedFans: this.getConnectedCount(matchId) },
              ts: Date.now(),
            })
          );
        } else {
          // Replay balls after `since` in strict seq order
          for (const ball of balls) {
            if (ball.seq > meta.lastSentSeq) {
              this.sendRaw(meta, JSON.stringify(ball));
              meta.lastSentSeq = ball.seq;
            }
          }
        }
      }

      // 3. Flush buffered live messages, skipping duplicates already sent
      for (const item of meta.buffer) {
        if (item.seq !== null && item.seq <= meta.lastSentSeq) continue;
        this.sendRaw(meta, item.raw);
        if (item.seq !== null) meta.lastSentSeq = item.seq;
      }
      meta.buffer = [];
      meta.replaying = false;
    } catch {
      ws.close(1011, "Replay failed");
    }
  }

  private sendRaw(meta: ClientMeta, raw: string): void {
    if (meta.ws.readyState !== WebSocket.OPEN) return;
    if (meta.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // Backpressure guard: drop slow client so memory stays safe
      meta.ws.terminate();
      return;
    }
    try {
      meta.ws.send(raw);
    } catch {
      meta.ws.terminate();
    }
  }

  // Record a ball into the in-memory ring buffer (and trim old games)
  cacheBall(ball: BallMessage): void {
    let list = this.ballCache.get(ball.matchId);
    if (!list) {
      list = [];
      this.ballCache.set(ball.matchId, list);
    }
    // Keep strictly ordered and deduplicated
    if (list.length === 0 || ball.seq > list[list.length - 1].seq) {
      list.push(ball);
      if (list.length > RING_BUFFER_SIZE) {
        list.splice(0, list.length - RING_BUFFER_SIZE);
      }
    }
  }

  // Seed cache on startup from DB
  seedCache(matchId: string, balls: BallMessage[]): void {
    this.ballCache.set(matchId, balls.slice(-RING_BUFFER_SIZE));
  }

  // Prune cached balls belonging to evicted games
  pruneCacheBelowGame(matchId: string, minGameNo: number): void {
    const list = this.ballCache.get(matchId);
    if (!list) return;
    const filtered = list.filter((b) => b.gameNo >= minGameNo);
    this.ballCache.set(matchId, filtered);
  }

  async getReplayBalls(
    matchId: string,
    since: number
  ): Promise<{ balls: BallMessage[]; minSeq: number; stale: boolean }> {
    const cached = this.ballCache.get(matchId) ?? [];
    if (cached.length > 0) {
      const oldestSeq = cached[0].seq;
      const latestSeq = cached[cached.length - 1].seq;

      // Serve directly from memory if `since` is within the cached window
      if (since === 0) {
        return { balls: cached, minSeq: oldestSeq, stale: false };
      }
      if (since >= oldestSeq - 1 && since <= latestSeq) {
        return {
          balls: cached.filter((b) => b.seq > since),
          minSeq: oldestSeq,
          stale: false,
        };
      }
      if (since > latestSeq) {
        return { balls: [], minSeq: oldestSeq, stale: false };
      }
    }

    // Fallback to DB (e.g. cold cache after restart)
    const { balls, minSeq } = await this.loadBallsFromDb(matchId, since);
    if (since > 0 && minSeq > 0 && since < minSeq - 1) {
      return { balls: [], minSeq, stale: true };
    }
    return { balls, minSeq, stale: false };
  }

  /**
   * Serializes a message ONCE and fans it out to every socket in the match room.
   */
  broadcast(matchId: string, msg: WsMessage): void {
    const raw = JSON.stringify(msg);
    const seq = msg.type === "ball" ? msg.seq : null;

    if (msg.type === "ball") {
      this.cacheBall(msg);
    }

    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    for (const meta of room) {
      if (meta.replaying) {
        meta.buffer.push({ seq, raw });
        continue;
      }
      if (seq !== null && seq <= meta.lastSentSeq) continue;
      this.sendRaw(meta, raw);
      if (seq !== null) meta.lastSentSeq = seq;
    }
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      for (const room of this.rooms.values()) {
        for (const meta of room) {
          try {
            meta.ws.close();
          } catch {
            // ignore
          }
        }
      }
      this.rooms.clear();
      this.wss.close();
      this.wss = null;
    }
  }
}
