import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";
import type { AppConfig } from "../config.js";

const { Pool } = pg;

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends DbClient {
  isEmbedded: boolean;
  withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T>;
  migrate(): Promise<void>;
  tryAdvisoryLock(key: number): Promise<boolean>;
  close(): Promise<void>;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadSchemaSql(): string {
  const candidates = [
    path.join(__dirname, "schema.sql"),
    path.join(__dirname, "../../src/db/schema.sql"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, "utf8");
    }
  }
  throw new Error("Could not locate schema.sql");
}

export async function createDatabase(config: AppConfig): Promise<Database> {
  if (config.useEmbeddedDb || !config.databaseUrl) {
    // Embedded real PostgreSQL via PGlite for local dev/testing without Docker
    const dataDir = config.nodeEnv === "test" ? undefined : path.join(process.cwd(), ".pglite");
    const lite = new PGlite(dataDir);
    await lite.waitReady;

    const query: DbClient["query"] = async <T = Record<string, unknown>>(
      text: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> => {
      const res = await lite.query<T>(text, params);
      return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
    };

    return {
      isEmbedded: true,
      query,
      async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
        return lite.transaction(async (tx) => {
          const txClient: DbClient = {
            async query<R = Record<string, unknown>>(
              text: string,
              params: unknown[] = []
            ): Promise<QueryResult<R>> {
              const res = await tx.query<R>(text, params);
              return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
            },
          };
          return fn(txClient);
        });
      },
      async migrate(): Promise<void> {
        const sql = loadSchemaSql();
        await lite.exec(sql);
      },
      async tryAdvisoryLock(_key: number): Promise<boolean> {
        return true;
      },
      async close(): Promise<void> {
        await lite.close();
      },
    };
  }

  // Production / Supabase Postgres session pooler
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: config.databaseUrl.includes("localhost") || config.databaseUrl.includes("127.0.0.1")
      ? false
      : { rejectUnauthorized: false },
  });
  pool.on("error", (err) => {
    console.error("[db] Idle pool client error:", err.message);
  });

  // Dedicated client for advisory lock so only one server instance bowls
  let lockClient: pg.PoolClient | null = null;

  const query: DbClient["query"] = async <T = Record<string, unknown>>(
    text: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> => {
    const res = await pool.query(text, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  };

  return {
    isEmbedded: false,
    query,
    async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const txClient: DbClient = {
          async query<R = Record<string, unknown>>(
            text: string,
            params: unknown[] = []
          ): Promise<QueryResult<R>> {
            const res = await client.query(text, params);
            return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const result = await fn(txClient);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async migrate(): Promise<void> {
      const sql = loadSchemaSql();
      await pool.query(sql);
    },
    async tryAdvisoryLock(key: number): Promise<boolean> {
      if (!lockClient) {
        lockClient = await pool.connect();
        lockClient.on("error", (err) => {
          console.error("[db] Advisory lock client reset:", err.message);
          lockClient = null;
        });
      }
      const res = await lockClient.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [key]
      );
      return Boolean(res.rows[0]?.locked);
    },
    async close(): Promise<void> {
      if (lockClient) {
        lockClient.release();
        lockClient = null;
      }
      await pool.end();
    },
  };
}
