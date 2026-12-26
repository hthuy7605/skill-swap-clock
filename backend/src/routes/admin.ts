import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import { listAdminReports, resolveReport } from "../services/reportService.js";
import { noNullBytes } from "./validation.js";

const idParamSchema = z.object({ id: z.string().uuid() });
const resolveSchema = z.object({
  action: z.enum(["DISMISS", "CANCEL_SESSION", "SETTLE_SESSION", "CLOSE_POST", "SUSPEND_USER"]),
  note: noNullBytes(z.string().trim().max(500)).default(""),
});

export async function registerAdminRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAdmin } = createAuthHooks(pool, config);

  app.get("/admin/reports", { preHandler: requireAdmin }, async () => {
    const reports = await listAdminReports(pool);
    return { reports };
  });

  app.post("/admin/reports/:id/resolve", { preHandler: requireAdmin }, async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const parsed = resolveSchema.parse(request.body);
    const report = await resolveReport(pool, request.authUser!.userId, id, parsed);
    return { report };
  });
}
