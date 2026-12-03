import { type Filters, filtersToQuery, parseFilters } from "@tally/server/filters";
import type { AstroGlobal } from "astro";

/** Filters from the query string, in the browser's time zone (the `tz` cookie set by the layout). */
export function pageFilters(astro: Pick<AstroGlobal, "url" | "cookies">): Filters {
  return parseFilters(Object.fromEntries(astro.url.searchParams), astro.cookies.get("tz")?.value ?? "UTC");
}

/** 1-based `?page=` number; anything else is page 1. */
export function pageParam(url: URL): number {
  const n = Math.floor(Number(url.searchParams.get("page")));
  return Number.isSafeInteger(n) && n > 1 ? n : 1;
}

/** `?query` for the current filters with `overrides` applied (an undefined override drops the key). */
export function queryWith(f: Filters, overrides: Record<string, string | undefined> = {}): string {
  return filtersToQuery(f, overrides);
}

/** Page description: the resolved date range and time zone. */
export function rangeLabel(f: Filters): string {
  return `${f.fromDate === f.toDate ? f.fromDate : `${f.fromDate} – ${f.toDate}`} · ${f.tz}`;
}
