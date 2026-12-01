import type { Child } from "hono/jsx";

const NAV = [
  ["/", "Overview"],
  ["/analytics", "Analytics"],
  ["/sessions", "Sessions"],
  ["/activity", "Activity"],
  ["/devices", "Devices"],
] as const;

const TZ_SCRIPT = `(() => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!document.cookie.split("; ").some((c) => c === "tz=" + encodeURIComponent(tz))) {
    document.cookie = "tz=" + encodeURIComponent(tz) + "; path=/; max-age=31536000; samesite=lax";
    location.reload();
  }
})();`;

const CSS = `
body { font: 14px/1.5 system-ui, sans-serif; margin: 0; color: #111; background: #fafafa; }
header { display: flex; gap: 16px; align-items: center; padding: 12px 24px; background: #fff; border-bottom: 1px solid #e5e5e5; }
header a { color: #555; text-decoration: none; } header a.active { color: #111; font-weight: 600; }
header form { margin-left: auto; }
main { padding: 24px; max-width: 1280px; margin: 0 auto; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; margin-bottom: 24px; }
.card { background: #fff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 12px 16px; }
.card .v { font-size: 22px; font-weight: 600; }
.card .k { color: #666; font-size: 12px; }
table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e5e5e5; }
th, td { padding: 6px 10px; border-bottom: 1px solid #eee; text-align: right; white-space: nowrap; }
th:first-child, td:first-child, td.l { text-align: left; }
td.err { color: #b91c1c; white-space: normal; text-align: left; }
.chart { background: #fff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 12px; margin-bottom: 24px; }
.grid3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
`;

export function Layout({ title, path, children }: { title: string; path: string; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} · tally`}</title>
        <link rel="stylesheet" href="/assets/uplot.min.css" />
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <script dangerouslySetInnerHTML={{ __html: TZ_SCRIPT }} />
      </head>
      <body>
        <header>
          <strong>tally</strong>
          {NAV.map(([href, label]) => (
            <a href={href} class={path === href ? "active" : ""}>
              {label}
            </a>
          ))}
          <form method="post" action="/auth/logout">
            <button type="submit">Log out</button>
          </form>
        </header>
        <main>{children}</main>
        <script src="/assets/uplot.min.js" />
        <script src="/assets/charts.js" />
      </body>
    </html>
  );
}
