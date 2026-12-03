import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface TallyConfig {
  url: string;
  token: string;
  hashProject: boolean;
}

/** `~` expands to the home folder; a relative path resolves against the config file's folder. */
function tokenPath(file: string, configPath: string): string {
  if (file === "~" || file.startsWith("~/")) return join(homedir(), file.slice(1));
  return resolve(dirname(configPath), file);
}

function readToken(raw: Record<string, unknown>, configPath: string): string | null {
  if (typeof raw.token === "string" && raw.token) return raw.token;
  if (typeof raw.tokenFile !== "string" || !raw.tokenFile) return null;
  try {
    return readFileSync(tokenPath(raw.tokenFile, configPath), "utf8").trim() || null;
  } catch {
    return null;
  }
}

export function loadConfig(path: string): TallyConfig | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (typeof raw.url !== "string" || !raw.url) return null;
    const token = readToken(raw, path);
    if (!token) return null;
    return { url: raw.url, token, hashProject: raw.hashProject === true };
  } catch {
    return null;
  }
}
