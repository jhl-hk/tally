# Configuration

## Server

### Environment variables

The first five are required. At startup the server prints `tally: missing environment variables: …` and exits with code 1 if any is missing. It prints `tally: cannot open database …` and exits with code 1 if `TALLY_DB_PATH` cannot be opened.

| name | example | purpose |
|---|---|---|
| `OIDC_ISSUER` | `https://passport-api.jianyuelab.co/account/oauth` | Passport issuer. Discovery is read from `<issuer>/.well-known/openid-configuration` at first login. |
| `OIDC_CLIENT_ID` | | Passport OAuth client ID. |
| `OIDC_CLIENT_SECRET` | | Passport OAuth client secret. Sent with `client_secret_post`. |
| `TALLY_BASE_URL` | `https://tally.example.com` | Public URL. The callback is `<base>/auth/callback`. Cookies get the `Secure` flag when it starts with `https://`. |
| `TALLY_ALLOWED_AID` | | The only Passport `sub` allowed to log in. |
| `TALLY_DB_PATH` | `/data/tally.db` | Optional. SQLite database path. Default `/data/tally.db`. |

With Compose they are read from `.env` next to `compose.yaml`. `.env.example` lists them.

### Fixed settings

| setting | value |
|---|---|
| port | 3000 |
| database | `TALLY_DB_PATH`, default `/data/tally.db` |
| session lifetime | 30 days |
| login attempt lifetime | 10 minutes |
| max request body | 16 MB |
| max calls per upload | 500 |

### Stored in the database

| item | managed from |
|---|---|
| session signing secret | generated at first start; changing it logs everyone out |
| ingest tokens | **Devices → Ingest tokens** (create, revoke); stored as SHA-256 hashes |
| device labels and merges | **Devices** |

## Extension

### File locations

`<agentDir>` is `$PI_CODING_AGENT_DIR` if set, else `~/.omp/agent`.

| path | content |
|---|---|
| `<agentDir>/extensions/tally.js` | the extension |
| `<agentDir>/tally/config.json` | settings (below) |
| `<agentDir>/tally/state.json` | sync position per session file |
| `<agentDir>/tally/sync.lock` | held during a sync; taken over after 10 minutes |
| `<agentDir>/sessions/**/*.jsonl` | omp session files (read only) |

### config.json

```json
{ "url": "https://tally.example.com", "token": "tly_…", "hashProject": false }
```

| key | required | default | meaning |
|---|---|---|---|
| `url` | yes | | server base URL; uploads go to `<url>/api/ingest` |
| `token` | one of `token`, `tokenFile` | | ingest token from the Devices page |
| `tokenFile` | one of `token`, `tokenFile` | | path to a file holding the token (e.g. a decrypted sops secret); surrounding whitespace is trimmed; a relative path is resolved against the folder holding `config.json`, and a leading `~/` expands to your home folder; `token` wins when both are set |
| `hashProject` | no | `false` | `true` sends a SHA-256 of the project directory instead of its path |

The file is read before every sync, so changes need no restart.

### What is sent

Per model call: session ID, entry ID, timestamp, provider, model, API, agent type (`main` or `sub`), purpose, input / output / cache read / cache write / reasoning tokens, premium requests, the cost breakdown omp recorded, duration, time to first token, stop reason, and error message.

Per session: session ID, parent session ID, project directory (or its hash), title, and start time.

Per upload: hostname, omp version, extension version.

Prompts, responses, tool input and tool output are never read or sent.

### When it syncs

- omp starts a session.
- An agent turn ends.
- Every 5 minutes.
- omp shuts down (waits at most 5 seconds).

Subagent processes do not sync; the main process uploads their session files.

After a rejected token, automatic syncs stop until the token in `config.json` changes or `/tally-sync` runs.

### Commands and notifications

| item | effect |
|---|---|
| `/tally-sync` | sync now and report counts |
| `/tally-dashboard` | open `url` in the browser |

Automatic syncs add nothing to the status line. They show an omp notification only when the state changes, once per change:

| notification | when |
|---|---|
| `tally: uploaded N calls of history.` | the first sync on a device finishes |
| `tally: upload failed (HTTP 403); N files will retry.` | uploads start failing (server unreachable, 5xx, or blocked by a proxy) |
| `tally: the server rejected the token. …` | server returned 401 |
| `tally: not configured. …` | `config.json` missing or incomplete |
| `tally: sync failed unexpectedly. See the omp log.` | unexpected error |
| `tally: uploads resumed, N new calls.` | a sync succeeds after a failure |

### Re-uploading history

Delete `<agentDir>/tally/state.json`. The next sync rereads every session file. The server keeps one copy of each call, keyed by session ID and entry ID.

### Not collected

Standalone `omp commit` and `omp predict` runs. omp records no usage for them.
