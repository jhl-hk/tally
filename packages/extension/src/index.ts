import { hostname } from "node:os";
import { join } from "node:path";
import { loadConfig, type TallyConfig } from "./config";
import type { ExtensionAPI, ExtensionContext } from "./omp";
import { sessionsDir, tallyDir } from "./paths";
import { runSync, type SyncResult } from "./sync";

declare const __TALLY_VERSION__: string;

const INTERVAL_MS = 5 * 60_000;
const SHUTDOWN_WAIT_MS = 5_000;

function time(): string {
  return new Date().toTimeString().slice(0, 5);
}

function statusText(r: SyncResult): string {
  switch (r.error) {
    case undefined:
      return `tally ok ${time()}`;
    case "unauthorized":
      return "tally: token rejected";
    case "locked":
      return `tally ok ${time()}`;
    default:
      return `tally: offline, retrying (${r.pendingFiles} files)`;
  }
}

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

  const setStatus = (ctx: ExtensionContext, text: string) => {
    if (ctx.hasUI) ctx.ui.setStatus("tally", text);
  };

  const sync = (ctx: ExtensionContext, force: boolean): Promise<SyncResult | null> => {
    const config: TallyConfig | null = loadConfig(configPath);
    if (!config) {
      setStatus(ctx, "tally: not configured");
      return Promise.resolve(null);
    }
    if (!force && rejectedToken === config.token) return Promise.resolve(null);
    if (running) return running;
    running = runSync({
      sessionsDir: sessionsDir(),
      statePath: join(dir, "state.json"),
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
        setStatus(ctx, statusText(r));
        return r;
      })
      .catch((err: unknown) => {
        pi.logger.warn(`tally: sync failed: ${String(err)}`);
        setStatus(ctx, "tally: sync error");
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
