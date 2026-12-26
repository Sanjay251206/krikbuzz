import { loadConfig } from "./config.js";
import { createDatabase } from "./db/index.js";
import { buildApp } from "./server.js";

async function main() {
  const config = loadConfig();
  const db = await createDatabase(config);
  const ctx = await buildApp(db, config);

  await ctx.app.listen({ port: config.port, host: config.host });
  await ctx.simulator.start();

  console.log(
    `[krikbuzz-server] Listening on http://${config.host}:${config.port} (db: ${
      db.isEmbedded ? "embedded-pglite" : "postgres"
    }, simulator: ${config.simulatorEnabled ? `on (${config.simulatorIntervalMs}ms)` : "off"})`
  );

  const shutdown = async () => {
    console.log("[krikbuzz-server] Shutting down gracefully...");
    await ctx.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[krikbuzz-server] Startup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
