import "dotenv/config";

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  jwtSecret: string;
  databaseUrl: string;
  useEmbeddedDb: boolean;
  corsOrigins: string[];
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  demoFanEmail: string;
  demoFanPassword: string;
  demoFanName: string;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  demoRetentionGames: number;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  aiCommentaryEnabled: boolean;
  clerkSecretKey: string;
}

const WEAK_SECRETS = new Set([
  "",
  "secret",
  "changeme",
  "jwt_secret",
  "replace-with-a-64-char-random-secret-before-running",
]);

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const jwtSecret = overrides.jwtSecret ?? process.env.JWT_SECRET ?? "";
  if (!jwtSecret || jwtSecret.length < 24 || WEAK_SECRETS.has(jwtSecret.toLowerCase())) {
    throw new Error(
      "FATAL: JWT_SECRET must be set to a strong secret (at least 24 characters)."
    );
  }

  const corsRaw = process.env.CORS_ORIGINS ?? "http://localhost:3000";
  const corsOrigins =
    overrides.corsOrigins ??
    corsRaw
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean);

  const databaseUrl = overrides.databaseUrl ?? process.env.DATABASE_URL ?? "";
  const useEmbeddedDb =
    overrides.useEmbeddedDb ??
    (process.env.USE_EMBEDDED_DB === "true" || (!databaseUrl && process.env.NODE_ENV !== "production"));

  return {
    port: overrides.port ?? Number(process.env.PORT ?? 4000),
    host: overrides.host ?? process.env.HOST ?? "0.0.0.0",
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? "development",
    jwtSecret,
    databaseUrl,
    useEmbeddedDb,
    corsOrigins,
    adminEmail: (overrides.adminEmail ?? process.env.ADMIN_EMAIL ?? "admin@krikbuzz.local").toLowerCase(),
    adminPassword: overrides.adminPassword ?? process.env.ADMIN_PASSWORD ?? "change-me-admin-password-123",
    adminName: overrides.adminName ?? process.env.ADMIN_NAME ?? "Match Admin",
    demoFanEmail: (overrides.demoFanEmail ?? process.env.DEMO_FAN_EMAIL ?? "fan@krikbuzz.local").toLowerCase(),
    demoFanPassword: overrides.demoFanPassword ?? process.env.DEMO_FAN_PASSWORD ?? "change-me-fan-password-123",
    demoFanName: overrides.demoFanName ?? process.env.DEMO_FAN_NAME ?? "Demo Fan",
    simulatorEnabled: overrides.simulatorEnabled ?? process.env.SIMULATOR_ENABLED !== "false",
    simulatorIntervalMs:
      overrides.simulatorIntervalMs ?? Number(process.env.SIMULATOR_INTERVAL_MS ?? 2500),
    demoRetentionGames:
      overrides.demoRetentionGames ?? Number(process.env.DEMO_RETENTION_GAMES ?? 5),
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
    geminiModel: overrides.geminiModel ?? process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
    groqApiKey: overrides.groqApiKey ?? process.env.GROQ_API_KEY ?? "",
    groqModel: overrides.groqModel ?? process.env.GROQ_MODEL ?? "openai/gpt-oss-20b",
    aiCommentaryEnabled:
      overrides.aiCommentaryEnabled ?? process.env.AI_COMMENTARY_ENABLED !== "false",
    clerkSecretKey: overrides.clerkSecretKey ?? process.env.CLERK_SECRET_KEY ?? "",
  };
}
