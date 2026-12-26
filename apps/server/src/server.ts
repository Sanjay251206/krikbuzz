import crypto from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import {
  answerFromBalls,
  buildScore,
  getOpenOver,
  getScriptForGame,
  runsToBucket,
  type GameState,
} from "@krikbuzz/rules";
import {
  AskRequestSchema,
  ChatRequestSchema,
  LoginRequestSchema,
  PredictionRequestSchema,
  SignupRequestSchema,
  SimulateRequestSchema,
  type BallMessage,
} from "@krikbuzz/schema";
import { routeAskQuestion } from "./ai.js";
import { createAuthHooks, hashPassword, signToken, verifyPassword, type JwtPayload } from "./auth.js";
import type { AppConfig } from "./config.js";
import type { Database } from "./db/index.js";
import { seedDatabase } from "./db/seed.js";
import { moderateChatMessage } from "./moderation.js";
import { SlidingWindowRateLimiter } from "./ratelimit.js";
import { getLeaderboard, MatchSimulator } from "./simulator.js";
import { RealtimeHub } from "./ws.js";

type AuthReq = FastifyRequest & { user?: JwtPayload | null };

export interface AppContext {
  app: FastifyInstance;
  hub: RealtimeHub;
  simulator: MatchSimulator;
  close: () => Promise<void>;
}

async function loadBallsSinceFromDb(
  db: Database,
  matchId: string,
  since: number,
  gameNo?: number
): Promise<{ balls: BallMessage[]; minSeq: number }> {
  const minRes = await db.query<{ min_seq: string | null }>(
    "SELECT MIN(seq)::text AS min_seq FROM balls WHERE match_id = $1",
    [matchId]
  );
  const minSeq = Number(minRes.rows[0]?.min_seq ?? 0);

  const params: unknown[] = [matchId, since];
  let sql = `SELECT match_id, seq, game_no, innings, over_no, ball_no, legal,
                    striker, non_striker, bowler, runs_bat, extra_type, extra_runs,
                    wicket, score, free_hit, ts
             FROM balls
             WHERE match_id = $1 AND seq > $2`;
  if (gameNo !== undefined) {
    params.push(gameNo);
    sql += ` AND game_no = $3`;
  }
  sql += ` ORDER BY seq ASC LIMIT 1500`;

  const res = await db.query<{
    match_id: string;
    seq: string | number;
    game_no: number;
    innings: number;
    over_no: number;
    ball_no: number;
    legal: boolean;
    striker: string;
    non_striker: string;
    bowler: string;
    runs_bat: number;
    extra_type: BallMessage["extraType"];
    extra_runs: number;
    wicket: BallMessage["wicket"];
    score: BallMessage["score"];
    free_hit: boolean;
    ts: string | number;
  }>(sql, params);

  const balls: BallMessage[] = res.rows.map((r) => ({
    type: "ball",
    matchId: r.match_id,
    seq: Number(r.seq),
    gameNo: Number(r.game_no),
    innings: Number(r.innings),
    over: Number(r.over_no),
    ball: Number(r.ball_no),
    legal: Boolean(r.legal),
    striker: r.striker,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: Number(r.runs_bat),
    extraType: r.extra_type ?? null,
    extraRuns: Number(r.extra_runs),
    wicket: r.wicket ?? null,
    score: r.score,
    ts: Number(r.ts),
    freeHit: Boolean(r.free_hit),
  }));

  return { balls, minSeq };
}

