import type { Filters } from "../filters";
import { fmtCost, fmtInt, fmtMs, fmtPct, fmtRate, fmtTime, fmtTokens } from "../format";
import type { CallRow, Metrics, SortDir, SortKey, filterOptions } from "../stats";

type Options = ReturnType<typeof filterOptions>;

function Select({ name, value, items, all }: { name: string; value?: string; items: [string, string][]; all: string }) {
  return (
    <select name={name}>
      <option value="">{all}</option>
      {items.map(([v, label]) => (
        <option value={v} selected={v === value}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function FilterBar({ f, options, extra = {} }: { f: Filters; options: Options; extra?: Record<string, string> }) {
  const pairs = (xs: string[]): [string, string][] => xs.map((x) => [x, x]);
  return (
    <form class="filters" method="get">
      {Object.entries(extra).map(([k, v]) => (
        <input type="hidden" name={k} value={v} />
      ))}
      <select name="range">
        {(["today", "7d", "30d", "custom"] as const).map((r) => (
          <option value={r} selected={r === f.range}>
            {r === "today" ? "Today" : r === "custom" ? "Custom" : `Last ${r.slice(0, -1)} days`}
          </option>
        ))}
      </select>
      <input type="date" name="from" value={f.fromDate} />
      <input type="date" name="to" value={f.toDate} />
      <Select name="device" value={f.device?.toString()} items={options.devices.map((d) => [String(d.id), d.label])} all="All devices" />
      <Select name="provider" value={f.provider} items={pairs(options.providers)} all="All providers" />
      <Select name="model" value={f.model} items={pairs(options.models)} all="All models" />
      <Select name="project" value={f.project} items={pairs(options.projects)} all="All projects" />
      <Select name="agentType" value={f.agentType} items={[["main", "main"], ["sub", "sub"]]} all="All agents" />
      <Select name="purpose" value={f.purpose} items={pairs(options.purposes)} all="All purposes" />
      <button type="submit">Apply</button>
    </form>
  );
}

export function MetricCards({ m, active }: { m: Metrics; active?: { devices: number; models: number } }) {
  const cards: [string, string][] = [
    ["Total tokens", fmtInt(m.totalTokens)],
    ["Calls", fmtInt(m.calls)],
    ["Cost", fmtCost(m.cost)],
    ["Cache hit rate", fmtPct(m.cacheHitRate)],
    ["Input", fmtTokens(m.input)],
    ["Output", fmtTokens(m.output)],
    ["Cache read", fmtTokens(m.cacheRead)],
    ["Cache write", fmtTokens(m.cacheWrite)],
    ["Error rate", fmtPct(m.errorRate)],
    ["Avg TTFT", fmtMs(m.avgTtftMs)],
    ["Output speed", fmtRate(m.tokensPerSecond)],
  ];
  if (active) cards.push(["Active devices", fmtInt(active.devices)], ["Active models", fmtInt(active.models)]);
  return (
    <div class="cards">
      {cards.map(([k, v]) => (
        <div class="card">
          <div class="k">{k}</div>
          <div class="v">{v}</div>
        </div>
      ))}
    </div>
  );
}

const METRIC_COLUMNS: [SortKey, string][] = [
  ["calls", "Calls"],
  ["input", "Input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
  ["cacheHitRate", "Hit rate"],
  ["cost", "Cost"],
];

export interface TableSort {
  key?: SortKey;
  dir: SortDir;
  href: (key: SortKey, dir: SortDir) => string;
}

export function MetricsTable({
  rows,
  keyHeader,
  link,
  sort,
}: {
  rows: (Metrics & { key: string; label: string })[];
  keyHeader: string;
  link?: (key: string) => string;
  sort?: TableSort;
}) {
  return (
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th class="l">{keyHeader}</th>
            {METRIC_COLUMNS.map(([key, title]) => {
              if (!sort) return <th>{title}</th>;
              const current = sort.key === key;
              const next: SortDir = current && sort.dir === "desc" ? "asc" : "desc";
              return (
                <th class={current ? "sorted" : undefined}>
                  <a href={sort.href(key, next)}>
                    {title}
                    {current ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
                  </a>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="l">{link ? <a href={link(r.key)}>{r.label}</a> : r.label}</td>
              <td>{fmtInt(r.calls)}</td>
              <td>{fmtTokens(r.input)}</td>
              <td>{fmtTokens(r.output)}</td>
              <td>{fmtTokens(r.cacheRead)}</td>
              <td>{fmtTokens(r.cacheWrite)}</td>
              <td>{fmtPct(r.cacheHitRate)}</td>
              <td>{fmtCost(r.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CallsTable({ rows, tz }: { rows: CallRow[]; tz: string }) {
  return (
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th class="l">Device</th>
            <th class="l">Model</th>
            <th class="l">Agent</th>
            <th class="l">Purpose</th>
            <th>Input</th>
            <th>Output</th>
            <th>Cache read</th>
            <th>Cache write</th>
            <th>Cost</th>
            <th>TTFT</th>
            <th>Duration</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td>{fmtTime(r.ts, tz)}</td>
              <td class="l">{r.device}</td>
              <td class="l">{r.model}</td>
              <td class="l">{r.agentType}</td>
              <td class="l">{r.purpose}</td>
              <td>{fmtInt(r.input)}</td>
              <td>{fmtInt(r.output)}</td>
              <td>{fmtInt(r.cacheRead)}</td>
              <td>{fmtInt(r.cacheWrite)}</td>
              <td>{fmtCost(r.cost)}</td>
              <td>{fmtMs(r.ttftMs)}</td>
              <td>{fmtMs(r.durationMs)}</td>
              {r.errorMessage ? <td class="err">{r.errorMessage}</td> : <td class="l">{r.stopReason}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TrendChart({ days }: { days: { date: string; totalTokens: number; cost: number }[] }) {
  const series = {
    labels: days.map((d) => d.date),
    series: [
      { name: "Tokens", unit: "tokens", values: days.map((d) => d.totalTokens) },
      { name: "Cost", unit: "usd", values: days.map((d) => d.cost) },
    ],
  };
  return <div class="chart" data-chart data-series={JSON.stringify(series)} />;
}
