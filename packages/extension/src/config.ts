import { readFileSync } from "node:fs";

export interface TallyConfig {
  url: string;
  token: string;
  hashProject: boolean;
}

export function loadConfig(path: string): TallyConfig | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (typeof raw.url !== "string" || !raw.url || typeof raw.token !== "string" || !raw.token) return null;
    return { url: raw.url, token: raw.token, hashProject: raw.hashProject === true };
  } catch {
    return null;
  }
}
