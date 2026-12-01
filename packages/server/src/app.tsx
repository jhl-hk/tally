import type { Database } from "bun:sqlite";
import { isBatchEnvelope } from "@tally/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { assetRoutes } from "./assets";
import { listDevices, mergeDevice, renameDevice } from "./devices";
import { authRoutes, type OidcClient, requireSession } from "./auth";
import { parseFilters } from "./filters";
import { ingestBatch } from "./ingest";
import {
  activeCounts,
  activity,
  DIMENSIONS,
  type Dimension,
  daily,
  filterOptions,
  groupBy,
  sessionDetail,
  SORT_KEYS,
  type SortDir,
  type SortKey,
  sessionsList,
  totals,
} from "./stats";
import { createIngestToken, listIngestTokens, revokeIngestToken, verifyIngestToken } from "./tokens";
import { ActivityPage } from "./views/activity";
import { AnalyticsPage } from "./views/analytics";
import { DevicesPage, TokenCreatedPage } from "./views/devices";
import { OverviewPage } from "./views/overview";
import { SessionDetailPage, SessionsPage } from "./views/sessions";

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

  app.route("/", assetRoutes());
  app.route("/", authRoutes(deps));

  const dash = new Hono();
  dash.use("*", requireSession(deps));
  const filters = (c: Context) => parseFilters(c.req.query(), getCookie(c, "tz") ?? "UTC");

  dash.get("/", (c) => {
    const f = filters(c);
    return c.html(
      <OverviewPage
        f={f}
        options={filterOptions(deps.db)}
        totals={totals(deps.db, f)}
        active={activeCounts(deps.db, f)}
        days={daily(deps.db, f)}
        topModels={groupBy(deps.db, f, "model").slice(0, 5)}
        topDevices={groupBy(deps.db, f, "device").slice(0, 5)}
        topPurposes={groupBy(deps.db, f, "purpose").slice(0, 5)}
      />,
    );
  });

  dash.get("/analytics", (c) => {
    const f = filters(c);
    const q = c.req.query("dim") as Dimension | undefined;
    const dim: Dimension = q && DIMENSIONS.includes(q) ? q : "model";
    const s = c.req.query("sort") as SortKey | undefined;
    const sort: SortKey | undefined = s && SORT_KEYS.includes(s) ? s : dim === "day" ? undefined : "cost";
    const dir: SortDir = c.req.query("dir") === "asc" ? "asc" : "desc";
    return c.html(
      <AnalyticsPage
        f={f}
        options={filterOptions(deps.db)}
        dim={dim}
        sort={sort}
        dir={dir}
        rows={groupBy(deps.db, f, dim, sort, dir)}
        days={daily(deps.db, f)}
      />,
    );
  });

  dash.get("/sessions", (c) => {
    const f = filters(c);
    return c.html(<SessionsPage f={f} options={filterOptions(deps.db)} rows={sessionsList(deps.db, f)} />);
  });

  dash.get("/sessions/:id", (c) => {
    const detail = sessionDetail(deps.db, c.req.param("id"));
    if (detail.sessions.length === 0 && detail.calls.length === 0) return c.notFound();
    return c.html(<SessionDetailPage tz={filters(c).tz} sessions={detail.sessions} calls={detail.calls} />);
  });

  dash.get("/activity", (c) => {
    const f = filters(c);
    const page = Math.max(1, Number(c.req.query("page")) || 1);
    const { rows, hasMore } = activity(deps.db, f, page);
    return c.html(<ActivityPage f={f} options={filterOptions(deps.db)} rows={rows} page={page} hasMore={hasMore} />);
  });

  dash.get("/api/stats/overview", (c) => {
    const f = filters(c);
    return c.json({ totals: totals(deps.db, f), active: activeCounts(deps.db, f), daily: daily(deps.db, f) });
  });

  dash.get("/devices", (c) =>
    c.html(<DevicesPage devices={listDevices(deps.db)} tokens={listIngestTokens(deps.db)} tz={filters(c).tz} />),
  );

  dash.post("/devices/:id/rename", async (c) => {
    const form = await c.req.parseBody();
    renameDevice(deps.db, Number(c.req.param("id")), String(form.label ?? ""));
    return c.redirect("/devices", 303);
  });

  dash.post("/devices/:id/merge", async (c) => {
    const form = await c.req.parseBody();
    try {
      mergeDevice(deps.db, Number(c.req.param("id")), Number(form.target));
    } catch (err) {
      return c.text(String((err as Error).message), 400);
    }
    return c.redirect("/devices", 303);
  });

  dash.post("/tokens", async (c) => {
    const form = await c.req.parseBody();
    const name = String(form.name ?? "").trim() || "device";
    const token = createIngestToken(deps.db, name);
    return c.html(<TokenCreatedPage name={name} token={token} baseUrl={deps.baseUrl} />);
  });

  dash.post("/tokens/:id/revoke", (c) => {
    revokeIngestToken(deps.db, Number(c.req.param("id")));
    return c.redirect("/devices", 303);
  });

  app.route("/", dash);

  return app;
}
