import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { runMigrations } from "./db/migrate.js";
import { createPool } from "./db/pool.js";

async function start(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  await runMigrations(pool);
  const app = await buildApp(config, pool);

  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
  console.log(`SkillSwap Clock API listening on http://${config.host}:${config.port}`);
}

start().catch((err: unknown) => {
  console.error("Failed to start SkillSwap Clock API:", err);
  process.exit(1);
});
