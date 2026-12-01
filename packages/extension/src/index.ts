import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { loadConfig, type TallyConfig } from "./config";
import { decideNotice, type SyncHealth, type SyncOutcome } from "./notify";
import type { ExtensionAPI, ExtensionContext } from "./omp";
import { sessionsDir, tallyDir } from "./paths";
import { runSync, type SyncResult } from "./sync";

declare const __TALLY_VERSION__: string;

const INTERVAL_MS = 5 * 60_000;
const SHUTDOWN_WAIT_MS = 5_000;

function summary(r: SyncResult): string {
  if (r.error === "unauthorized") return "tally: server rejected the token. Update ~/.omp/agent/tally/config.json.";
  if (r.error === "locked") return "tally: another omp instance is syncing.";
  const base = `tally: ${r.accepted} new, ${r.duplicates} duplicate, ${r.rejected} rejected, ${r.badLines} unreadable lines.`;
  return r.error ? `${base} Upload failed (${r.error}${r.status ? ` ${r.status}` : ""}); ${r.pendingFiles} files pending.` : base;
}

export default function tally(pi: ExtensionAPI): void {
  const dir = tallyDir();
  const configPath = join(dir, "config.json");
  let running: Promise<SyncResult | null> | null = null;
  let rejectedToken: string | null = null;
  let timerStarted = false;
  let health: SyncHealth | null = null;

  // Automatic syncs notify only on state changes; /tally-sync reports its own summary.
  const report = (ctx: ExtensionContext, outcome: SyncOutcome, initialImport: boolean, quiet: boolean) => {
    const { kind, notice } = decideNotice(health, outcome, initialImport);
    health = kind;
    if (notice && !quiet && ctx.hasUI) ctx.ui.notify(notice.message, notice.type);
  };

  const sync = (ctx: ExtensionContext, force: boolean): Promise<SyncResult | null> => {
    const config: TallyConfig | null = loadConfig(configPath);
    if (!config) {
      report(ctx, "unconfigured", false, force);
      return Promise.resolve(null);
    }
    if (!force && rejectedToken === config.token) return Promise.resolve(null);
    if (running) return running;
    const statePath = join(dir, "state.json");
    const initialImport = !existsSync(statePath);
    running = runSync({
      sessionsDir: sessionsDir(),
      statePath,
      lockPath: join(dir, "sync.lock"),
      url: config.url,
      token: config.token,
      hashProject: config.hashProject,
      hostname: hostname(),
      ompVersion: process.env.OMP_VERSION?.trim() || "unknown",
      extensionVersion: __TALLY_VERSION__,
      fetch,
    })
      .then((r) => {
        rejectedToken = r.error === "unauthorized" ? config.token : null;
        report(ctx, r, initialImport, force);
        return r;
      })
      .catch((err: unknown) => {
        pi.logger.warn(`tally: sync failed: ${String(err)}`);
        report(ctx, "crashed", false, force);
        return null;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  pi.on("session_start", (_event, ctx) => {
    if (ctx.agent.kind !== "main") return;
    if (!timerStarted) {
      timerStarted = true;
      ctx.setInterval(() => void sync(ctx, false), INTERVAL_MS);
    }
    void sync(ctx, false);
  });

  pi.on("agent_end", (_event, ctx) => {
    if (ctx.agent.kind !== "main") return;
    void sync(ctx, false);
  });

  pi.on("session_before_shutdown", async (_event, ctx) => {
    if (ctx.agent.kind !== "main") return;
    await Promise.race([sync(ctx, false), Bun.sleep(SHUTDOWN_WAIT_MS)]);
  });

  pi.on("session_shutdown", () => {
    timerStarted = false;
  });

  pi.registerCommand("tally-sync", {
    description: "Upload new usage records to tally now",
    handler: async (_args, ctx) => {
      const r = await sync(ctx, true);
      if (ctx.hasUI) ctx.ui.notify(r ? summary(r) : "tally: not configured. Create ~/.omp/agent/tally/config.json.", r?.error ? "warning" : "info");
    },
  });

  pi.registerCommand("tally-dashboard", {
    description: "Open the tally dashboard",
    handler: async (_args, ctx) => {
      const config = loadConfig(configPath);
      if (!config) {
        if (ctx.hasUI) ctx.ui.notify("tally: not configured.", "warning");
        return;
      }
      const opener = process.platform === "darwin" ? "open" : "xdg-open";
      await pi.exec(opener, [config.url], { timeout: 10_000 }).catch(() => undefined);
      if (ctx.hasUI) ctx.ui.notify(`tally: ${config.url}`, "info");
    },
  });
}
