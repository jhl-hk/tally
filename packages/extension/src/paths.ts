import { homedir } from "node:os";
import { join } from "node:path";

export function agentDir(): string {
  return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent");
}
export function sessionsDir(): string {
  return join(agentDir(), "sessions");
}
export function tallyDir(): string {
  return join(agentDir(), "tally");
}
