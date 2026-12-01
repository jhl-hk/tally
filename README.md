# tally

Personal AI usage analytics across devices. Source: omp session files.

## Server

Environment:

| name | value |
|---|---|
| `OIDC_ISSUER` | `https://passport-api.jianyuelab.co/account/oauth` |
| `OIDC_CLIENT_ID` | Passport OAuth client id |
| `OIDC_CLIENT_SECRET` | Passport OAuth client secret |
| `TALLY_BASE_URL` | public URL, e.g. `https://tally.example.com` |
| `TALLY_ALLOWED_AID` | the only account allowed to log in |

Passport client redirect URI: `<TALLY_BASE_URL>/auth/callback`.

Image: `ghcr.io/jhl-hk/tally`. Tags: `main` and `sha-<short>` for each push to main; `<version>` and `latest` for each `v*.*.*` tag. Built for linux/amd64.

With Docker Compose: copy `tally.env.example` to `tally.env`, fill it in, then:

```sh
docker compose up -d
```

Without Compose:

```sh
docker run -d --name tally -p 3000:3000 -v tally-data:/data --env-file tally.env ghcr.io/jhl-hk/tally:main
```

TLS is handled by the reverse proxy in front of port 3000.

First login with a different account shows its `sub`; put that value in `TALLY_ALLOWED_AID` if it is yours.

Backup: the image has no `sqlite3`, so either run `sqlite3 <volume path>/tally.db ".backup backup.db"` on the host (find the path with `docker volume inspect tally-data`) or run `docker run --rm -v tally-data:/data oven/bun:1 bun -e "new (require('bun:sqlite').Database)('/data/tally.db').exec(\"VACUUM INTO '/data/backup.db'\")"`, which writes `backup.db` into the volume.

## Devices

1. Log in, open Devices, create an ingest token.
2. Build the extension: `bun install && bun run build:extension`.
3. Copy `packages/extension/dist/tally.js` to `~/.omp/agent/extensions/tally.js`.
4. Write `~/.omp/agent/tally/config.json`:

   ```json
   { "url": "https://tally.example.com", "token": "tly_…", "hashProject": false }
   ```

5. Restart omp. The first sync uploads all history.

In omp: `/tally-sync` syncs now; `/tally-dashboard` opens the dashboard. The status line shows the last sync.

Re-upload everything (e.g. after restoring an empty database): delete `~/.omp/agent/tally/state.json`.

Not collected: standalone `omp commit` and `omp predict` runs.

## Development

```sh
bun install
bun test
bun run typecheck
```
