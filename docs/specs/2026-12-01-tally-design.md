# tally — Design

Personal AI usage analytics across devices. Data source: Oh My Pi (omp).

## Scope

- One omp extension per device. Nothing else is installed on devices.
- One central server with a web dashboard, deployed as one container on a VPS.
- Collects every model call omp records: main agent, subagents and all auxiliary calls.
- Metrics: tokens (input, output, cache read, cache write, reasoning), cache hit rate, cost, calls, errors, latency.
- Cost is the value omp records. No price table, subscriptions or actual-spend tracking.

Not collected: standalone `omp commit` and `omp predict` CLI runs. omp records no usage for them.

## Architecture

```
device (omp + tally extension) ──┐
device (omp + tally extension) ──┼── HTTPS POST /api/ingest ──> tally server (Hono + SQLite) ──> dashboard
device (omp + tally extension) ──┘
```

Repository layout (Bun workspace):

```
tally/
├── packages/
│   ├── shared/      # ingest protocol types and validation
│   ├── extension/   # omp extension, built to one .ts file
│   └── server/      # Hono server, dashboard, SQLite
├── Dockerfile
└── docs/specs/
```

## 1. Collection (extension)

Verified against omp v19.1.0.

### Source

Session JSONL files under `~/.omp/agent/sessions/**/*.jsonl`, scanned recursively.

- Subagent sessions are nested files `<parent>/<agentId>.jsonl`. Their header carries `parentSession`: either the absolute path of the parent file or a bare session id. The extension resolves a path to the parent's session id by reading that file's header and uses a bare id as is. A path to a file that no longer exists resolves to no parent.
- Records taken:
  - `type: "message"` entries with `role: "assistant"` and a `usage` object. `agent_type` is `main`, or `sub` for nested files. `purpose` is `chat`.
  - Every `type: "model_usage"` entry. `purpose` is the entry's `purpose` (e.g. `compaction:*`, `title`, `cache-warm`, `memory:*`, `commit:message`).
- Entries whose `timestamp` is earlier than the session header `timestamp` are skipped.
- A header with `continuationOf` is a continuation session: `agent_type` is `main` and `parent_session_id` is null.
- Records skipped: `usage` inside tool results (`task`, `web_search`, `eval`). These duplicate a subagent file or a `model_usage` entry.
- Line 1 of a file is a `title` record. omp rewrites it in place (padded to a fixed size), so the title is re-read on every scan and a changed title resends the session record.
- Line 2 is the `session` header: `id`, `cwd`, `timestamp`, `parentSession`.
- Files whose first lines are not a title/session pair are skipped (e.g. `changes.jsonl` in session directories).

Extension events are not used as a data source. Auxiliary calls fire no event.

### Fields per call

`entryId`, `timestamp`, `provider`, `model`, `api`, `usage.input`, `usage.output`, `usage.cacheRead`, `usage.cacheWrite`, `usage.reasoningTokens`, `usage.totalTokens`, `usage.premiumRequests`, `usage.cost.{input,output,cacheRead,cacheWrite,total}`, `duration`, `ttft`, `stopReason`, `errorMessage`.

Prompts, responses and tool content are never sent.

### Incremental sync

- State file `~/.omp/agent/tally/state.json`: byte offset per session file.
- Lock file `~/.omp/agent/tally/sync.lock` serializes concurrent omp instances. A stale lock older than 10 minutes is taken over.
- A file is read from its offset to the last complete line. A partial trailing line is left for the next run.
- A file smaller than its saved offset is reread from the start.
- The offset advances only after the server returns 2xx for the batch.
- First run has no state, so it uploads all history.
- The JSONL files are the offline cache. There is no separate queue.

### Triggers

- `session_start`
- `agent_end`
- every 5 minutes (`ctx.setInterval`)
- `session_before_shutdown`

The extension does nothing when `ctx.agent.kind === "sub"`.

### Configuration

`~/.omp/agent/tally/config.json`:

```json
{ "url": "https://tally.example.com", "token": "…", "hashProject": false }
```

- No config file: the extension stays idle and shows a status hint.
- `hashProject: true` sends a SHA-256 of `cwd` instead of the path.
- Device identity is `os.hostname()`.

### In omp

- Status line segment `tally`: last sync time, or the error state.
- `/tally-sync`: run a sync now and report the result.
- `/tally-dashboard`: open the dashboard URL.

### Error handling

- 401: status shows "token rejected". Periodic sync stops until config changes or `/tally-sync` runs.
- 5xx or network error: retry on the next trigger. Offsets unchanged.
- Unparseable line: skipped and counted in the sync result.
- Sync errors never surface as omp errors and never block a turn.

## 2. Server data model and ingest

Bun + TypeScript + Hono. SQLite through `bun:sqlite`, WAL mode.

### Tables

`devices`

| column | notes |
|---|---|
| `id` | integer primary key |
| `hostname` | unique |
| `label` | display name, editable |
| `merged_into` | device id; set when a renamed host is merged |
| `first_seen`, `last_seen`, `last_sync_at` | timestamps |
| `omp_version`, `extension_version` | last reported |

`sessions`

| column | notes |
|---|---|
| `session_id` | primary key (omp session header `id`) |
| `device_id` | first uploader |
| `parent_session_id` | set for subagent sessions |
| `project` | `cwd` or its hash |
| `title` | |
| `started_at` | |

