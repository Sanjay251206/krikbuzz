import {
  applyDelivery,
  createNewGame,
  getOpenOver,
  pickWeightedDelivery,
  runsToBucket,
  scorePrediction,
  toStateSnapshot,
  type GameState,
} from "@krikbuzz/rules";
import type { BallMessage, LeaderboardEntry, MatchStateSnapshot } from "@krikbuzz/schema";
import type { AppConfig } from "./config.js";
import type { Database, DbClient } from "./db/index.js";
import { generateCommentary, templateCommentary } from "./ai.js";
import type { RealtimeHub } from "./ws.js";

const SIMULATOR_LOCK_KEY = 420042; // Postgres advisory lock key

interface MatchRow {
  id: string;
  teams: [string, string];
  status: "live" | "innings_break" | "completed" | "scheduled";
  last_seq: string | number;
  game_no: number;
  state: GameState;
}

export async function getLeaderboard(
  db: Database,
  matchId: string,
  meUserId?: string | null
): Promise<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null }> {
  const res = await db.query<{
    user_id: string;
    name: string;
    points: number;
    exact: number;
    played: number;
  }>(
    `SELECT l.user_id, u.name, l.points, l.exact, l.played
     FROM leaderboard l
     JOIN users u ON u.id = l.user_id
     WHERE l.match_id = $1
     ORDER BY l.points DESC, l.exact DESC, l.reached_at ASC
     LIMIT 100`,
    [matchId]
  );

  const leaderboard: LeaderboardEntry[] = [];
  let me: LeaderboardEntry | null = null;
  res.rows.forEach((row, idx) => {
    const entry: LeaderboardEntry = {
      rank: idx + 1,
      name: row.name,
      points: Number(row.points),
      exact: Number(row.exact),
      played: Number(row.played),
    };
    leaderboard.push(entry);
    if (meUserId && row.user_id === meUserId) {
      me = entry;
    }
  });

  // If requesting user isn't in top 100, compute their rank separately
  if (meUserId && !me) {
    const meRes = await db.query<{
      name: string;
      points: number;
      exact: number;
      played: number;
      reached_at: string;
    }>(
      `SELECT u.name, l.points, l.exact, l.played, l.reached_at
       FROM leaderboard l
       JOIN users u ON u.id = l.user_id
       WHERE l.match_id = $1 AND l.user_id = $2`,
      [matchId, meUserId]
    );
    if (meRes.rows[0]) {
      const m = meRes.rows[0];
      const rankRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM leaderboard
         WHERE match_id = $1
           AND (points > $2 OR (points = $2 AND exact > $3)
                OR (points = $2 AND exact = $3 AND reached_at < $4))`,
        [matchId, m.points, m.exact, m.reached_at]
      );
      me = {
        rank: Number(rankRes.rows[0]?.cnt ?? 0) + 1,
        name: m.name,
        points: Number(m.points),
        exact: Number(m.exact),
        played: Number(m.played),
      };
    }
  }

  return { leaderboard, me };
}

export class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly db: Database,
    private readonly hub: RealtimeHub,
    private readonly config: AppConfig,
    private readonly matchId = "demo"
  ) {}

  async initCache(): Promise<void> {
    const res = await this.db.query<{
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
    }>(
      `SELECT match_id, seq, game_no, innings, over_no, ball_no, legal,
              striker, non_striker, bowler, runs_bat, extra_type, extra_runs,
              wicket, score, free_hit, ts
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 1500`,
      [this.matchId]
    );
    const ordered: BallMessage[] = res.rows.reverse().map((r) => ({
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
    this.hub.seedCache(this.matchId, ordered);
  }

  async start(): Promise<void> {
    await this.initCache();
    if (!this.config.simulatorEnabled) return;

    const acquired = await this.db.tryAdvisoryLock(SIMULATOR_LOCK_KEY);
    if (!acquired) {
      console.log("[simulator] Another instance holds the bowling lock. Standing by.");
      return;
    }

    this.stopped = false;
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.enqueue(1).finally(() => {
        this.scheduleNext();
      });
    }, this.config.simulatorIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Serializes timer ticks and manual admin simulate calls on ONE queue
   * so balls can never collide or interleave.
   */
  enqueue(count = 1, targetMatchId = this.matchId): Promise<BallMessage[]> {
    const task = this.queue.then(async () => {
      const results: BallMessage[] = [];
      for (let i = 0; i < count; i++) {
        const ball = await this.bowlOne(targetMatchId);
        if (ball) results.push(ball);
      }
      return results;
    });
    this.queue = task.catch(() => {});
    return task;
  }

  private async bowlOne(matchId: string): Promise<BallMessage | null> {
    const ts = Date.now();
    let overResultEvent: {
      gameNo: number;
      innings: number;
      over: number;
      runs: number;
      status: "scored" | "void";
    } | null = null;
    let shouldBroadcastLeaderboard = false;
    let minKeptGameNo: number | null = null;

    // 1. Atomic transaction: lock match row, increment last_seq, insert ball, update state, lock/score overs
    const committed = await this.db.withTransaction(async (tx: DbClient) => {
      const mRes = await tx.query<MatchRow>(
        `SELECT id, teams, status, last_seq, game_no, state
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [matchId]
      );
      if (mRes.rowCount === 0) return null;
      const row = mRes.rows[0];
      const currentState: GameState = row.state ?? createNewGame(matchId, row.game_no, Number(row.last_seq));
      const nextSeq = Number(row.last_seq) + 1;

      const input = pickWeightedDelivery(currentState);
      const outcome = applyDelivery(currentState, input, nextSeq, ts);
      const ball = outcome.ball;
      const nextState = outcome.nextState;

      // Ensure current over row is LOCKED before recording the delivery
      await tx.query(
        `INSERT INTO overs (match_id, game_no, innings, over_no, status, runs)
         VALUES ($1, $2, $3, $4, 'locked', 0)
         ON CONFLICT (match_id, game_no, innings, over_no)
         DO UPDATE SET status = CASE WHEN overs.status = 'open' THEN 'locked' ELSE overs.status END,
                       updated_at = NOW()`,
        [matchId, ball.gameNo, ball.innings, ball.over]
      );

      // Insert ball record
      await tx.query(
        `INSERT INTO balls (
           match_id, seq, game_no, innings, over_no, ball_no, legal,
           striker, non_striker, bowler, runs_bat, extra_type, extra_runs,
           wicket, score, free_hit, ts
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17)`,
        [
          matchId,
          ball.seq,
          ball.gameNo,
          ball.innings,
          ball.over,
          ball.ball,
          ball.legal,
          ball.striker,
          ball.nonStriker,
          ball.bowler,
          ball.runsBat,
          ball.extraType,
          ball.extraRuns,
          ball.wicket ? JSON.stringify(ball.wicket) : null,
          JSON.stringify(ball.score),
          Boolean(ball.freeHit),
          ball.ts,
        ]
      );

      // Update match row
      await tx.query(
        `UPDATE matches
         SET teams = $2::jsonb,
             status = 'live',
             last_seq = $3,
             game_no = $4,
             state = $5::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [matchId, JSON.stringify(nextState.teams), nextSeq, nextState.gameNo, JSON.stringify(nextState)]
      );

      // Ensure next open over row exists as 'open'
      const openOver = getOpenOver(nextState);
      await tx.query(
        `INSERT INTO overs (match_id, game_no, innings, over_no, status, runs)
         VALUES ($1, $2, $3, $4, 'open', 0)
         ON CONFLICT (match_id, game_no, innings, over_no) DO NOTHING`,
        [matchId, openOver.gameNo, openOver.innings, openOver.over]
      );

      // Score completed over (once only!) or void incomplete over at innings end
      if (outcome.overCompleted && outcome.completedOver) {
        const co = outcome.completedOver;
        const sumRes = await tx.query<{ total: string }>(
          `SELECT COALESCE(SUM(runs_bat + extra_runs), 0)::text AS total
           FROM balls
           WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4`,
          [matchId, co.gameNo, co.innings, co.over]
        );
        const totalRuns = Number(sumRes.rows[0]?.total ?? 0);
        const scored = await this.scoreOverInTx(tx, matchId, co.gameNo, co.innings, co.over, totalRuns);
        if (scored) {
          overResultEvent = {
            gameNo: co.gameNo,
            innings: co.innings,
            over: co.over,
            runs: totalRuns,
            status: "scored",
          };
          shouldBroadcastLeaderboard = true;
        }
      } else if (outcome.inningsEnded) {
        // Void the incomplete over where the innings ended early (e.g. 10 wkts or target chased)
        await tx.query(
          `UPDATE overs SET status = 'void', updated_at = NOW()
           WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4 AND status IN ('open','locked')`,
          [matchId, ball.gameNo, ball.innings, ball.over]
        );
        overResultEvent = {
          gameNo: ball.gameNo,
          innings: ball.innings,
          over: ball.over,
          runs: 0,
          status: "void",
        };
      }

      // Retention policy: keep last N demo games
      if (outcome.gameEnded && matchId === "demo") {
        const keepFrom = nextState.gameNo - this.config.demoRetentionGames + 1;
        if (keepFrom > 1) {
          minKeptGameNo = keepFrom;
          await tx.query("DELETE FROM balls WHERE match_id = $1 AND game_no < $2", [
            matchId,
            keepFrom,
          ]);
        }
      }

      return { ball, nextState };
    });

    if (!committed) return null;

    // 2. Publish ball ONLY AFTER commit — never blocked by commentary or extras!
    this.hub.broadcast(matchId, committed.ball);

    if (minKeptGameNo !== null) {
      this.hub.pruneCacheBelowGame(matchId, minKeptGameNo);
    }

    if (overResultEvent !== null) {
      const ev: {
        gameNo: number;
        innings: number;
        over: number;
        runs: number;
        status: "scored" | "void";
      } = overResultEvent;
      this.hub.broadcast(matchId, {
        type: "over_result",
        matchId,
        gameNo: ev.gameNo,
        innings: ev.innings,
        over: ev.over,
        runs: ev.runs,
        bucket: ev.status === "scored" ? runsToBucket(ev.runs) : null,
        status: ev.status,
        ts: Date.now(),
      });
    }

    if (shouldBroadcastLeaderboard) {
      void getLeaderboard(this.db, matchId).then(({ leaderboard }) => {
        this.hub.broadcast(matchId, {
          type: "leaderboard",
          matchId,
          // Push top 20 on WS to save egress bandwidth (full top 100 available via REST)
          leaderboard: leaderboard.slice(0, 20),
          ts: Date.now(),
        });
      }).catch(() => {});
    }

    // 3. Fire-and-forget commentary (NEVER delays the ball message)
    void this.emitCommentary(matchId, committed.ball);

    return committed.ball;
  }

  private async scoreOverInTx(
    tx: DbClient,
    matchId: string,
    gameNo: number,
    innings: number,
    overNo: number,
    actualRuns: number
  ): Promise<boolean> {
    // Only score if not already scored/void (idempotent lock)
    const upd = await tx.query<{ status: string }>(
      `UPDATE overs
       SET status = 'scored', runs = $5, updated_at = NOW()
       WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4
         AND status IN ('open', 'locked')
       RETURNING status`,
      [matchId, gameNo, innings, overNo, actualRuns]
    );
    if (upd.rowCount === 0) return false;

    const preds = await tx.query<{
      id: string;
      user_id: string;
      bucket: "0-5" | "6-10" | "11+";
    }>(
      `SELECT id, user_id, bucket
       FROM predictions
       WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4
         AND points IS NULL`,
      [matchId, gameNo, innings, overNo]
    );

    for (const p of preds.rows) {
      const scored = scorePrediction(p.bucket, actualRuns);
      await tx.query("UPDATE predictions SET points = $2 WHERE id = $1", [p.id, scored.points]);
      await tx.query(
        `INSERT INTO leaderboard (match_id, user_id, points, exact, played, reached_at)
         VALUES ($1, $2, $3, $4, 1, NOW())
         ON CONFLICT (match_id, user_id) DO UPDATE SET
           points = leaderboard.points + EXCLUDED.points,
           exact = leaderboard.exact + EXCLUDED.exact,
           played = leaderboard.played + 1,
           reached_at = CASE WHEN EXCLUDED.points > 0 THEN NOW() ELSE leaderboard.reached_at END`,
        [matchId, p.user_id, scored.points, scored.exact ? 1 : 0]
      );
    }

    return true;
  }

  private async emitCommentary(matchId: string, ball: BallMessage): Promise<void> {
    try {
      const result = await generateCommentary(ball, this.db, this.config);
      const ts = Date.now();
      await this.db
        .query(
          `INSERT INTO commentary (match_id, seq, text, source, ts)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (match_id, seq) DO NOTHING`,
          [matchId, ball.seq, result.text, result.source, ts]
        )
        .catch(() => {});

      this.hub.broadcast(matchId, {
        type: "commentary",
        matchId,
        seq: ball.seq,
        text: result.text,
        source: result.source,
        ts,
      });
    } catch {
      const fallback = templateCommentary(ball);
      this.hub.broadcast(matchId, {
        type: "commentary",
        matchId,
        seq: ball.seq,
        text: fallback,
        source: "template",
        ts: Date.now(),
      });
    }
  }

  async getSnapshot(matchId: string): Promise<MatchStateSnapshot | null> {
    const res = await this.db.query<MatchRow>(
      "SELECT id, teams, status, last_seq, game_no, state FROM matches WHERE id = $1",
      [matchId]
    );
    if (res.rowCount === 0) return null;
    const row = res.rows[0];
    return toStateSnapshot(row.state, this.hub.getConnectedCount(matchId), Date.now());
  }
}
