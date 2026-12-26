import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

export interface AppConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly host: string;
  readonly port: number;
  readonly databaseUrl: string;
  readonly jwtSecret: string;
  readonly corsOrigins: readonly string[];
  readonly cookieSecure: boolean;
}

const DEFAULT_CORS_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000";

const PLACEHOLDER_JWT_SECRET = "replace-with-a-random-secret-at-least-32-chars-long";

function loadLocalEnvFile(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(currentDir, "../../.env"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate, override: false });
    }
  }
}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const rawEnv = env["NODE_ENV"]?.trim();
  let nodeEnv: "development" | "test" | "production";
  if (!rawEnv) {
    nodeEnv = "development";
  } else if (rawEnv === "production" || rawEnv === "test" || rawEnv === "development") {
    nodeEnv = rawEnv;
  } else {
    throw new Error(
      `Invalid NODE_ENV "${rawEnv}". Expected "development", "test", or "production".`,
    );
  }

  const databaseUrl = env["DATABASE_URL"]?.trim() ?? "";
  if (!databaseUrl) {
    throw new Error("Missing required environment variable DATABASE_URL.");
  }

  const jwtSecret = env["JWT_SECRET"]?.trim() ?? "";
  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must be set and at least 32 characters long.");
  }
  if (nodeEnv === "production" && jwtSecret === PLACEHOLDER_JWT_SECRET) {
    throw new Error(
      "JWT_SECRET is still set to the example placeholder value. Generate a unique secret.",
    );
  }

  const host = env["HOST"]?.trim() || "0.0.0.0";
  const rawPort = env["PORT"]?.trim() || "8000";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT environment variable: ${rawPort}`);
  }

  const explicitCors = env["CORS_ORIGINS"]?.trim();
  const corsSet = new Set<string>(
    (explicitCors || DEFAULT_CORS_ORIGINS)
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );
  if (!explicitCors) {
    for (const key of ["VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL"] as const) {
      const hostVal = env[key]?.trim();
      if (hostVal) {
        corsSet.add(hostVal.startsWith("http") ? hostVal : `https://${hostVal}`);
      }
    }
  }
  const corsOrigins = [...corsSet];

  return {
    nodeEnv,
    host,
    port,
    databaseUrl,
    jwtSecret,
    corsOrigins,
    cookieSecure: nodeEnv === "production" && env["COOKIE_SECURE"] !== "false",
  };
}

export function loadConfig(): AppConfig {
  loadLocalEnvFile();
  return parseConfig(process.env);
}
