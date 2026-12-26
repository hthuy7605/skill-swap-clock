import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import {
  cancelSession,
  confirmSession,
  listUserSessions,
  proposeSession,
  respondToSession,
} from "../services/sessionService.js";
import { noNullBytes } from "./validation.js";

const durationEnum = z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(120)]);
const idParamSchema = z.object({ id: z.string().uuid() });

const proposeSchema = z.object({
  offerPostId: z.string().uuid(),
  requestPostId: z.string().uuid().nullable().optional(),
  scheduledStart: z.string().datetime({ offset: true }),
  durationMinutes: durationEnum,
  meetingNotes: noNullBytes(z.string().trim().max(500)).optional(),
});

const respondSchema = z.object({
  action: z.enum(["ACCEPT", "DECLINE"]),
  meetingNotes: noNullBytes(z.string().trim().max(500)).optional(),
});

export async function registerSessionRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);

  app.get("/sessions", { preHandler: requireAuth }, async (request) => {
    const sessions = await listUserSessions(pool, request.authUser!.userId);
    return { sessions };
  });

  app.post("/sessions", { preHandler: requireAuth }, async (request, reply) => {
    const parsed = proposeSchema.parse(request.body);
    const session = await proposeSession(pool, request.authUser!.userId, parsed);
    return reply.code(201).send({ session });
  });

  app.post("/sessions/:id/respond", { preHandler: requireAuth }, async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const parsed = respondSchema.parse(request.body);
    const session = await respondToSession(pool, request.authUser!.userId, id, parsed);
    return { session };
  });

  app.post("/sessions/:id/cancel", { preHandler: requireAuth }, async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const session = await cancelSession(pool, request.authUser!.userId, id);
    return { session };
  });

  app.post("/sessions/:id/confirm", { preHandler: requireAuth }, async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const session = await confirmSession(pool, request.authUser!.userId, id);
    return { session };
  });
}
