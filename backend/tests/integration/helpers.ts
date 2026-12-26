import type { FastifyInstance } from "fastify";
import pg from "pg";
import { buildApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrate.js";
import { createPool, type DbPool } from "../../src/db/pool.js";
import { hashPassword } from "../../src/services/authService.js";

const { Client } = pg;

export const TEST_JWT_SECRET = "integration-test-jwt-secret-key-at-least-32-chars!";
export const TEST_DB_URL =
  process.env["TEST_DATABASE_URL"] ??
  "postgresql://skillswap:skillswap_local_dev@127.0.0.1:5433/skillswap_test";

async function ensureTestDatabaseExists(connectionString: string): Promise<void> {
  const url = new URL(connectionString);
  const targetDb = url.pathname.replace(/^\//, "");
  if (!targetDb || targetDb === "postgres") return;

  const adminUrl = new URL(connectionString);
  adminUrl.pathname = "/postgres";

  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const check = await client.query<{ exists: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS exists",
      [targetDb],
    );
    if (!check.rows[0]?.exists) {
      if (!/^[a-zA-Z0-9_]+$/.test(targetDb)) {
        throw new Error(`Unsafe test database name: ${targetDb}`);
      }
      try {
        await client.query(`CREATE DATABASE "${targetDb}"`);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== "42P04" && code !== "23505") {
          throw err;
        }
      }
    }
  } finally {
    await client.end();
  }
}

export interface TestContext {
  pool: DbPool;
  app: FastifyInstance;
  config: AppConfig;
}

export async function createTestContext(): Promise<TestContext> {
  await ensureTestDatabaseExists(TEST_DB_URL);
  const pool = createPool(TEST_DB_URL);
  await runMigrations(pool);

  const config: AppConfig = {
    nodeEnv: "test",
    host: "127.0.0.1",
    port: 0,
    databaseUrl: TEST_DB_URL,
    jwtSecret: TEST_JWT_SECRET,
    corsOrigins: ["http://localhost:5173"],
    cookieSecure: false,
  };

  const app = await buildApp(config, pool);
  return { pool, app, config };
}

export async function resetTables(pool: DbPool): Promise<void> {
  await pool.query(`
    TRUNCATE TABLE
      moderation_logs,
      reports,
      credit_ledger,
      sessions,
      availability_slots,
      skill_posts,
      users
    RESTART IDENTITY CASCADE;
  `);
}

export function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!raw) throw new Error("Expected Set-Cookie header.");
  return raw.split(";")[0] ?? "";
}

export async function registerTestUser(
  app: FastifyInstance,
  params: { email: string; displayName: string; password?: string },
): Promise<{ id: string; cookie: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: {
      email: params.email,
      password: params.password ?? "password-1234",
      displayName: params.displayName,
      campusMajor: "Computer Science",
      timezone: "UTC",
    },
  });
  if (res.statusCode !== 201) {
    throw new Error(`Register failed (${res.statusCode}): ${res.body}`);
  }
  const body = res.json<{ user: { id: string } }>();
  return { id: body.user.id, cookie: extractCookie(res.headers["set-cookie"]) };
}

export async function createAdminUser(
  pool: DbPool,
  app: FastifyInstance,
  email = "admin@test.local",
): Promise<{ id: string; cookie: string }> {
  const password = "admin-password-1234";
  const hash = await hashPassword(password);
  const res = await pool.query<{ id: string }>(
    `
      INSERT INTO users (email, password_hash, display_name, campus_major, timezone, role)
      VALUES ($1, $2, 'Test Moderator', 'Admin', 'UTC', 'ADMIN')
      RETURNING id
    `,
    [email, hash],
  );
  const id = res.rows[0]!.id;
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  if (login.statusCode !== 200) {
    throw new Error(`Admin login failed (${login.statusCode}): ${login.body}`);
  }
  return { id, cookie: extractCookie(login.headers["set-cookie"]) };
}
