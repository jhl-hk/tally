const int = new Intl.NumberFormat("en-US");
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const subDollar = new Intl.NumberFormat("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function fmtInt(n: number): string {
  return int.format(n);
}
export function fmtTokens(n: number): string {
  return n >= 100_000 ? compact.format(n) : int.format(n);
}
export function fmtCost(n: number): string {
  return `$${(n < 1 ? subDollar : cents).format(n)}`;
}
export function fmtPct(r: number | null): string {
  return r === null ? "–" : `${(r * 100).toFixed(1)}%`;
}
export function fmtMs(n: number | null): string {
  if (n === null) return "–";
  return n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`;
}
export function fmtRate(n: number | null): string {
  return n === null ? "–" : `${n.toFixed(1)}/s`;
}
export function fmtTime(iso: string, tz: string): string {
  return new Date(iso).toLocaleString("sv-SE", { timeZone: tz, hour12: false }).slice(0, 16);
}
