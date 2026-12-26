import { z } from "zod";

// Error envelope shared across all REST endpoints
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

// Roles
export const RoleSchema = z.enum(["fan", "admin"]);
export type Role = z.infer<typeof RoleSchema>;

export const PublicUserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  role: RoleSchema,
});
export type PublicUser = z.infer<typeof PublicUserSchema>;

// Auth endpoints
export const SignupRequestSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
  // Note: role is intentionally ignored by the server on signup
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthResponseSchema = z.object({
  token: z.string(),
  user: PublicUserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

// Cricket score and ball message (identical shape in REST and WS)
export const ExtraTypeSchema = z.enum(["wide", "noball", "bye", "legbye"]);
export type ExtraType = z.infer<typeof ExtraTypeSchema>;

export const WicketTypeSchema = z.enum([
  "bowled",
  "caught",
  "lbw",
  "run_out",
  "stumped",
  "hit_wicket",
]);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const WicketSchema = z.object({
  type: WicketTypeSchema,
  playerOut: z.string(),
  fielder: z.string().nullable().optional(),
});
export type Wicket = z.infer<typeof WicketSchema>;

export const ScoreSchema = z.object({
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  overs: z.string(),
  runRate: z.number().min(0),
});
export type Score = z.infer<typeof ScoreSchema>;

export const BallMessageSchema = z.object({
  type: z.literal("ball"),
  matchId: z.string(),
  seq: z.number().int().positive(),
  gameNo: z.number().int().positive(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  ball: z.number().int().min(1),
  legal: z.boolean(),
  striker: z.string(),
  nonStriker: z.string(),
  bowler: z.string(),
  runsBat: z.number().int().min(0).max(6),
  extraType: ExtraTypeSchema.nullable(),
  extraRuns: z.number().int().min(0).max(5),
  wicket: WicketSchema.nullable(),
  score: ScoreSchema,
  ts: z.number().int(),
  freeHit: z.boolean().optional(),
});
export type BallMessage = z.infer<typeof BallMessageSchema>;

// Rich match snapshot sent in `state` and `reset` WS messages
export const BatterSnapshotSchema = z.object({
  name: z.string(),
  runs: z.number().int(),
  balls: z.number().int(),
  fours: z.number().int(),
  sixes: z.number().int(),
  out: z.boolean(),
  dismissal: z.string().nullable(),
});

export const BowlerSnapshotSchema = z.object({
  name: z.string(),
  legalBalls: z.number().int(),
  overs: z.string(),
  runsConceded: z.number().int(),
  wickets: z.number().int(),
  economy: z.number(),
});

export const MatchSummarySchema = z.object({
  id: z.string(),
  teams: z.tuple([z.string(), z.string()]),
  status: z.enum(["live", "innings_break", "completed", "scheduled"]),
  score: ScoreSchema,
  gameNo: z.number().int().optional(),
  innings: z.number().int().optional(),
  lastSeq: z.number().int().optional(),
  target: z.number().int().nullable().optional(),
});
export type MatchSummary = z.infer<typeof MatchSummarySchema>;

export const OpenOverSchema = z.object({
  gameNo: z.number().int(),
  innings: z.number().int(),
  over: z.number().int(),
  ballsUntilLock: z.number().int().min(0),
});

export const MatchStateSnapshotSchema = z.object({
  matchId: z.string(),
  teams: z.tuple([z.string(), z.string()]),
  battingTeam: z.string(),
  bowlingTeam: z.string(),
  status: z.enum(["live", "innings_break", "completed"]),
  gameNo: z.number().int(),
  innings: z.number().int(),
  lastSeq: z.number().int(),
  target: z.number().int().nullable(),
  freeHit: z.boolean(),
  score: ScoreSchema,
  striker: BatterSnapshotSchema.nullable(),
  nonStriker: BatterSnapshotSchema.nullable(),
  bowler: BowlerSnapshotSchema.nullable(),
  lastSixBalls: z.array(BallMessageSchema),
  openOver: OpenOverSchema.nullable(),
  innings1Score: ScoreSchema.nullable(),
  resultText: z.string().nullable(),
  connectedFans: z.number().int().optional(),
  ts: z.number().int(),
});
export type MatchStateSnapshot = z.infer<typeof MatchStateSnapshotSchema>;

// Prediction schemas
export const PredictionBucketSchema = z.enum(["0-5", "6-10", "11+"]);
export type PredictionBucket = z.infer<typeof PredictionBucketSchema>;

export const PredictionRequestSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: PredictionBucketSchema,
});
export type PredictionRequest = z.infer<typeof PredictionRequestSchema>;

export const PredictionRecordSchema = z.object({
  matchId: z.string(),
  gameNo: z.number().int(),
  innings: z.number().int(),
  over: z.number().int(),
  bucket: PredictionBucketSchema,
  points: z.number().int().nullable(),
  actualRuns: z.number().int().nullable().optional(),
  actualBucket: PredictionBucketSchema.nullable().optional(),
  status: z.enum(["open", "locked", "scored", "void"]).optional(),
});
export type PredictionRecord = z.infer<typeof PredictionRecordSchema>;

export const LeaderboardEntrySchema = z.object({
  rank: z.number().int().positive(),
  name: z.string(),
  points: z.number().int().min(0),
  exact: z.number().int().min(0),
  played: z.number().int().min(0),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;

export const LeaderboardResponseSchema = z.object({
  leaderboard: z.array(LeaderboardEntrySchema),
  me: LeaderboardEntrySchema.nullable(),
});
export type LeaderboardResponse = z.infer<typeof LeaderboardResponseSchema>;

// Chat schemas
export const ChatRequestSchema = z.object({
  text: z.string().trim().min(1).max(200),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export const ChatMessageSchema = z.object({
  type: z.literal("chat"),
  id: z.string(),
  matchId: z.string(),
  userName: z.string(),
  role: RoleSchema,
  text: z.string(),
  ts: z.number().int(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

// AI Moderation result schema
export const ModerationResultSchema = z.object({
  allow: z.boolean(),
  category: z.enum(["ok", "profanity", "hate", "harassment", "spam", "other"]),
});
export type ModerationResult = z.infer<typeof ModerationResultSchema>;

// Ask the match schemas
export const AskRequestSchema = z.object({
  question: z.string().trim().min(1).max(300),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

export const AskToolNameSchema = z.enum([
  "score",
  "run_rate",
  "required_rate",
  "top_scorer",
  "batter_stats",
  "bowler_stats",
  "best_bowler",
  "partnership",
  "fall_of_wickets",
  "over_summary",
  "last_n_balls",
  "boundaries",
  "refuse",
]);
export type AskToolName = z.infer<typeof AskToolNameSchema>;

export const AskToolCallSchema = z.object({
  tool: AskToolNameSchema,
  player: z.string().max(80).optional(),
  over: z.number().int().min(1).max(20).optional(),
  innings: z.number().int().min(1).max(2).optional(),
  count: z.number().int().min(1).max(20).optional(),
  reason: z.string().max(100).optional(),
});
export type AskToolCall = z.infer<typeof AskToolCallSchema>;

export const AskResponseSchema = z.object({
  answer: z.string(),
  tool: AskToolNameSchema.optional(),
  source: z.enum(["keyword", "gemini", "groq", "refused"]).optional(),
  asOfSeq: z.number().int().optional(),
  evidence: z.array(z.number().int()).optional(),
});
export type AskResponse = z.infer<typeof AskResponseSchema>;

// Simulate endpoint (admin only)
export const SimulateRequestSchema = z
  .object({
    count: z.number().int().min(1).max(60).optional(),
  })
  .optional();
export type SimulateRequest = z.infer<typeof SimulateRequestSchema>;

// WebSocket message union
export const WsStateMessageSchema = z.object({
  type: z.literal("state"),
  matchId: z.string(),
  state: MatchStateSnapshotSchema,
  ts: z.number().int(),
});

export const WsResetMessageSchema = z.object({
  type: z.literal("reset"),
  matchId: z.string(),
  reason: z.string(),
  minSeq: z.number().int(),
  state: MatchStateSnapshotSchema,
  ts: z.number().int(),
});

export const WsCommentaryMessageSchema = z.object({
  type: z.literal("commentary"),
  matchId: z.string(),
  seq: z.number().int(),
  text: z.string(),
  source: z.enum(["gemini", "groq", "template", "cache"]),
  ts: z.number().int(),
});

export const WsOverResultMessageSchema = z.object({
  type: z.literal("over_result"),
  matchId: z.string(),
  gameNo: z.number().int(),
  innings: z.number().int(),
  over: z.number().int(),
  runs: z.number().int(),
  bucket: PredictionBucketSchema.nullable(),
  status: z.enum(["scored", "void"]),
  ts: z.number().int(),
});

export const WsLeaderboardMessageSchema = z.object({
  type: z.literal("leaderboard"),
  matchId: z.string(),
  leaderboard: z.array(LeaderboardEntrySchema),
  ts: z.number().int(),
});

export const WsSummaryMessageSchema = z.object({
  type: z.literal("summary"),
  matchId: z.string(),
  gameNo: z.number().int(),
  innings: z.number().int(),
  text: z.string(),
  highlights: z.array(z.string()),
  source: z.enum(["gemini", "groq", "template"]),
  ts: z.number().int(),
});

export const WsPingMessageSchema = z.object({
  type: z.literal("ping"),
  ts: z.number().int(),
});

export const WsPongMessageSchema = z.object({
  type: z.literal("pong"),
  ts: z.number().int(),
  serverTs: z.number().int(),
});

export const WsMessageSchema = z.discriminatedUnion("type", [
  BallMessageSchema,
  WsStateMessageSchema,
  WsResetMessageSchema,
  WsCommentaryMessageSchema,
  ChatMessageSchema,
  WsOverResultMessageSchema,
  WsLeaderboardMessageSchema,
  WsSummaryMessageSchema,
  WsPingMessageSchema,
  WsPongMessageSchema,
]);
export type WsMessage = z.infer<typeof WsMessageSchema>;
