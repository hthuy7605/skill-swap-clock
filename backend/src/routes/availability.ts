import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import { getUserAvailability, replaceUserAvailability } from "../services/listingService.js";

const slotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1410),
    endMinute: z.number().int().min(30).max(1440),
  })
  .refine((s) => s.endMinute - s.startMinute >= 30, {
    message: "Availability slot must be at least 30 minutes long.",
  });

const putAvailabilitySchema = z.object({
  slots: z.array(slotSchema).max(40),
});

export async function registerAvailabilityRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);

  app.get("/availability", { preHandler: requireAuth }, async (request) => {
    const slots = await getUserAvailability(pool, request.authUser!.userId);
    return { slots };
  });

  app.put("/availability", { preHandler: requireAuth }, async (request) => {
    const parsed = putAvailabilitySchema.parse(request.body);
    const slots = await replaceUserAvailability(pool, request.authUser!.userId, parsed.slots);
    return { slots };
  });
}
