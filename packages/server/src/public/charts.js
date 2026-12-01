// Renders every <div data-chart> from the JSON in its data-series attribute.
// Format: { labels: string[], series: [{ name, values: number[], unit: "tokens" | "usd" }] }
for (const el of document.querySelectorAll("[data-chart]")) {
  const spec = JSON.parse(el.dataset.series);
  const xs = spec.labels.map((d) => new Date(`${d}T00:00:00`).getTime() / 1000);
  const fmt = (unit) => (u, v) => (unit === "usd" ? `$${v.toFixed(2)}` : Intl.NumberFormat("en", { notation: "compact" }).format(v));
  const colors = ["#3b82f6", "#f59e0b", "#10b981", "#ef4444"];
  const style = getComputedStyle(el);
  const opts = {
    width: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    height: 240,
    scales: { x: { time: true }, y: {}, usd: {} },
    axes: [
      {},
      { scale: "y", values: (u, vals) => vals.map((v) => fmt("tokens")(u, v)) },
      { scale: "usd", side: 1, grid: { show: false }, values: (u, vals) => vals.map((v) => fmt("usd")(u, v)) },
    ],
    series: [
      {},
      ...spec.series.map((s, i) => ({
        label: s.name,
        scale: s.unit === "usd" ? "usd" : "y",
        stroke: colors[i % colors.length],
        width: 2,
        value: (u, v) => (v == null ? "–" : fmt(s.unit)(u, v)),
      })),
    ],
  };
  new uPlot(opts, [xs, ...spec.series.map((s) => s.values)], el);
}
