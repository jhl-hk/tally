import type { Filters } from "../filters";
import type { Metrics, filterOptions } from "../stats";
import { FilterBar, MetricCards, MetricsTable, TrendChart } from "./components";
import { Layout } from "./layout";

type Row = Metrics & { key: string; label: string };

export function OverviewPage(p: {
  f: Filters;
  options: ReturnType<typeof filterOptions>;
  totals: Metrics;
  active: { devices: number; models: number };
  days: { date: string; totalTokens: number; cost: number }[];
  topModels: Row[];
  topDevices: Row[];
  topPurposes: Row[];
}) {
  return (
    <Layout title="Overview" path="/">
      <FilterBar f={p.f} options={p.options} />
      <MetricCards m={p.totals} active={p.active} />
      <TrendChart days={p.days} />
      <div class="grid3">
        <MetricsTable rows={p.topModels} keyHeader="Top models" />
        <MetricsTable rows={p.topDevices} keyHeader="Top devices" />
        <MetricsTable rows={p.topPurposes} keyHeader="Top purposes" />
      </div>
    </Layout>
  );
}
