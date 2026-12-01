# tally web — Design

Replaces the Hono JSX dashboard (spec `2026-12-01-tally-design.md` §3) with an Astro + Tailwind app that follows the JianyueLab design language. Data model, ingest, login, stats queries and the extension are unchanged.

## Scope

- New package `packages/web`: Astro 7 SSR, `@astrojs/node` standalone, run with Bun. It is the only server process.
- Tailwind v4. No `@jianyuelab/*` packages. Tokens, type roles and components are re-implemented in this repo.
- Pages: Overview, Analytics, Sessions, Session detail, Activity, Devices. Same data and filters as today.
- Removed: `packages/server/src/views/`, `assets.ts`, `public/charts.js`, `main.ts`, Hono JSX config.

## Architecture

```
Bun ─ Astro standalone server (packages/web/dist/server/entry.mjs)
        ├─ middleware: session check for every page
        ├─ src/pages/*.astro ─ call stats.ts / devices.ts / tokens.ts directly
        └─ src/pages/api/[...path].ts, src/pages/auth/[...path].ts ─ hono.fetch(request)
```

- `packages/web/src/lib/runtime.ts` is a module singleton: reads env, opens the database, builds the Hono app with `createApp(deps)` from `@tally/server`. Pages and endpoints import it.
- `createApp` keeps only `/api/health`, `/api/ingest` and `/auth/*`. Dashboard routes move to Astro.
- Session check: `verifySession(cookieHeader, secret, allowedAid): boolean` in `@tally/server/auth`, same cookie format as today. Middleware redirects to `/auth/login` when it fails. `/api/*`, `/auth/*` and `/_astro/*` are public.
- Forms (rename, merge, token create, revoke) are POSTs handled in the page frontmatter (`Astro.request.method === "POST"`), then redirect (303). SameSite=Lax keeps cross-site POSTs out.

## Environment

Unchanged five variables. Added:

| name | default | purpose |
|---|---|---|
| `TALLY_DB_PATH` | `/data/tally.db` | database file (replaces the CLI argument) |

`PORT=3000` and `HOST=0.0.0.0` are set in the Dockerfile for the node adapter.

## Design language

Values copied from the JianyueLab token source; semantic names only in components.

- Colours (OKLCH): canvas, surface, surface-hover, inset, fg, fg-muted, line, line-strong, accent (`oklch(0.784 0.171 72.5)`), accent-text, focus-ring, status success/warning/danger/info (fg, bg, border), chart-1…6. Light and dark sets.
- Theme: `data-theme="light|dark"` on `<html>`, set before paint from `localStorage` (default: system preference at first visit, then stored). Toggle in the topbar. No `dark:` classes.
- Type roles: `type-title-1/2/3`, `type-body`, `type-body-sm`, `type-label`, `type-meta` (mono, uppercase, 0.08em), `type-data` (mono, tabular).
- Radius: controls `rounded-xs` (12px), cards `rounded-m` (20px). Tailwind default radii unused.
- Shell: topbar 64px, sidebar 240px, sidebar becomes a drawer below `md`.
- Table: ink top rule, `line` rule between rows, header `type-meta text-fg-muted`, numbers `type-data` right-aligned, horizontal scroll inside a frame.
- Charts: uPlot, series colours from `--chart-*`, axis and grid colours from `fg-muted`/`line`, redrawn on theme change and resize.

## Testing

- Existing unit tests stay (stats, ingest, auth, db, timezone, extension).
- `packages/web/test/pages.test.ts`: builds once, starts the server on a temp database seeded through `ingestBatch`, requests every page with a session cookie: status 200, key content present, user text escaped, unauthenticated request redirects, forms work.
- Visual check: screenshots of every page, light and dark, at 1365px and 390px.
