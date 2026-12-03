import { addDays, isValidTimeZone, localDate, localMidnightUtc } from "./timezone";

export type Range = "today" | "7d" | "30d" | "custom";

export interface Filters {
  range: Range;
  fromDate: string;
  toDate: string;
  from: string;
  to: string;
  tz: string;
  device?: number;
  provider?: string;
  model?: string;
  project?: string;
  agentType?: "main" | "sub";
  purpose?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CUSTOM_DAYS = 366;

/** A real calendar date: rejects e.g. 2026-02-31, which would round-trip to another day. */
function isDate(v: string | undefined): v is string {
  return v !== undefined && DATE.test(v) && addDays(v, 0) === v;
}

function nonEmpty(v: string | undefined): string | undefined {
  return v && v.length > 0 ? v : undefined;
}

export function parseFilters(q: Record<string, string | undefined>, tzIn: string, now = Date.now()): Filters {
  const tz = isValidTimeZone(tzIn) ? tzIn : "UTC";
  const today = localDate(now, tz);
  let range: Range = q.range === "today" || q.range === "30d" || q.range === "custom" ? q.range : "7d";

  let fromDate: string;
  let toDate = today;
  if (range === "today") fromDate = today;
  else if (range === "30d") fromDate = addDays(today, -29);
  else if (
    range === "custom" &&
    isDate(q.from) &&
    isDate(q.to) &&
    q.from <= q.to &&
    q.to < addDays(q.from, MAX_CUSTOM_DAYS)
  ) {
    fromDate = q.from;
    toDate = q.to;
  } else {
    range = "7d";
    fromDate = addDays(today, -6);
  }

  const device = Number(q.device);
  const f: Filters = {
    range,
    fromDate,
    toDate,
    from: new Date(localMidnightUtc(fromDate, tz)).toISOString(),
    to: new Date(localMidnightUtc(addDays(toDate, 1), tz)).toISOString(),
    tz,
  };
  if (Number.isInteger(device) && device > 0) f.device = device;
  const provider = nonEmpty(q.provider);
  if (provider) f.provider = provider;
  const model = nonEmpty(q.model);
  if (model) f.model = model;
  const project = nonEmpty(q.project);
  if (project) f.project = project;
  if (q.agentType === "main" || q.agentType === "sub") f.agentType = q.agentType;
  const purpose = nonEmpty(q.purpose);
  if (purpose) f.purpose = purpose;
  return f;
}

export function filtersToQuery(f: Filters, overrides: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams();
  const base: Record<string, string | undefined> = {
    range: f.range,
    from: f.range === "custom" ? f.fromDate : undefined,
    to: f.range === "custom" ? f.toDate : undefined,
    device: f.device?.toString(),
    provider: f.provider,
    model: f.model,
    project: f.project,
    agentType: f.agentType,
    purpose: f.purpose,
  };
  for (const [k, v] of Object.entries({ ...base, ...overrides })) if (v) params.set(k, v);
  const s = params.toString();
  return s ? `?${s}` : "";
}
