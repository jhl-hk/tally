import { readFileSync } from "node:fs";

export interface TallyConfig {
  url: string;
  token: string;
  hashProject: boolean;
}

function readToken(raw: Record<string, unknown>): string | null {
  if (typeof raw.token === "string" && raw.token) return raw.token;
  if (typeof raw.tokenFile !== "string" || !raw.tokenFile) return null;
  try {
    return readFileSync(raw.tokenFile, "utf8").trim() || null;
  } catch {
    return null;
  }
}

export function loadConfig(path: string): TallyConfig | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (typeof raw.url !== "string" || !raw.url) return null;
    const token = readToken(raw);
    if (!token) return null;
    return { url: raw.url, token, hashProject: raw.hashProject === true };
  } catch {
    return null;
  }
}
