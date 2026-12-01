import { type Filters, filtersToQuery } from "../filters";
import type { CallRow, filterOptions } from "../stats";
import { CallsTable, FilterBar } from "./components";
import { Layout } from "./layout";

export function ActivityPage(p: { f: Filters; options: ReturnType<typeof filterOptions>; rows: CallRow[]; page: number; hasMore: boolean }) {
  return (
    <Layout title="Activity" path="/activity">
      <FilterBar f={p.f} options={p.options} />
      <CallsTable rows={p.rows} tz={p.f.tz} />
      <p>
        {p.page > 1 && <a href={`/activity${filtersToQuery(p.f, { page: String(p.page - 1) })}`}>Newer</a>}{" "}
        {p.hasMore && <a href={`/activity${filtersToQuery(p.f, { page: String(p.page + 1) })}`}>Older</a>}
      </p>
    </Layout>
  );
}
