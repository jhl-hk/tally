import type { DeviceRow } from "../devices";
import { fmtInt, fmtTime } from "../format";
import type { TokenRow } from "../tokens";
import { Layout } from "./layout";

export function DevicesPage({ devices, tokens, tz }: { devices: DeviceRow[]; tokens: TokenRow[]; tz: string }) {
  return (
    <Layout title="Devices" path="/devices">
      <h2>Devices</h2>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th class="l">Device</th>
              <th class="l">Hostname</th>
              <th>Last sync</th>
              <th>omp</th>
              <th>Extension</th>
              <th>Calls</th>
              <th>Rename</th>
              <th>Merge into</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr>
                <td class="l">{d.label ?? d.hostname}</td>
                <td class="l">
                  {d.hostname}
                  {d.aliases.length > 0 && ` (also ${d.aliases.join(", ")})`}
                </td>
                <td>{d.lastSyncAt ? fmtTime(d.lastSyncAt, tz) : "–"}</td>
                <td>{d.ompVersion ?? "–"}</td>
                <td>{d.extensionVersion ?? "–"}</td>
                <td>{fmtInt(d.calls)}</td>
                <td>
                  <form method="post" action={`/devices/${d.id}/rename`}>
                    <input name="label" value={d.label ?? ""} placeholder={d.hostname} />
                    <button type="submit">Save</button>
                  </form>
                </td>
                <td>
                  <form method="post" action={`/devices/${d.id}/merge`}>
                    <select name="target">
                      {devices
                        .filter((t) => t.id !== d.id)
                        .map((t) => (
                          <option value={String(t.id)}>{t.label ?? t.hostname}</option>
                        ))}
                    </select>
                    <button type="submit">Merge</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Ingest tokens</h2>
      <form method="post" action="/tokens">
        <input name="name" placeholder="Token name" required />
        <button type="submit">Create token</button>
      </form>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th class="l">Name</th>
              <th>Created</th>
              <th>Last used</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr>
                <td class="l">{t.name}</td>
                <td>{fmtTime(t.createdAt, tz)}</td>
                <td>{t.lastUsedAt ? fmtTime(t.lastUsedAt, tz) : "–"}</td>
                <td>{t.revokedAt ? "revoked" : "active"}</td>
                <td>
                  {!t.revokedAt && (
                    <form method="post" action={`/tokens/${t.id}/revoke`}>
                      <button type="submit">Revoke</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
}

export function TokenCreatedPage({ name, token, baseUrl }: { name: string; token: string; baseUrl: string }) {
  const config = JSON.stringify({ url: baseUrl, token, hashProject: false }, null, 2);
  return (
    <Layout title="Token created" path="/devices">
      <h2>Token "{name}" created</h2>
      <p>Shown once. Save it to ~/.omp/agent/tally/config.json on each device:</p>
      <pre>{config}</pre>
      <p>
        <a href="/devices">Back to devices</a>
      </p>
    </Layout>
  );
}