`calls`

| column | notes |
|---|---|
| `session_id`, `entry_id` | composite primary key; the dedup key |
| `device_id` | first uploader |
| `ts` | call timestamp |
| `provider`, `model`, `api` | |
| `agent_type` | `main` or `sub` |
| `purpose` | `chat` or the `model_usage` purpose |
| `input`, `output`, `cache_read`, `cache_write`, `reasoning`, `total_tokens`, `premium_requests` | integers |
| `cost_input`, `cost_output`, `cost_cache_read`, `cost_cache_write`, `cost_total` | USD, real |
| `duration_ms`, `ttft_ms` | nullable |
| `stop_reason`, `error_message` | |

Indexes on `calls`: `ts`, `(model, ts)`, `(device_id, ts)`, `(purpose, ts)`. Project filters join through `sessions`.

`ingest_tokens`: `id`, `name`, `token_hash` (SHA-256), `created_at`, `last_used_at`, `revoked_at`.

`settings`: key/value. Holds the session-signing secret, generated on first start.

All aggregates are computed at query time from `calls`.

### API

`POST /api/ingest`

- Header `Authorization: Bearer <ingest token>`. The token is matched by hash against non-revoked rows.
- Body:

```json
{
  "hostname": "…",
  "ompVersion": "19.1.0",
  "extensionVersion": "27.1.0",
  "sessions": [{ "sessionId": "…", "parentSessionId": null, "project": "…", "title": "…", "startedAt": "…" }],
  "calls": [{ "sessionId": "…", "entryId": "…", "ts": "…", "provider": "…", "model": "…", "…": "…" }]
}
```

- At most 500 calls per request.
- Writes use `INSERT … ON CONFLICT DO NOTHING`. Resubmission is safe.
- Response: `{ "accepted": n, "duplicates": n, "rejected": n }`.
- An invalid record is rejected alone. The batch still succeeds.
- `devices` row upserted by `hostname`. A merged device resolves to its `merged_into` target.

`GET /api/health`: `{ "ok": true }`.

`GET /api/stats/*`: dashboard queries. Requires a dashboard session.

## 3. Dashboard

Server-rendered with Hono JSX, small client scripts, uPlot charts. Served by the same container.

### Filters (all pages)

Time range (today, 7 d, 30 d, custom; browser time zone), device, provider, model, project, agent type, purpose.

### Metric definitions

- Total tokens = input + output + cache read + cache write.
- Cache hit rate = cache read / (input + cache read + cache write).
- Cost = sum of `cost_total`, splittable into input, output, cache read, cache write.
- Error rate = calls with `stop_reason = 'error'` / calls.
- Tokens per second = output / duration, over calls with a duration.

### Pages

| page | content |
|---|---|
| Overview | cards: total tokens, calls, cost, cache hit rate, active devices, active models; daily token and cost trend; top 5 models, devices, purposes |
| Analytics | group by one dimension (time, device, provider, model, project, session, agent type, purpose); sortable table of input, output, cache read, cache write, hit rate, cost, calls; chart |
| Sessions | session list (title, project, device, time, tokens, cost); subagents nested under the parent (one level); detail page lists every call |
| Activity | all calls, newest first, filterable; shows error messages |
| Devices | last sync, omp and extension versions, record counts; rename; merge; ingest token create and revoke |

## 4. Authentication and deployment

### Dashboard login

- JYL Passport OIDC, authorization code flow with PKCE.
- Issuer: `https://passport-api.jianyuelab.co/account/oauth` (discovery verified 2026-12-01: `code`, PKCE `S256`, claim `sub`).
- The ID token `sub` must equal `TALLY_ALLOWED_AID`. Otherwise 403. The 403 page shows the received `sub`.
- Session cookie: HttpOnly, Secure, SameSite=Lax, 30 days, signed with the secret in `settings`.

### Environment variables

| name | purpose |
|---|---|
| `OIDC_ISSUER` | Passport issuer URL |
| `OIDC_CLIENT_ID` | |
| `OIDC_CLIENT_SECRET` | |
| `TALLY_BASE_URL` | public URL; callback is `<base>/auth/callback` |
| `TALLY_ALLOWED_AID` | the only AID allowed to log in |

Database path: `/data/tally.db`, overridable by the first CLI argument. Port: 3000. Everything else lives in SQLite.

### Deployment

- One Docker image based on `oven/bun`. Volume `/data`.
- TLS and domain handled by the VPS reverse proxy.
- First use: log in, create an ingest token on the Devices page, write it into each device's `config.json`.
- Recovery after data loss: delete `~/.omp/agent/tally/state.json` on each device; the next sync reuploads all history.

### Extension distribution

The build outputs `packages/extension/dist/tally.js`. It is copied to `~/.omp/agent/extensions/tally.js`.

## Testing

Extension, against JSONL fixtures:

- assistant messages and `model_usage` entries parsed
- nested subagent files tagged `sub` with the parent id
- `task` tool result usage skipped
- resume from offset; partial trailing line left unread
- offset unchanged after a failed upload

Server:

- resubmitting a batch adds no rows
- invalid token returns 401; revoked token returns 401
- invalid record rejected, rest of batch accepted
- login with a different AID returns 403
- metric queries match hand-computed totals on a fixture dataset
