import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { createAuthHooks } from "../middleware/auth.js";
import {
  createSkillPost,
  deleteSkillPost,
  listSkillPosts,
  updateSkillPost,
} from "../services/listingService.js";
import { noNullBytes } from "./validation.js";

const postTypeEnum = z.enum(["OFFER", "REQUEST"]);
const levelEnum = z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]);
const deliveryEnum = z.enum(["ONLINE", "IN_PERSON", "EITHER"]);
const postStatusEnum = z.enum(["OPEN", "PAUSED", "CLOSED"]);
const durationEnum = z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(120)]);

const createPostSchema = z.object({
  postType: postTypeEnum,
  skillName: noNullBytes(z.string().trim().min(2).max(80)),
  category: noNullBytes(z.string().trim().min(2).max(40)),
  level: levelEnum,
  deliveryMode: deliveryEnum,
  durationMinutes: durationEnum,
  description: noNullBytes(z.string().trim().max(600)).default(""),
});

const updatePostSchema = z
  .object({
    skillName: noNullBytes(z.string().trim().min(2).max(80)).optional(),
    category: noNullBytes(z.string().trim().min(2).max(40)).optional(),
    level: levelEnum.optional(),
    deliveryMode: deliveryEnum.optional(),
    durationMinutes: durationEnum.optional(),
    description: noNullBytes(z.string().trim().max(600)).optional(),
    status: postStatusEnum.optional(),
  })
  .strict();

const listQuerySchema = z.object({
  postType: postTypeEnum.optional(),
  category: noNullBytes(z.string().trim().max(40)).optional(),
  mine: z.enum(["true", "false"]).optional(),
});

const idParamSchema = z.object({ id: z.string().uuid() });

export async function registerPostRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);

  app.get("/posts", { preHandler: requireAuth }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const ownerOnlyUserId = query.mine === "true" ? request.authUser!.userId : undefined;
    const posts = await listSkillPosts(pool, {
      postType: query.postType,
      category: query.category,
      ownerOnlyUserId,
    });
    return { posts };
  });

  const postRateLimit = {
    rateLimit: {
      max: config.nodeEnv === "test" ? 500 : 30,
      timeWindow: "1 minute",
    },
  };

  app.post("/posts", { preHandler: requireAuth, config: postRateLimit }, async (request, reply) => {
    const parsed = createPostSchema.parse(request.body);
    const post = await createSkillPost(pool, request.authUser!.userId, parsed);
    return reply.code(201).send({ post });
  });

  app.patch("/posts/:id", { preHandler: requireAuth }, async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const patch = updatePostSchema.parse(request.body);
    const post = await updateSkillPost(pool, request.authUser!.userId, id, patch);
    return { post };
  });

  app.delete("/posts/:id", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    await deleteSkillPost(pool, request.authUser!.userId, id);
    return reply.code(204).send();
  });
}
