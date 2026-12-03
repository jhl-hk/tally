# Deployment

tally has two parts:

- **Server**: one container. It stores usage in SQLite and serves the Astro dashboard.
- **Extension**: one file per device, loaded by omp. It uploads usage to the server.

Settings for both are listed in [configuration.md](configuration.md).

## Requirements

- A host with Docker and Docker Compose, reachable over HTTPS.
- A reverse proxy that terminates TLS (Caddy, nginx, Traefik).
- A JYL Passport account. Its AID becomes `TALLY_ALLOWED_AID`.
- omp on every device that should report usage.

## 1. Create the Passport OAuth client

Create a client in Passport admin with:

| field | value |
|---|---|
| name | `tally` |
| creator AID | your AID |
| redirect URI | `https://<your domain>/auth/callback` |

Save the client ID and client secret. The secret is shown once.

tally requests the `openid` scope. It authenticates to the token endpoint with `client_secret_post`.

## 2. Start the server

On the host:

```sh
mkdir tally && cd tally
curl -fsSLO https://raw.githubusercontent.com/jhl-hk/tally/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/jhl-hk/tally/main/.env.example
```

Fill in `.env`:

```sh
OIDC_ISSUER=https://passport-api.jianyuelab.co/account/oauth
OIDC_CLIENT_ID=<client id>
OIDC_CLIENT_SECRET=<client secret>
TALLY_BASE_URL=https://<your domain>
TALLY_ALLOWED_AID=<your AID>
```

Start it:

```sh
docker compose up -d
docker compose ps    # STATUS shows "healthy" after about 30 s
```

The container listens on port 3000. Data is kept in the Docker volume `tally-data`, at `/data/tally.db`.

Without Compose:

```sh
docker run -d --name tally --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v tally-data:/data --env-file .env \
  --read-only --tmpfs /tmp --security-opt no-new-privileges:true --cap-drop ALL \
  ghcr.io/jhl-hk/tally:main
```

## 3. Put it behind the reverse proxy

The proxy forwards your domain to `localhost:3000`. Caddy example:

```
tally.example.com {
	reverse_proxy localhost:3000
}
```

`TALLY_BASE_URL` must be the public HTTPS URL, with no trailing path. The login callback and the `Secure` cookie flag are both derived from it.

`compose.yaml` publishes the port on loopback only (`127.0.0.1:3000:3000`), because Docker's port publishing bypasses host firewalls such as ufw. Keep it that way when the proxy runs on the same host; if the proxy runs elsewhere, change it to `"3000:3000"` and restrict access to the proxy. The container also runs with a read-only root filesystem (only `/data` and a `/tmp` tmpfs are writable), `no-new-privileges`, and all capabilities dropped.

Check it:

```sh
curl https://<your domain>/api/health    # {"ok":true}
```

## 4. Log in

Open `https://<your domain>/`. It redirects to Passport.

- **Your AID matches `TALLY_ALLOWED_AID`:** you land on Overview.
- **403 page:** it shows the `sub` Passport returned. If that is your account, put the value in `TALLY_ALLOWED_AID` and run `docker compose up -d`.

A login lasts 30 days.

## 5. Create an ingest token

1. Open **Devices** and create a token under **Ingest tokens**.
2. Copy the config block from the page. The token is shown once.

One token can be shared by every device. Devices are told apart by hostname.

## 6. Install the extension on each device

Build it (on any machine with Bun):

```sh
git clone https://github.com/jhl-hk/tally.git && cd tally
bun install
bun run build:extension    # writes packages/extension/dist/tally.js
```

On each device:

```sh
mkdir -p ~/.omp/agent/extensions ~/.omp/agent/tally
cp packages/extension/dist/tally.js ~/.omp/agent/extensions/tally.js
```

Write `~/.omp/agent/tally/config.json`:

```json
{ "url": "https://<your domain>", "token": "tly_…", "hashProject": false }
```

Restart omp. The first sync uploads all session history on the device and then shows the notification `tally: uploaded N calls of history.`

Check it in omp:

- Run `/tally-sync`. It reports how many calls were new, duplicate or rejected.
- Open **Activity** in the dashboard. New calls appear after the next sync.

## Upgrading

Server:

```sh
docker compose pull && docker compose up -d
```

| image tag | content |
|---|---|
| `main` | latest commit on main |
| `sha-<short>` | one specific commit |
| `<version>`, `latest` | released `v*.*.*` tags |

To pin a release, set `image: ghcr.io/jhl-hk/tally:<version>` in `compose.yaml`.

Extension: rebuild `tally.js`, copy it over the old file on each device, restart omp. Sync state is kept.

## Backup and restore

The database is one SQLite file in the `tally-data` volume.

Back up (writes `backup.db` next to the database):

```sh
docker run --rm -v tally-data:/data oven/bun:1 \
  bun -e "new (require('bun:sqlite').Database)('/data/tally.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker run --rm -v tally-data:/data -v "$PWD":/out oven/bun:1 \
  sh -c "mv /data/backup.db /out/tally-$(date +%F).db"
```

`VACUUM INTO` fails if `/data/backup.db` already exists. The second command moves it out.

Restore:

```sh
docker compose stop
docker run --rm --user bun -v tally-data:/data -v "$PWD":/in:ro oven/bun:1 \
  sh -c "rm -f /data/tally.db-wal /data/tally.db-shm && cp /in/tally-YYYY-MM-DD.db /data/tally.db"
docker compose start
```

Calls made after the backup are not lost. Each device can re-upload its full history: delete `~/.omp/agent/tally/state.json` on the device and run `/tally-sync`. The server drops calls it already has.

## Troubleshooting

| symptom | cause | fix |
|---|---|---|
| container exits with `tally: missing environment variables: …` | a variable in `.env` is empty | fill it in, `docker compose up -d` |
| container exits with `tally: cannot open database …` | `/data` is not writable by the `bun` user | `chown` the volume to UID 1000, `docker compose up -d` |
| login shows `Login failed` | wrong client secret, or redirect URI not registered | check `OIDC_CLIENT_SECRET` and the redirect URI in Passport |
| login shows `Login expired` | more than 10 min between redirect and callback | start again at `/auth/login` |
| login returns 403 | `sub` differs from `TALLY_ALLOWED_AID` | copy the `sub` from the 403 page into `.env` |
| login redirects back to `/auth/login` | `TALLY_BASE_URL` is `https://` but the dashboard is opened over `http://` | open the dashboard over HTTPS |
| notification `tally: not configured` | `config.json` missing, or `url`/`token` empty | write `~/.omp/agent/tally/config.json` |
| notification `tally: the server rejected the token` | token revoked or mistyped | create a new token, update `config.json`, run `/tally-sync` |
| notification `tally: upload failed (HTTP 5xx or network)` | server unreachable or returning 5xx | check `/api/health`; uploads resume on their own |
| notification `tally: upload failed (HTTP 403)` | a proxy (e.g. Cloudflare bot protection) challenges the upload | skip WAF/bot checks for `<host>/api/*` |
| device listed twice after a hostname change | devices are identified by hostname | **Devices → Merge into** the new entry |
