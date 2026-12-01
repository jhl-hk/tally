# tally

Personal AI usage analytics across devices. Source: omp session files.

- **Server**: one container (`ghcr.io/jhl-hk/tally`) with SQLite and an Astro dashboard behind JYL Passport login.
- **Extension**: one file loaded by omp on each device. It uploads every model call omp records.

Docs:

- [Deployment](docs/deployment.md): Passport client, Docker Compose, reverse proxy, extension install, upgrades, backup, troubleshooting.
- [Configuration](docs/configuration.md): environment variables, `config.json`, what is sent, sync behaviour.

Quick start on the server:

```sh
cp .env.example .env   # fill in
docker compose up -d
```

## Development

```sh
bun install
bun test
bun run typecheck
TALLY_DB_PATH=.temp/dev.db bun --filter @tally/web dev   # dashboard dev server; DB at packages/web/.temp/dev.db; also needs the five required server variables
bun --filter @tally/web build   # writes packages/web/dist; start with bun packages/web/start.ts
```
