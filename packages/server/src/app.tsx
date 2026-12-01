import type { Database } from "bun:sqlite";
import { isBatchEnvelope } from "@tally/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authRoutes, type OidcClient, requireSession } from "./auth";
import { ingestBatch } from "./ingest";
import { verifyIngestToken } from "./tokens";

export interface AppDeps {
  db: Database;
  secret: string;
  baseUrl: string;
  allowedAid: string;
  oidc: () => Promise<OidcClient>;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.post("/api/ingest", bodyLimit({ maxSize: 16 * 1024 * 1024 }), async (c) => {
    const auth = c.req.header("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token || !verifyIngestToken(deps.db, token)) return c.json({ error: "unauthorized" }, 401);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }
    if (!isBatchEnvelope(body)) return c.json({ error: "invalid batch" }, 400);
    return c.json(ingestBatch(deps.db, body));
  });

  app.route("/", authRoutes(deps));

  const dash = new Hono();
  dash.use("*", requireSession(deps));
  dash.get("/", (c) => c.text("tally"));
  dash.get("/api/stats/overview", (c) => c.json({}));
  app.route("/", dash);

  return app;
}
