import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { CallRecord, SessionRecord } from "@tally/shared";
import { entryToCall, parseHead, readCompleteLines, readHead, runtimeVersion } from "./parse";
import type { FileState } from "./state";

export interface FileScan {
  path: string;
  session: SessionRecord | null;
  calls: CallRecord[];
  badLines: number;
  state: FileState;
  /** runtime.version of the last new entry that has one. */
  ompVersion: string | null;
}

export interface ScanOptions {
  hashProject: boolean;
  resolveSessionId: (path: string) => string | null;
}

export function listSessionFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((p) => p.endsWith(".jsonl"))
    .map((p) => join(root, p))
    .sort();
}

export function scanFile(path: string, prev: FileState | undefined, opts: ScanOptions): FileScan | null {
  if (prev?.skip) return null;
  const { size, mtimeMs } = statSync(path);
  if (prev && prev.size === size && prev.mtimeMs === mtimeMs) return null;
  const head = parseHead(readHead(path));
  if (head === "incomplete") return null;
  if (head === "not-session") {
    return { path, session: null, calls: [], badLines: 0, state: { offset: 0, skip: true }, ompVersion: null };
  }

  let offset = prev?.offset ?? 0;
  if (size < offset) offset = 0;
  const { lines, nextOffset } = readCompleteLines(path, offset);

  const parentPath = head.continuationOf === null ? head.parentSessionPath : null;
  const agentType = parentPath ? "sub" : "main";
  const startedAt = Date.parse(head.startedAt);
  const calls: CallRecord[] = [];
  let badLines = 0;
  let ompVersion: string | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      badLines++;
      continue;
    }
    ompVersion = runtimeVersion(entry) ?? ompVersion;
    const call = entryToCall(entry, head.sessionId, agentType);
    if (call && !(Date.parse(call.ts) < startedAt)) calls.push(call);
  }

  const needsSession = calls.length > 0 || prev?.sessionId === undefined || prev.title !== head.title;
  const session: SessionRecord | null = needsSession
    ? {
        sessionId: head.sessionId,
        parentSessionId: parentPath ? opts.resolveSessionId(parentPath) : null,
        project: opts.hashProject ? createHash("sha256").update(head.cwd).digest("hex") : head.cwd,
        title: head.title,
        startedAt: head.startedAt,
      }
    : null;

  return {
    path,
    session,
    calls,
    badLines,
    ompVersion,
    state: { offset: nextOffset, sessionId: head.sessionId, title: head.title, size, mtimeMs },
  };
}
