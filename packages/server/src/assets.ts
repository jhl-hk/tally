import { Hono } from "hono";

const UPLOT_DIR = `${Bun.resolveSync("uplot/package.json", import.meta.dir).replace(/package\.json$/, "")}dist`;
const FILES: Record<string, { path: string; type: string }> = {
  "uplot.min.js": { path: `${UPLOT_DIR}/uPlot.iife.min.js`, type: "text/javascript" },
  "uplot.min.css": { path: `${UPLOT_DIR}/uPlot.min.css`, type: "text/css" },
  "charts.js": { path: `${import.meta.dir}/public/charts.js`, type: "text/javascript" },
};

export function assetRoutes(): Hono {
  const app = new Hono();
  app.get("/assets/:file", async (c) => {
    const entry = FILES[c.req.param("file")];
    if (!entry) return c.notFound();
    const file = Bun.file(entry.path);
    if (!(await file.exists())) return c.notFound();
    return new Response(file, { headers: { "content-type": entry.type, "cache-control": "public, max-age=86400" } });
  });
  return app;
}
