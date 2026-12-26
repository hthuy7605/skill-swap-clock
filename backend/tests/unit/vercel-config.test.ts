import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("Vercel Services configuration", () => {
  it("defines backend (Fastify) and frontend (Vite) services with valid rewrite order", () => {
    const raw = readFileSync(path.join(REPO_ROOT, "vercel.json"), "utf-8");
    const cfg = JSON.parse(raw) as {
      services: Record<string, { root: string; framework: string; entrypoint?: string }>;
      rewrites: Array<{ source: string; destination: { service: string } }>;
      [key: string]: unknown;
    };

    expect(Object.keys(cfg.services).sort()).toEqual(["backend", "frontend"]);
    expect(cfg.services["backend"]).toEqual({
      root: "backend",
      framework: "fastify",
      entrypoint: "src/vercel.ts",
    });
    expect(cfg.services["frontend"]).toEqual({
      root: "frontend",
      framework: "vite",
    });

    for (const forbidden of ["buildCommand", "installCommand", "outputDirectory", "functions"]) {
      expect(cfg[forbidden]).toBeUndefined();
    }

    expect(cfg.rewrites[0]).toEqual({
      source: "/api/(.*)",
      destination: { service: "backend" },
    });
    expect(cfg.rewrites[1]).toEqual({
      source: "/(.*)",
      destination: { service: "frontend" },
    });
  });

  it("auto-adds Vercel preview and production origins when CORS_ORIGINS is unset", () => {
    const cfg = parseConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@host/db",
      JWT_SECRET: "a-real-random-secret-key-over-32-characters",
      VERCEL_URL: "skill-swap-clock-abc123.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "skill-swap-clock.vercel.app",
    });

    expect(cfg.corsOrigins).toContain("https://skill-swap-clock-abc123.vercel.app");
    expect(cfg.corsOrigins).toContain("https://skill-swap-clock.vercel.app");
    expect(cfg.cookieSecure).toBe(true);
  });
});
