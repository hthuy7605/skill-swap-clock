import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import { listMyReports, submitReport } from "../services/reportService.js";
import { noNullBytes } from "./validation.js";

const submitReportSchema = z.object({
  targetType: z.enum(["USER", "POST", "SESSION"]),
  targetId: z.string().uuid(),
  reason: z.enum([
    "NO_SHOW",
    "DUPLICATE_OR_FAKE_SESSION",
    "HARASSMENT",
    "SPAM",
    "MISLEADING_SKILL",
    "OTHER",
  ]),
  details: noNullBytes(z.string().trim().max(1000)).default(""),
});

export async function registerReportRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);
  const reportRateLimit = {
    rateLimit: {
      max: config.nodeEnv === "test" ? 500 : 15,
      timeWindow: "1 minute",
    },
  };

  app.post(
    "/reports",
    { preHandler: requireAuth, config: reportRateLimit },
    async (request, reply) => {
      const parsed = submitReportSchema.parse(request.body);
      const report = await submitReport(pool, request.authUser!.userId, parsed);
      return reply.code(201).send({ report });
    },
  );

  app.get("/reports/mine", { preHandler: requireAuth }, async (request) => {
    const reports = await listMyReports(pool, request.authUser!.userId);
    return { reports };
  });
}
