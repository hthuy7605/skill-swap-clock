import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { pingDatabase, type DbPool } from "./db/pool.js";
import { HttpError } from "./domain/types.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerAvailabilityRoutes } from "./routes/availability.js";
import { registerLedgerRoutes } from "./routes/ledger.js";
import { registerMatchRoutes } from "./routes/matches.js";
import { registerPostRoutes } from "./routes/posts.js";
import { registerReportRoutes } from "./routes/reports.js";
import { registerSessionRoutes } from "./routes/sessions.js";

export interface BuildAppOptions {
  readonly authRateLimitMax?: number;
}

export async function buildApp(
  config: AppConfig,
  pool: DbPool,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    // Trust only the single reverse-proxy hop (Nginx) so spoofed left X-Forwarded-For IPs cannot bypass rate limits.
    trustProxy: (_address: string, hop: number) => hop < 1,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: [...config.corsOrigins],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
  });
  await app.register(rateLimit, {
    global: false,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(422).send({
        error: "Validation failed",
        details: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
    }
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      const msg = error instanceof Error ? error.message : "Bad request.";
      return reply.code(statusCode).send({ error: msg });
    }
    console.error(
      "[SkillSwap API 500]",
      error instanceof Error ? (error.stack ?? error.message) : error,
    );
    return reply.code(500).send({ error: "Internal server error." });
  });

  await app.register(
    async (api) => {
      api.get("/health", async (_request, reply) => {
        const dbOk = await pingDatabase(pool);
        return reply.code(dbOk ? 200 : 503).send({
          status: dbOk ? "ok" : "degraded",
          database: dbOk ? "ok" : "error",
        });
      });

      await registerAuthRoutes(api, pool, config, options.authRateLimitMax);
      await registerPostRoutes(api, pool, config);
      await registerAvailabilityRoutes(api, pool, config);
      await registerMatchRoutes(api, pool, config);
      await registerSessionRoutes(api, pool, config);
      await registerLedgerRoutes(api, pool, config);
      await registerReportRoutes(api, pool, config);
      await registerAdminRoutes(api, pool, config);
    },
    { prefix: "/api/v1" },
  );

  return app;
}
