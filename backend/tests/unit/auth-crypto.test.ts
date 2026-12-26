import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.js";
import {
  hashPassword,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from "../../src/services/authService.js";

const TEST_SECRET = "test-secret-key-with-more-than-thirty-two-chars!";

describe("config & auth crypto primitives", () => {
  it("fails fast when DATABASE_URL or JWT_SECRET is missing or too short", () => {
    expect(() => parseConfig({ JWT_SECRET: TEST_SECRET })).toThrow(/DATABASE_URL/);
    expect(() =>
      parseConfig({ DATABASE_URL: "postgresql://u:p@localhost/db", JWT_SECRET: "short" }),
    ).toThrow(/JWT_SECRET/);

    const valid = parseConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@localhost/db",
      JWT_SECRET: TEST_SECRET,
      PORT: "8080",
    });
    expect(valid.port).toBe(8080);
    expect(valid.cookieSecure).toBe(true);

    expect(() =>
      parseConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost/db",
        JWT_SECRET: "replace-with-a-random-secret-at-least-32-chars-long",
      }),
    ).toThrow(/placeholder/i);

    expect(() =>
      parseConfig({
        NODE_ENV: "prod",
        DATABASE_URL: "postgresql://u:p@localhost/db",
        JWT_SECRET: TEST_SECRET,
      }),
    ).toThrow(/NODE_ENV/);
  });

  it("hashes and verifies passwords with random salt using scrypt", async () => {
    const hashA = await hashPassword("student-pass-123");
    const hashB = await hashPassword("student-pass-123");
    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword("student-pass-123", hashA)).toBe(true);
    expect(await verifyPassword("wrong-pass-456", hashA)).toBe(false);
    expect(await verifyPassword("student-pass-123", "malformed-hash")).toBe(false);
  });

  it("signs and verifies HS256 JWT tokens and rejects tampered secrets", async () => {
    const token = await signAccessToken(
      { userId: "user-1", role: "STUDENT" },
      TEST_SECRET,
    );
    const payload = await verifyAccessToken(token, TEST_SECRET);
    expect(payload).toEqual({ userId: "user-1", role: "STUDENT" });

    const wrong = await verifyAccessToken(
      token,
      "another-secret-key-with-more-than-thirty-two-chars!",
    );
    expect(wrong).toBeNull();
  });
});
