import { type Filters, filtersToQuery } from "../filters";
import { DIMENSIONS, type Dimension, type Metrics, type SortDir, type SortKey, type filterOptions } from "../stats";
import { FilterBar, MetricsTable, TrendChart } from "./components";
import { Layout } from "./layout";

const LABELS: Record<Dimension, string> = {
  day: "Day",
  device: "Device",
  provider: "Provider",
  model: "Model",
  project: "Project",
  session: "Session",
  agentType: "Agent type",
  purpose: "Purpose",
};

export function AnalyticsPage(p: {
  f: Filters;
  options: ReturnType<typeof filterOptions>;
  dim: Dimension;
  sort?: SortKey;
  dir: SortDir;
  rows: (Metrics & { key: string; label: string })[];
  days: { date: string; totalTokens: number; cost: number }[];
}) {
  return (
    <Layout title="Analytics" path="/analytics">
      <FilterBar f={p.f} options={p.options} extra={{ dim: p.dim, ...(p.sort ? { sort: p.sort } : {}), ...(p.dir === "asc" ? { dir: "asc" } : {}) }} />
      <p>
        Group by:{" "}
        {DIMENSIONS.map((d) => (
          <>
            {d === p.dim ? <strong>{LABELS[d]}</strong> : <a href={`/analytics${filtersToQuery(p.f, { dim: d })}`}>{LABELS[d]}</a>}{" "}
          </>
        ))}
      </p>
      <TrendChart days={p.days} />
      <MetricsTable
        rows={p.rows}
        keyHeader={LABELS[p.dim]}
        sort={{
          key: p.sort,
          dir: p.dir,
          href: (sort, dir) => `/analytics${filtersToQuery(p.f, { dim: p.dim, sort, dir: dir === "asc" ? "asc" : undefined })}`,
        }}
        link={p.dim === "session" ? (k) => `/sessions/${encodeURIComponent(k)}` : undefined}
      />
    </Layout>
  );
}
