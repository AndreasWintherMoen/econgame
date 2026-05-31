import type { EChartsOption } from "echarts";
import ReactECharts from "echarts-for-react";
import { useEffect, useRef, useState } from "react";

export interface SeriesSpec {
  name: string;
  data: ReadonlyArray<readonly [number, number]>;
  color?: string;
  dashed?: boolean;
  /** Optional fuller name shown in the legend tooltip on hover. Use when
   * `name` is an abbreviation (e.g. "Mfg (dur)" with longName
   * "Manufacturing (durable)"). */
  longName?: string;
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
  xFormatter?: (v: number) => string;
  /** Visible x-axis bounds. Used to rescale the chart. */
  xMin?: number;
  xMax?: number;
  /** Forced tick interval on the x-axis. */
  xInterval?: number;
  /** External hover x value to draw a vertical sync line at. */
  syncedX?: number | null;
  /** Reports current hover x in data coords (or null on leave). */
  onHoverX?: (x: number | null) => void;
  /** When true, the y-axis fits the data range with padding instead of forcing
   * zero into view. Useful for level series (e.g. an index) where 0 is far
   * outside the meaningful range. */
  yScale?: boolean;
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
  xFormatter,
  xMin,
  xMax,
  xInterval,
  syncedX,
  onHoverX,
  yScale,
}: LineChartProps) {
  const chartRef = useRef<ReactECharts | null>(null);
  // `locallyHovered` is both rendered (gates the cross-chart sync line) and read
  // inside the native mousemove handler. We keep a ref mirror so the handler can
  // read the latest value without being in the effect's dep array — otherwise
  // the listeners would re-bind on every hover transition.
  const [locallyHovered, setLocallyHovered] = useState(false);
  const locallyHoveredRef = useRef(false);
  const setHovered = (v: boolean) => {
    locallyHoveredRef.current = v;
    setLocallyHovered(v);
  };
  const lastReportedX = useRef<number | null>(null);
  // notMerge is on, so the chart's internal legend selection gets wiped on
  // every re-render. Track it here and feed it back into the option so the
  // user's "hide this series" clicks persist across hover-triggered renders.
  const [legendSelected, setLegendSelected] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    const inst = chartRef.current?.getEchartsInstance();
    if (!inst) return;
    const handler = (...args: unknown[]) => {
      const params = args[0] as
        | { selected?: Record<string, boolean> }
        | undefined;
      if (params?.selected) setLegendSelected({ ...params.selected });
    };
    inst.on("legendselectchanged", handler);
    return () => {
      inst.off("legendselectchanged", handler);
    };
  }, []);

  useEffect(() => {
    const inst = chartRef.current?.getEchartsInstance();
    if (!inst) return;
    const dom = inst.getDom() as HTMLElement;

    const handleMove = (e: MouseEvent) => {
      const rect = dom.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (!inst.containPixel("grid", [px, py])) {
        if (lastReportedX.current !== null) {
          lastReportedX.current = null;
          setHovered(false);
          onHoverX?.(null);
        }
        return;
      }
      const dataX = inst.convertFromPixel({ xAxisIndex: 0 }, px);
      const snapped = Math.round(dataX);
      if (snapped === lastReportedX.current && locallyHoveredRef.current) return;
      lastReportedX.current = snapped;
      setHovered(true);
      onHoverX?.(snapped);
    };

    const handleLeave = () => {
      if (lastReportedX.current === null && !locallyHoveredRef.current) return;
      lastReportedX.current = null;
      setHovered(false);
      onHoverX?.(null);
    };

    dom.addEventListener("mousemove", handleMove);
    dom.addEventListener("mouseleave", handleLeave);
    return () => {
      dom.removeEventListener("mousemove", handleMove);
      dom.removeEventListener("mouseleave", handleLeave);
    };
  }, [onHoverX]);

  const showSyncLine =
    !locallyHovered && syncedX !== null && syncedX !== undefined;

  const markLineItems: Array<Record<string, unknown>> = [
    ...refLines.map((r) => ({
      yAxis: r.value,
      name: r.label ?? "",
      lineStyle: {
        type: "dashed" as const,
        color: r.color ?? TEXT_DIM,
        opacity: 0.6,
      },
    })),
    ...(showSyncLine
      ? [
          {
            xAxis: syncedX,
            lineStyle: {
              type: "solid" as const,
              color: TEXT_DIM,
              opacity: 0.5,
              width: 1,
            },
          },
        ]
      : []),
  ];

  const option: EChartsOption = {
    animation: false,
    backgroundColor: "transparent",
    title: title ? { text: title, textStyle: { color: TEXT, fontSize: 14 } } : undefined,
    legend: {
      show: series.length > 1,
      textStyle: { color: TEXT_DIM },
      top: title ? 24 : 4,
      // Constrain to the right portion of the chart so many-item legends wrap
      // into 2+ rows next to the title rather than overflowing across the
      // y-axis. Few-item legends still fit on one row inside this band.
      left: title ? "35%" : 8,
      right: 8,
      icon: "circle",
      itemWidth: 8,
      itemHeight: 8,
      itemGap: 8,
      selected:
        Object.keys(legendSelected).length > 0 ? legendSelected : undefined,
      tooltip: {
        show: series.some((s) => s.longName),
        backgroundColor: "#0b0d10",
        borderColor: BORDER,
        textStyle: { color: TEXT },
        formatter: (params: { name?: string }) => {
          const match = series.find((s) => s.name === params.name);
          return match?.longName ?? params.name ?? "";
        },
      },
    },
    // Reserve more vertical space above the plot when the legend is likely to
    // wrap to a second row (>5 series in the constrained-width legend band).
    grid: {
      left: 56,
      right: 16,
      top: title ? (series.length > 5 ? 84 : 64) : 32,
      bottom: 36,
    },
    tooltip: {
      trigger: "axis",
      backgroundColor: "#0b0d10",
      borderColor: BORDER,
      textStyle: { color: TEXT },
      axisPointer: {
        type: "line",
        lineStyle: { color: TEXT_DIM, opacity: 0.5 },
      },
      formatter: ((params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0] as { axisValue?: unknown } | undefined;
        const xRaw = first?.axisValue;
        const xLabel =
          typeof xRaw === "number" && xFormatter
            ? xFormatter(xRaw)
            : String(xRaw ?? "");
        const rows = list.map((p) => {
          const point = p as {
            marker?: string;
            seriesName?: string;
            value?: unknown;
          };
          const val = Array.isArray(point.value) ? point.value[1] : point.value;
          const formatted =
            typeof val === "number" && yFormatter
              ? yFormatter(val)
              : String(val);
          return `${point.marker ?? ""}${point.seriesName ?? ""}: ${formatted}`;
        });
        return [xLabel, ...rows].join("<br/>");
      }) as (params: unknown) => string,
    },
    xAxis: {
      type: "value",
      name: xName,
      min: xMin,
      max: xMax,
      interval: xInterval,
      nameTextStyle: { color: TEXT_DIM },
      axisLine: { lineStyle: { color: BORDER } },
      axisLabel: {
        color: TEXT_DIM,
        formatter: xFormatter
          ? ((v: number) => xFormatter(v))
          : undefined,
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      name: yName,
      scale: yScale ?? false,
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
      ...(i === 0 && markLineItems.length > 0
        ? {
            markLine: {
              symbol: "none",
              silent: true,
              animation: false,
              label: {
                color: TEXT_DIM,
                formatter: "{b}",
              },
              data: markLineItems,
            },
          }
        : {}),
    })),
  };

  return (
    <ReactECharts
      ref={chartRef}
      option={option}
      style={{ height, width: "100%" }}
      theme="dark"
      notMerge
    />
  );
}
