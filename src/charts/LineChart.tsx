import ReactECharts from "echarts-for-react";
import type { EChartsOption } from "echarts";

export interface SeriesSpec {
  name: string;
  data: ReadonlyArray<readonly [number, number]>;
  color?: string;
  dashed?: boolean;
}

export interface ReferenceLine {
  value: number;
  label?: string;
  color?: string;
}

export interface LineChartProps {
  title?: string;
  xName?: string;
  yName?: string;
  series: ReadonlyArray<SeriesSpec>;
  refLines?: ReadonlyArray<ReferenceLine>;
  height?: number;
  yFormatter?: (v: number) => string;
}

const PALETTE = ["#4ea1ff", "#ffb84d", "#7ee787", "#ff7b72", "#bc8cff"];
const TEXT = "#d6dde4";
const TEXT_DIM = "#8b96a3";
const BORDER = "#232a31";
const GRID_LINE = "#1a2026";

export function LineChart({
  title,
  xName,
  yName,
  series,
  refLines = [],
  height = 240,
  yFormatter,
}: LineChartProps) {
  const option: EChartsOption = {
    backgroundColor: "transparent",
    title: title ? { text: title, textStyle: { color: TEXT, fontSize: 14 } } : undefined,
    legend: {
      show: series.length > 1,
      textStyle: { color: TEXT_DIM },
      top: title ? 24 : 4,
      right: 8,
    },
    grid: { left: 56, right: 16, top: title ? 56 : 32, bottom: 36 },
    tooltip: {
      trigger: "axis",
      backgroundColor: "#0b0d10",
      borderColor: BORDER,
      textStyle: { color: TEXT },
      valueFormatter: yFormatter
        ? ((v: unknown) => (typeof v === "number" ? yFormatter(v) : String(v))) as (v: unknown) => string
        : undefined,
    },
    xAxis: {
      type: "value",
      name: xName,
      nameTextStyle: { color: TEXT_DIM },
      axisLine: { lineStyle: { color: BORDER } },
      axisLabel: { color: TEXT_DIM },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      name: yName,
      nameTextStyle: { color: TEXT_DIM },
      axisLine: { lineStyle: { color: BORDER } },
      splitLine: { lineStyle: { color: GRID_LINE } },
      axisLabel: {
        color: TEXT_DIM,
        formatter: yFormatter
          ? ((v: number) => yFormatter(v))
          : undefined,
      },
    },
    series: series.map((s, i) => ({
      name: s.name,
      type: "line" as const,
      smooth: false,
      symbol: "none",
      lineStyle: {
        color: s.color ?? PALETTE[i % PALETTE.length],
        width: 2,
        ...(s.dashed ? { type: "dashed" } : {}),
      },
      itemStyle: { color: s.color ?? PALETTE[i % PALETTE.length] },
      data: s.data as Array<[number, number]>,
      ...(i === 0 && refLines.length > 0
        ? {
            markLine: {
              symbol: "none",
              silent: true,
              label: {
                color: TEXT_DIM,
                formatter: "{b}",
              },
              lineStyle: { type: "dashed" as const, color: TEXT_DIM, opacity: 0.6 },
              data: refLines.map((r) => ({
                yAxis: r.value,
                name: r.label ?? "",
                ...(r.color ? { lineStyle: { color: r.color } } : {}),
              })),
            },
          }
        : {}),
    })),
  };

  return (
    <ReactECharts
      option={option}
      style={{ height, width: "100%" }}
      theme="dark"
      notMerge
    />
  );
}
