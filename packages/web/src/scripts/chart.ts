import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { THEME_EVENT } from "./theme";

interface Day {
  date: string;
  totalTokens: number;
  cost: number;
}

const HEIGHT = 240;
const FONT = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const usd = (v: number) => `$${v.toFixed(v !== 0 && Math.abs(v) < 1 ? 3 : 2)}`;
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const fromZero: uPlot.Scale.Range = (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1];

/**
 * Resolved theme colour for the element, so a chart follows the nearest [data-theme].
 * Reads the raw variables behind `--color-*`: `@theme inline` does not emit `--color-*` custom properties.
 */
function token(el: HTMLElement, name: string): string {
  return getComputedStyle(el).getPropertyValue(`--${name}`).trim();
}

function contentWidth(el: HTMLElement): number {
  const s = getComputedStyle(el);
  return Math.max(0, el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight));
}

function options(el: HTMLElement): uPlot.Options {
  const line = token(el, "line");
  const tokens = token(el, "chart-1");
  const cost = token(el, "chart-4");
  const axis: uPlot.Axis = {
    stroke: token(el, "fg-muted"),
    font: FONT,
    grid: { stroke: line, width: 1 },
    ticks: { stroke: line, width: 1, size: 4 },
  };
  return {
    width: contentWidth(el),
    height: HEIGHT,
    scales: { x: { time: true }, tokens: { range: fromZero }, cost: { range: fromZero } },
    cursor: { points: { size: 7 } },
    axes: [
      axis,
      { ...axis, scale: "tokens", size: 56, values: (_u, vals) => vals.map((v) => compact.format(v)) },
      { ...axis, scale: "cost", side: 1, size: 64, grid: { show: false }, values: (_u, vals) => vals.map(usd) },
    ],
    series: [
      { label: "Day", value: (_u, ts) => (ts == null ? "–" : day.format(ts * 1000)) },
      {
        label: "Tokens",
        scale: "tokens",
        stroke: tokens,
        width: 2,
        points: { size: 5, fill: tokens },
        value: (_u, v) => (v == null ? "–" : compact.format(v)),
      },
      {
        label: "Cost",
        scale: "cost",
        stroke: cost,
        width: 2,
        points: { size: 5, fill: cost },
        value: (_u, v) => (v == null ? "–" : usd(v)),
      },
    ],
  };
}

function mount(el: HTMLElement): void {
  const days = JSON.parse(el.dataset.trend ?? "[]") as Day[];
  const data: uPlot.AlignedData = [
    // Day keys are local dates; place each point at the browser's local midnight.
    days.map((d) => new Date(`${d.date}T00:00:00`).getTime() / 1000),
    days.map((d) => d.totalTokens),
    days.map((d) => d.cost),
  ];
  let plot = new uPlot(options(el), data, el);

  document.addEventListener(THEME_EVENT, () => {
    plot.destroy();
    plot = new uPlot(options(el), data, el);
  });

  let frame = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const width = contentWidth(el);
      if (width !== plot.width) plot.setSize({ width, height: HEIGHT });
    });
  }).observe(el);
}

for (const el of document.querySelectorAll<HTMLElement>("[data-trend]")) mount(el);
