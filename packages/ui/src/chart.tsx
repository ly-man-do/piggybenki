import { BarChart, HeatmapChart, LineChart, ScatterChart } from "echarts/charts";
import { AxisPointerComponent, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { init, use, type EChartsCoreOption } from "echarts/core";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { useThemeKey } from "./theme.ts";

use([BarChart, HeatmapChart, LineChart, ScatterChart, AxisPointerComponent, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent, CanvasRenderer, SVGRenderer]);

/** What charts call each color, and the theme token it comes from. */
const TOKENS = {
  ink: "foreground", muted: "muted-foreground", line: "border", raised: "card", accent: "chart-line",
  power: "power", gas: "gas", water: "water", trash: "trash", internet: "internet", custom: "custom", unsplit: "unsplit", "heat-low": "heat-low", "heat-high": "heat-high",
} as const;
export type ChartColors = Record<keyof typeof TOKENS, string>;

/** The chart library cannot read oklch, so the browser converts each token to rgba. */
function readColors(css: CSSStyleDeclaration): ChartColors {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  return Object.fromEntries(Object.entries(TOKENS).map(([name, token]) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css.getPropertyValue(`--${token}`).trim();
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [name, `rgba(${r},${g},${b},${+(a! / 255).toFixed(3)})`];
  })) as ChartColors;
}

/** Shared look for axes, tooltips and legends. */
export const chartBase = (c: ChartColors) => ({
  grid: { left: 8, right: 16, top: 16, bottom: 8, outerBoundsMode: "same" as const, outerBoundsContain: "axisLabel" as const },
  tooltip: { backgroundColor: c.raised, borderColor: c.line, textStyle: { color: c.ink, fontSize: 13 }, confine: true },
  legend: { icon: "roundRect", top: 0, left: 0, itemWidth: 12, itemHeight: 12, textStyle: { color: c.ink } },
});
export const axisX = (c: ChartColors) => ({ axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false }, axisLabel: { color: c.muted, hideOverlap: true } });
export const axisY = (c: ChartColors) => ({ splitNumber: 3, splitLine: { lineStyle: { color: c.line } }, axisLabel: { color: c.muted }, nameTextStyle: { color: c.muted, align: "left" as const } });

export function EChart({ label, option, deps, height = 240, canvas = false }: {
  label: string; option: (c: ChartColors) => EChartsCoreOption; deps: unknown[]; height?: number; canvas?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = useThemeKey();
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const colors = readColors(css);
    const chart = init(ref.current!, null, { renderer: canvas ? "canvas" : "svg" });
    chart.setOption({ animation: !matchMedia("(prefers-reduced-motion: reduce)").matches, animationDuration: 300, textStyle: { fontFamily: css.fontFamily }, ...option(colors) });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current!);
    return () => { observer.disconnect(); chart.dispose(); };
  }, [...deps, theme]);
  return <div ref={ref} style={{ height }} role="img" aria-label={label} />;
}
