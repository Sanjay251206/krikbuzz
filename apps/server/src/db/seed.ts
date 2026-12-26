import crypto from "node:crypto";
import { createNewGame } from "@krikbuzz/rules";
import { loadConfig, type AppConfig } from "../config.js";
import { hashPassword } from "../auth.js";
import { createDatabase, type Database } from "./index.js";

export async function seedDatabase(db: Database, config: AppConfig): Promise<void> {
  // Seed admin user from env
  const adminHash = await hashPassword(config.adminPassword);
  await db.query(
    `INSERT INTO users (id, email, name, pass_hash, role)
     VALUES ($1, $2, $3, $4, 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), config.adminEmail, config.adminName, adminHash]
  );

  // Seed demo fan user from env
  const fanHash = await hashPassword(config.demoFanPassword);
  await db.query(
    `INSERT INTO users (id, email, name, pass_hash, role)
     VALUES ($1, $2, $3, $4, 'fan')
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), config.demoFanEmail, config.demoFanName, fanHash]
  );

  // Seed demo match if not already present
  const existing = await db.query<{ id: string }>("SELECT id FROM matches WHERE id = 'demo'");
  if (existing.rowCount === 0) {
    const initialState = createNewGame("demo", 1, 0);
    await db.query(
      `INSERT INTO matches (id, teams, status, last_seq, game_no, state)
       VALUES ($1, $2::jsonb, 'live', 0, 1, $3::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      ["demo", JSON.stringify(initialState.teams), JSON.stringify(initialState)]
    );
  }
}

async function main() {
  const config = loadConfig();
  const db = await createDatabase(config);
  try {
    await db.migrate();
    await seedDatabase(db, config);
    console.log("[seed] Seeded admin, demo fan, and demo match.");
  } finally {
    await db.close();
  }
}

// Run when invoked directly via CLI
if (process.argv[1] && process.argv[1].endsWith("seed.js")) {
  main().catch((err) => {
    console.error("[seed] Failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
