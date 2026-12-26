import { loadConfig } from "../config.js";
import { createDatabase } from "./index.js";

async function main() {
  const config = loadConfig();
  const db = await createDatabase(config);
  try {
    await db.migrate();
    console.log(
      `[migrate] Schema applied successfully (${db.isEmbedded ? "embedded PGlite" : "Postgres"}).`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("[migrate] Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
