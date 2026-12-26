import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { AUTH_COOKIE_NAME, createAuthHooks } from "../middleware/auth.js";
import {
  getAuthUserById,
  loginUser,
  registerUser,
  signAccessToken,
} from "../services/authService.js";

const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(80),
  campusMajor: z.string().trim().max(100).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

export async function registerAuthRoutes(
  app: FastifyInstance,
  pool: DbPool,
  config: AppConfig,
): Promise<void> {
  const { requireAuth } = createAuthHooks(pool, config);
  const authRateLimit = {
    rateLimit: {
      max: config.nodeEnv === "test" ? 500 : 20,
      timeWindow: "1 minute",
    },
  };

  app.post("/auth/register", { config: authRateLimit }, async (request, reply) => {
    const parsed = registerSchema.parse(request.body);
    const user = await registerUser(pool, parsed);
    const token = await signAccessToken({ userId: user.id, role: user.role }, config.jwtSecret);
    reply
      .setCookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.cookieSecure,
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      })
      .code(201)
      .send({ user });
  });

  app.post("/auth/login", { config: authRateLimit }, async (request, reply) => {
    const parsed = loginSchema.parse(request.body);
    const user = await loginUser(pool, parsed);
    const token = await signAccessToken({ userId: user.id, role: user.role }, config.jwtSecret);
    reply
      .setCookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.cookieSecure,
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      })
      .code(200)
      .send({ user });
  });

  app.post("/auth/logout", async (_request, reply) => {
    reply
      .clearCookie(AUTH_COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.cookieSecure,
        path: "/",
      })
      .code(204)
      .send();
  });

  app.get("/auth/me", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.userId;
    const user = await getAuthUserById(pool, userId);
    if (!user) {
      return reply.code(401).send({ error: "Session user no longer exists." });
    }
    return reply.send({ user });
  });
}
