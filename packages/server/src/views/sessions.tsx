import type { Filters } from "../filters";
import { fmtCost, fmtInt, fmtPct, fmtTime, fmtTokens } from "../format";
import type { CallRow, SessionSummary, filterOptions } from "../stats";
import { CallsTable, FilterBar } from "./components";
import { Layout } from "./layout";

export function SessionsPage(p: { f: Filters; options: ReturnType<typeof filterOptions>; rows: SessionSummary[] }) {
  return (
    <Layout title="Sessions" path="/sessions">
      <FilterBar f={p.f} options={p.options} />
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th class="l">Session</th>
              <th class="l">Project</th>
              <th class="l">Device</th>
              <th>Last call</th>
              <th>Subagents</th>
              <th>Calls</th>
              <th>Tokens</th>
              <th>Hit rate</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.map((s) => (
              <tr>
                <td class="l">
                  <a href={`/sessions/${encodeURIComponent(s.rootId)}`}>{s.title}</a>
                </td>
                <td class="l">{s.project}</td>
                <td class="l">{s.device}</td>
                <td>{fmtTime(s.lastTs, p.f.tz)}</td>
                <td>{fmtInt(s.subagents)}</td>
                <td>{fmtInt(s.calls)}</td>
                <td>{fmtTokens(s.totalTokens)}</td>
                <td>{fmtPct(s.cacheHitRate)}</td>
                <td>{fmtCost(s.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
}

export function SessionDetailPage(p: {
  tz: string;
  sessions: { sessionId: string; parentSessionId: string | null; title: string; project: string }[];
  calls: CallRow[];
}) {
  const root = p.sessions.find((s) => s.parentSessionId === null) ?? p.sessions[0];
  return (
    <Layout title={root?.title || "Session"} path="/sessions">
      <h2>{root?.title || root?.sessionId}</h2>
      <p>
        {root?.project} · {p.sessions.length - 1} subagent sessions · {p.calls.length} calls
      </p>
      <CallsTable rows={p.calls} tz={p.tz} />
    </Layout>
  );
}
