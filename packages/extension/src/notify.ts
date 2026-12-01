import type { SyncResult } from "./sync";

export type SyncHealth = "ok" | "offline" | "unauthorized" | "unconfigured" | "crashed";
export type SyncOutcome = SyncResult | "unconfigured" | "crashed";

export interface Notice {
  message: string;
  type: "info" | "warning" | "error";
}

const count = new Intl.NumberFormat("en-US");

function stateOf(outcome: SyncOutcome): SyncHealth | null {
  if (outcome === "unconfigured" || outcome === "crashed") return outcome;
  switch (outcome.error) {
    case undefined:
      return "ok";
    case "locked":
      return null;
    case "unauthorized":
      return "unauthorized";
    default:
      return "offline";
  }
}

function failureNotice(state: SyncHealth, outcome: SyncOutcome): Notice {
  switch (state) {
    case "unauthorized":
      return { message: "tally: the server rejected the token. Check ~/.omp/agent/tally/config.json.", type: "error" };
    case "unconfigured":
      return { message: "tally: not configured. Create ~/.omp/agent/tally/config.json.", type: "warning" };
    case "crashed":
      return { message: "tally: sync failed unexpectedly. See the omp log.", type: "error" };
    default: {
      const r = outcome as SyncResult;
      const reason = r.status ? `HTTP ${r.status}` : r.error;
      return { message: `tally: upload failed (${reason}); ${r.pendingFiles} files will retry.`, type: "warning" };
    }
  }
}

/**
 * Decides whether an automatic sync deserves a notification.
 * Only state changes are announced: a new failure, recovery, or the initial history import.
 */
export function decideNotice(
  prev: SyncHealth | null,
  outcome: SyncOutcome,
  initialImport: boolean,
): { kind: SyncHealth | null; notice?: Notice } {
  const state = stateOf(outcome);
  if (state === null) return { kind: prev };
  if (state !== "ok") return state === prev ? { kind: state } : { kind: state, notice: failureNotice(state, outcome) };
  const accepted = (outcome as SyncResult).accepted;
  if (prev !== null && prev !== "ok") {
    return { kind: "ok", notice: { message: `tally: uploads resumed, ${count.format(accepted)} new calls.`, type: "info" } };
  }
  if (initialImport && accepted > 0) {
    return { kind: "ok", notice: { message: `tally: uploaded ${count.format(accepted)} calls of history.`, type: "info" } };
  }
  return { kind: "ok" };
}
