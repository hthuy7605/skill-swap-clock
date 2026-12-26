import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { HttpError, type UserRole } from "../domain/types.js";
import { verifyAccessToken } from "../services/authService.js";

export const AUTH_COOKIE_NAME = "skillswap_session";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: {
      readonly userId: string;
      readonly role: UserRole;
    };
  }
}

export function createAuthHooks(pool: DbPool, config: AppConfig) {
  const requireAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const token = request.cookies[AUTH_COOKIE_NAME];
    if (!token) {
      throw new HttpError(401, "Authentication required.");
    }
    const payload = await verifyAccessToken(token, config.jwtSecret);
    if (!payload) {
      throw new HttpError(401, "Invalid or expired session.");
    }

    const statusRes = await pool.query<{ status: string; role: UserRole }>(
      "SELECT status, role FROM users WHERE id = $1",
      [payload.userId],
    );
    const row = statusRes.rows[0];
    if (!row) {
      throw new HttpError(401, "Session user no longer exists.");
    }
    if (row.status === "SUSPENDED") {
      throw new HttpError(403, "This account is suspended.");
    }

    request.authUser = { userId: payload.userId, role: row.role };
  };

  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await requireAuth(request, reply);
    if (request.authUser?.role !== "ADMIN") {
      throw new HttpError(403, "Moderator privileges required.");
    }
  };

  return { requireAuth, requireAdmin };
}
