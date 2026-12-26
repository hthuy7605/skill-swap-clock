import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import { getMatchesForUser } from "../services/listingService.js";

const querySchema = z.object({
  postId: z.string().uuid().optional(),
  requireOverlap: z.enum(["true", "false"]).optional(),
  deliveryMode: z.enum(["ONLINE", "IN_PERSON", "EITHER"]).optional(),
});

export async function registerMatchRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);

  app.get("/matches", { preHandler: requireAuth }, async (request) => {
    const query = querySchema.parse(request.query);
    const matches = await getMatchesForUser(pool, request.authUser!.userId, {
      postId: query.postId,
      requireOverlap: query.requireOverlap === "true",
      deliveryMode: query.deliveryMode,
    });
    return { matches };
  });
}