export async function buildApp(db: Database, config: AppConfig): Promise<AppContext> {
  await db.migrate();
  await seedDatabase(db, config);

  const app = Fastify({
    logger: false,
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });

  // CORS allow-list (never wildcard in production with credentials)
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const clean = origin.replace(/\/+$/, "");
      if (config.corsOrigins.includes("*") || config.corsOrigins.includes(clean)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  // Consistent error envelope — never leak stack traces
  app.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      console.error("[server] Error:", err instanceof Error ? err.message : err);
      return reply.code(500).send({
        error: { code: "INTERNAL_ERROR", message: "An internal error occurred." },
      });
    }
    return reply.code(status).send({
      error: {
        code: (err as { code?: string }).code ?? "BAD_REQUEST",
        message: status === 400 ? "Invalid request." : err instanceof Error ? err.message : "Request failed.",
      },
    });
  });

  app.setNotFoundHandler((_req, reply) => {
    return reply.code(404).send({
      error: { code: "NOT_FOUND", message: "Route not found." },
    });
  });

  const { optionalAuth, requireAuth, requireAdmin } = createAuthHooks(
    config.jwtSecret,
    config.clerkSecretKey,
    db
  );
  const chatLimiter = new SlidingWindowRateLimiter(5, 10_000, true); // 5 per 10s, rejected count
  const askLimiter = new SlidingWindowRateLimiter(20, 60_000, false);

  let simulatorRef: MatchSimulator;
  const hub = new RealtimeHub(
    (matchId) => simulatorRef.getSnapshot(matchId),
    (matchId, since) => loadBallsSinceFromDb(db, matchId, since)
  );
  simulatorRef = new MatchSimulator(db, hub, config, "demo");
  hub.attach(app.server);

  // ============================================================
  // Health Check
  // ============================================================
  app.get("/api/health", async () => {
    return { status: "ok" };
  });

  // ============================================================
  // Auth
  // ============================================================
  app.post("/api/auth/signup", async (req, reply) => {
    const parsed = SignupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: "VALIDATION_ERROR", message: "Provide a valid email, password (min 6 chars), and name." },
      });
    }
    const email = parsed.data.email.toLowerCase();
    const existing = await db.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rowCount > 0) {
      return reply.code(409).send({
        error: { code: "EMAIL_EXISTS", message: "An account with this email already exists." },
      });
    }

    const id = crypto.randomUUID();
    const passHash = await hashPassword(parsed.data.password);
    // Role is ALWAYS 'fan' on signup regardless of request body
    await db.query(
      `INSERT INTO users (id, email, name, pass_hash, role)
       VALUES ($1, $2, $3, $4, 'fan')`,
      [id, email, parsed.data.name, passHash]
    );

    const user = { id, email, name: parsed.data.name, role: "fan" as const };
    const token = signToken({ sub: id, email, name: user.name, role: user.role }, config.jwtSecret);
    return reply.code(201).send({ token, user });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: "VALIDATION_ERROR", message: "Provide email and password." },
      });
    }
    const email = parsed.data.email.toLowerCase();
    const res = await db.query<{
      id: string;
      email: string;
      name: string;
      pass_hash: string;
      role: "fan" | "admin";
    }>("SELECT id, email, name, pass_hash, role FROM users WHERE email = $1", [email]);
    const row = res.rows[0];
    if (!row || !(await verifyPassword(row.pass_hash, parsed.data.password))) {
      return reply.code(401).send({
        error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." },
      });
    }

    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    const token = signToken({ sub: user.id, email: user.email, name: user.name, role: user.role }, config.jwtSecret);
    return reply.code(200).send({ token, user });
  });

  // ============================================================
  // Matches & Balls
  // ============================================================
  app.get("/api/matches", async () => {
    const res = await db.query<{
      id: string;
      teams: [string, string];
      status: string;
      last_seq: string | number;
      game_no: number;
      state: GameState;
    }>("SELECT id, teams, status, last_seq, game_no, state FROM matches ORDER BY id ASC");

    const matches = res.rows.map((r) => ({
      id: r.id,
      teams: r.teams,
      status: r.status,
      score: buildScore(r.state.runs, r.state.wickets, r.state.legalBalls),
      gameNo: r.game_no,
      innings: r.state.innings,
      lastSeq: Number(r.last_seq),
      target: r.state.target,
    }));

    return { matches };
  });

  app.get<{ Params: { id: string } }>("/api/matches/:id/state", async (req, reply) => {
    const snapshot = await simulatorRef.getSnapshot(req.params.id);
    if (!snapshot) {
      return reply.code(404).send({
        error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
      });
    }
    return { state: snapshot };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    "/api/matches/:id/balls",
    async (req, reply) => {
      const matchId = req.params.id;
      const exists = await db.query("SELECT id FROM matches WHERE id = $1", [matchId]);
      if (exists.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }

      const sinceRaw = req.query.since ?? "0";
      const since = Number(sinceRaw);
      if (Number.isNaN(since) || since < 0 || !Number.isInteger(since)) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "since must be a non-negative integer." },
        });
      }

      const replay = await hub.getReplayBalls(matchId, since);
      return { balls: replay.balls };
    }
  );

  // Recent chat & commentary helpers for UI hydration
  app.get<{ Params: { id: string } }>("/api/matches/:id/chat", async (req, reply) => {
    const exists = await db.query("SELECT id FROM matches WHERE id = $1", [req.params.id]);
    if (exists.rowCount === 0) {
      return reply.code(404).send({
        error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
      });
    }
    const res = await db.query<{
      id: string;
      match_id: string;
      user_name: string;
      role: "fan" | "admin";
      text: string;
      ts: string | number;
    }>(
      `SELECT id, match_id, user_name, role, text, ts
       FROM chat WHERE match_id = $1
       ORDER BY ts DESC LIMIT 50`,
      [req.params.id]
    );
    return {
      messages: res.rows.reverse().map((r) => ({
        type: "chat" as const,
        id: r.id,
        matchId: r.match_id,
        userName: r.user_name,
        role: r.role,
        text: r.text,
        ts: Number(r.ts),
      })),
    };
  });

  app.get<{ Params: { id: string } }>("/api/matches/:id/commentary", async (req, reply) => {
    const exists = await db.query("SELECT id FROM matches WHERE id = $1", [req.params.id]);
    if (exists.rowCount === 0) {
      return reply.code(404).send({
        error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
      });
    }
    const res = await db.query<{
      match_id: string;
      seq: string | number;
      text: string;
      source: string;
      ts: string | number;
    }>(
      `SELECT match_id, seq, text, source, ts
       FROM commentary WHERE match_id = $1
       ORDER BY seq DESC LIMIT 40`,
      [req.params.id]
    );
    return {
      commentary: res.rows.map((r) => ({
        type: "commentary" as const,
        matchId: r.match_id,
        seq: Number(r.seq),
        text: r.text,
        source: r.source,
        ts: Number(r.ts),
      })),
    };
  });

  // ============================================================
  // Predictions & Leaderboard
  // ============================================================
  app.get<{ Params: { id: string } }>(
    "/api/matches/:id/predictions/me",
    { preHandler: requireAuth },
    async (req, reply) => {
      const user = (req as AuthReq).user!;
      const matchId = req.params.id;
      const mRes = await db.query<{ id: string }>("SELECT id FROM matches WHERE id = $1", [matchId]);
      if (mRes.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }
      const res = await db.query<{
        match_id: string;
        game_no: number;
        innings: number;
        over_no: number;
        bucket: "0-5" | "6-10" | "11+";
        points: number | null;
        over_status: "open" | "locked" | "scored" | "void" | null;
        over_runs: number | null;
      }>(
        `SELECT p.match_id, p.game_no, p.innings, p.over_no, p.bucket, p.points,
                o.status AS over_status, o.runs AS over_runs
         FROM predictions p
         LEFT JOIN overs o
           ON o.match_id = p.match_id AND o.game_no = p.game_no
          AND o.innings = p.innings AND o.over_no = p.over_no
         WHERE p.match_id = $1 AND p.user_id = $2
         ORDER BY p.created_at DESC
         LIMIT 20`,
        [matchId, user.sub]
      );
      return {
        predictions: res.rows.map((r) => ({
          matchId: r.match_id,
          gameNo: r.game_no,
          innings: r.innings,
          over: r.over_no,
          bucket: r.bucket,
          points: r.points,
          status: r.over_status ?? "open",
          actualRuns: r.over_status === "scored" ? r.over_runs : null,
          actualBucket:
            r.over_status === "scored" && r.over_runs !== null ? runsToBucket(r.over_runs) : null,
        })),
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/predictions",
    { preHandler: requireAuth },
    async (req, reply) => {
      const user = (req as AuthReq).user!;
      const matchId = req.params.id;
      const parsed = PredictionRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Provide valid innings, over, and bucket ('0-5', '6-10', '11+')." },
        });
      }

      const { innings, over, bucket } = parsed.data;

      try {
        const result = await db.withTransaction(async (tx) => {
          // Lock the match row to prevent races between predictions and bowling
          const mRes = await tx.query<{ id: string; state: GameState }>(
            "SELECT id, state FROM matches WHERE id = $1 FOR UPDATE",
            [matchId]
          );
          if (mRes.rowCount === 0) {
            return { code: 404 as const, error: "MATCH_NOT_FOUND", message: "Match not found." };
          }
          const openOver = getOpenOver(mRes.rows[0].state);
          if (openOver.innings !== innings || openOver.over !== over) {
            return {
              code: 409 as const,
              error: "OVER_LOCKED",
              message: `Only innings ${openOver.innings}, over ${openOver.over} is currently open for predictions.`,
            };
          }

          // Check explicit over row lock
          const overRes = await tx.query<{ status: string }>(
            `SELECT status FROM overs
             WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4
             FOR UPDATE`,
            [matchId, openOver.gameNo, innings, over]
          );
          if (overRes.rows[0] && overRes.rows[0].status !== "open") {
            return {
              code: 409 as const,
              error: "OVER_LOCKED",
              message: "This over is already locked.",
            };
          }

          // Insert prediction (unique constraint prevents duplicates under concurrency)
          const id = crypto.randomUUID();
          const ins = await tx.query(
            `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over_no, bucket)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, match_id, game_no, innings, over_no) DO NOTHING
             RETURNING id`,
            [id, user.sub, matchId, openOver.gameNo, innings, over, bucket]
          );
          if (ins.rowCount === 0) {
            return {
              code: 409 as const,
              error: "DUPLICATE_PREDICTION",
              message: "You already predicted this over.",
            };
          }

          return {
            code: 201 as const,
            prediction: {
              id,
              matchId,
              gameNo: openOver.gameNo,
              innings,
              over,
              bucket,
              points: null,
              status: "open" as const,
            },
          };
        });

        if (result.code !== 201) {
          return reply.code(result.code).send({
            error: { code: result.error, message: result.message },
          });
        }
        return reply.code(201).send({ prediction: result.prediction });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === "23505") {
          return reply.code(409).send({
            error: { code: "DUPLICATE_PREDICTION", message: "You already predicted this over." },
          });
        }
        throw err;
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/matches/:id/leaderboard",
    { preHandler: optionalAuth },
    async (req, reply) => {
      const matchId = req.params.id;
      const mRes = await db.query("SELECT id FROM matches WHERE id = $1", [matchId]);
      if (mRes.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }
      const user = (req as AuthReq).user;
      return getLeaderboard(db, matchId, user?.sub ?? null);
    }
  );

  // ============================================================
  // Fan Chat (rate limit + moderation)
  // ============================================================
  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/chat",
    { preHandler: requireAuth },
    async (req, reply) => {
      const user = (req as AuthReq).user!;
      const matchId = req.params.id;

      const mRes = await db.query("SELECT id FROM matches WHERE id = $1", [matchId]);
      if (mRes.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }

      // Sliding window rate limit: 5 messages per 10 s per user (rejected ones count!)
      const rl = chatLimiter.allow(`${user.sub}:${matchId}`);
      if (!rl.allowed) {
        return reply.code(429).send({
          error: {
            code: "RATE_LIMITED",
            message: "Too many messages. Please wait a few seconds before sending again.",
          },
        });
      }

      const parsed = ChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Message must be between 1 and 200 characters." },
        });
      }

      const mod = await moderateChatMessage(parsed.data.text, config);
      if (!mod.allow) {
        return reply.code(422).send({
          error: {
            code: "MODERATION_REJECTED",
            message: `Message blocked by moderation (${mod.category}). Please keep chat respectful.`,
          },
        });
      }

      const id = crypto.randomUUID();
      const ts = Date.now();
      await db.query(
        `INSERT INTO chat (id, match_id, user_id, user_name, role, text, ts)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, matchId, user.sub, user.name, user.role, parsed.data.text, ts]
      );

      const chatMsg = {
        type: "chat" as const,
        id,
        matchId,
        userName: user.name,
        role: user.role,
        text: parsed.data.text,
        ts,
      };
      hub.broadcast(matchId, chatMsg);

      return reply.code(201).send({ message: chatMsg });
    }
  );

  // ============================================================
  // Ask the Match (grounded AI Q&A with receipts)
  // ============================================================
  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/ask",
    { preHandler: requireAuth },
    async (req, reply) => {
      const user = (req as AuthReq).user!;
      const matchId = req.params.id;

      const rl = askLimiter.allow(user.sub);
      if (!rl.allowed) {
        return reply.code(429).send({
          error: { code: "RATE_LIMITED", message: "Too many questions. Please wait a moment." },
        });
      }

      const parsed = AskRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "Provide a question between 1 and 300 characters." },
        });
      }

      const mRes = await db.query<{ game_no: number; teams: [string, string]; state: GameState }>(
        "SELECT game_no, teams, state FROM matches WHERE id = $1",
        [matchId]
      );
      if (mRes.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }

      const matchRow = mRes.rows[0];
      const script = getScriptForGame(matchRow.game_no);
      const knownPlayers = [...script.teamA.players, ...script.teamB.players];
      const { balls } = await loadBallsSinceFromDb(db, matchId, 0, matchRow.game_no);

      const { call, source } = await routeAskQuestion(parsed.data.question, knownPlayers, config);
      const stats = answerFromBalls(balls, call, matchRow.teams, matchRow.state.target);

      return {
        answer: stats.answer,
        tool: call.tool,
        source,
        asOfSeq: stats.asOfSeq,
        evidence: stats.evidence,
      };
    }
  );

  // ============================================================
  // Admin Simulate
  // ============================================================
  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/simulate",
    { preHandler: requireAdmin },
    async (req, reply) => {
      const matchId = req.params.id;
      const mRes = await db.query("SELECT id FROM matches WHERE id = $1", [matchId]);
      if (mRes.rowCount === 0) {
        return reply.code(404).send({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." },
        });
      }

      const parsed = SimulateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: "count must be an integer between 1 and 60." },
        });
      }

      const count = parsed.data?.count ?? 1;
      const balls = await simulatorRef.enqueue(count, matchId);
      return { count: balls.length, balls };
    }
  );

  return {
    app,
    hub,
    simulator: simulatorRef,
    async close() {
      simulatorRef.stop();
      hub.close();
      await app.close();
      await db.close();
    },
  };
}
