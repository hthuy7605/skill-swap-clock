import pg from "pg";

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(databaseUrl: string): DbPool {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: process.env["VERCEL"] ? 5 : 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  pool.on("error", (err) => {
    console.error("[db] Unexpected idle client error:", err.message);
  });
  return pool;
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      releaseError = rollbackErr instanceof Error ? rollbackErr : new Error("Rollback failed");
      console.error("[db] Rollback failed:", releaseError.message);
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export async function pingDatabase(pool: DbPool): Promise<boolean> {
  try {
    const res = await pool.query<{ ok: number }>("SELECT 1 AS ok");
    return res.rows[0]?.ok === 1;
  } catch {
    return false;
  }
}
