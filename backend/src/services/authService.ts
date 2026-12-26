import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { jwtVerify, SignJWT } from "jose";
import { type DbClient, type DbPool, withTransaction } from "../db/pool.js";
import {
  type AuthUserDto,
  HttpError,
  type UserRole,
  type UserStatus,
} from "../domain/types.js";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;
const SIGNUP_BONUS_MINUTES = 120;
const TOKEN_TTL = "7d";

export interface AccessTokenPayload {
  readonly userId: string;
  readonly role: UserRole;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey || !/^[0-9a-f]+$/i.test(hexKey)) return false;

  const expected = Buffer.from(hexKey, "hex");
  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export async function signAccessToken(
  payload: AccessTokenPayload,
  secret: string,
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ role: payload.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(key);
}

export async function verifyAccessToken(
  token: string,
  secret: string,
): Promise<AccessTokenPayload | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    const sub = payload.sub;
    const role = payload["role"];
    if (typeof sub !== "string" || (role !== "STUDENT" && role !== "ADMIN")) {
      return null;
    }
    return { userId: sub, role };
  } catch {
    return null;
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  campus_major: string;
  timezone: string;
  role: UserRole;
  status: UserStatus;
  created_at: Date;
}

export async function getUserBalanceMinutes(
  db: DbPool | DbClient,
  userId: string,
): Promise<number> {
  const res = await db.query<{ balance: string | null }>(
    "SELECT COALESCE(SUM(delta_minutes), 0)::text AS balance FROM credit_ledger WHERE user_id = $1",
    [userId],
  );
  return Number(res.rows[0]?.balance ?? "0");
}

function toAuthUserDto(row: UserRow, balanceMinutes: number): AuthUserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    campusMajor: row.campus_major,
    timezone: row.timezone,
    role: row.role,
    status: row.status,
    balanceMinutes,
    createdAt: row.created_at.toISOString(),
  };
}

export async function registerUser(
  pool: DbPool,
  input: {
    email: string;
    password: string;
    displayName: string;
    campusMajor?: string;
    timezone?: string;
  },
): Promise<AuthUserDto> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);

  return withTransaction(pool, async (client) => {
    try {
      const userRes = await client.query<UserRow>(
        `
          INSERT INTO users (email, password_hash, display_name, campus_major, timezone, role)
          VALUES ($1, $2, $3, $4, $5, 'STUDENT')
          RETURNING id, email, password_hash, display_name, campus_major, timezone, role, status, created_at
        `,
        [
          normalizedEmail,
          passwordHash,
          input.displayName.trim(),
          input.campusMajor?.trim() ?? "",
          input.timezone?.trim() || "UTC",
        ],
      );
      const user = userRes.rows[0];
      if (!user) throw new HttpError(500, "Failed to create user record.");

      await client.query(
        `
          INSERT INTO credit_ledger (user_id, entry_type, delta_minutes, note)
          VALUES ($1, 'SIGNUP_BONUS', $2, 'Welcome pilot credit grant (2.0 hours)')
          ON CONFLICT (user_id, entry_type) WHERE entry_type = 'SIGNUP_BONUS' DO NOTHING
        `,
        [user.id, SIGNUP_BONUS_MINUTES],
      );

      const balance = await getUserBalanceMinutes(client, user.id);
      return toAuthUserDto(user, balance);
    } catch (error) {
      const pgCode = (error as { code?: string }).code;
      if (pgCode === "23505") {
        throw new HttpError(409, "An account with this email already exists.");
      }
      throw error;
    }
  });
}

export async function loginUser(
  pool: DbPool,
  input: { email: string; password: string },
): Promise<AuthUserDto> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const res = await pool.query<UserRow>(
    `
      SELECT id, email, password_hash, display_name, campus_major, timezone, role, status, created_at
      FROM users
      WHERE email = $1
    `,
    [normalizedEmail],
  );
  const user = res.rows[0];
  if (!user) {
    throw new HttpError(401, "Invalid email or password.");
  }

  const valid = await verifyPassword(input.password, user.password_hash);
  if (!valid) {
    throw new HttpError(401, "Invalid email or password.");
  }

  if (user.status === "SUSPENDED") {
    throw new HttpError(403, "This account is suspended. Contact a campus moderator.");
  }

  const balance = await getUserBalanceMinutes(pool, user.id);
  return toAuthUserDto(user, balance);
}

export async function getAuthUserById(
  pool: DbPool,
  userId: string,
): Promise<AuthUserDto | null> {
  const res = await pool.query<UserRow>(
    `
      SELECT id, email, password_hash, display_name, campus_major, timezone, role, status, created_at
      FROM users
      WHERE id = $1
    `,
    [userId],
  );
  const user = res.rows[0];
  if (!user) return null;
  const balance = await getUserBalanceMinutes(pool, user.id);
  return toAuthUserDto(user, balance);
}
