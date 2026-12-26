import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { runMigrations } from "./db/migrate.js";
import { createPool } from "./db/pool.js";

let appPromise: Promise<FastifyInstance> | null = null;

async function getReadyApp(): Promise<FastifyInstance> {
  if (!appPromise) {
    appPromise = (async () => {
      const config = loadConfig();
      const pool = createPool(config.databaseUrl);
      try {
        await runMigrations(pool);
        const app = await buildApp(config, pool);
        await app.ready();
        return app;
      } catch (err) {
        await pool.end().catch(() => undefined);
        appPromise = null;
        throw err;
      }
    })();
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getReadyApp();
  app.server.emit("request", req, res);
}
