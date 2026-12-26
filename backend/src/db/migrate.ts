import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { createPool, type DbPool } from "./pool.js";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../migrations",
);
const MIGRATION_ADVISORY_LOCK_ID = 84291041;
const BUNDLED_MIGRATIONS = ["001_initial_schema.sql"] as const;

export async function runMigrations(
  pool: DbPool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<readonly string[]> {
  const lockClient = await pool.connect();
  let releaseError: Error | undefined;

  try {
    // Serialize concurrent cold-start migrations across serverless replicas.
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATION_ADVISORY_LOCK_ID]);

    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    let files: string[];
    try {
      files = (await readdir(migrationsDir))
        .filter((file) => file.endsWith(".sql"))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      files = [...BUNDLED_MIGRATIONS];
    }

    const applied: string[] = [];
    for (const file of files) {
      const existing = await lockClient.query<{ version: string }>(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [file],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        continue;
      }

      const sql = await readFile(path.join(migrationsDir, file), "utf-8");
      try {
        await lockClient.query("BEGIN");
        await lockClient.query(sql);
        await lockClient.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
        await lockClient.query("COMMIT");
      } catch (err) {
        try {
          await lockClient.query("ROLLBACK");
        } catch (rollbackErr) {
          releaseError =
            rollbackErr instanceof Error ? rollbackErr : new Error("Rollback failed");
        }
        throw err;
      }
      applied.push(file);
    }
    return applied;
  } finally {
    try {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [MIGRATION_ADVISORY_LOCK_ID]);
    } catch (unlockErr) {
      releaseError =
        releaseError ??
        (unlockErr instanceof Error ? unlockErr : new Error("Advisory unlock failed"));
    }
    lockClient.release(releaseError);
  }
}

const isCli =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl);
  runMigrations(pool)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Applied migrations: ${applied.join(", ")}`
          : "Database schema is already up to date.",
      );
    })
    .finally(() => pool.end())
    .catch((err: unknown) => {
      console.error("Migration failed:", err);
      process.exitCode = 1;
    });
}
