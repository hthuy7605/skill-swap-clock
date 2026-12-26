import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import { getUserLedger } from "../services/sessionService.js";

export async function registerLedgerRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);

  app.get("/ledger", { preHandler: requireAuth }, async (request) => {
    return getUserLedger(pool, request.authUser!.userId);
  });
}
