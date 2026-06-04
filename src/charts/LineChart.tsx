import type { EChartsOption } from "echarts";
import ReactECharts from "echarts-for-react";
import { useEffect, useRef, useState } from "react";
import { useGameStore } from "../state/store";

export interface SeriesSpec {
  name: string;
  data: ReadonlyArray<readonly [number, number]>;
  color?: string;
  dashed?: boolean;
  /** Optional fuller name shown in the legend tooltip on hover. Use when
   * `name` is an abbreviation (e.g. "Mfg (dur)" with longName
   * "Manufacturing (durable)"). */
  longName?: string;
  /** Plot this series against the secondary (right-hand) y-axis instead of the
   * primary one. Enables a dual-axis chart for two series on different scales
   * (e.g. a leverage ratio and a contribution in pp). */
  secondaryAxis?: boolean;
  /** Start this series hidden in the legend; the user can click its legend
   * entry to reveal it. De-clutters a busy chart while keeping the line one
   * click away. */
  hiddenByDefault?: boolean;
}

export interface ReferenceLine {
  value: number;
  label?: string;
  color?: string;
  /** Which y-axis the value is measured against (0 = primary/left, 1 =
   * secondary/right). Defaults to the primary axis. */
  axis?: 0 | 1;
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
  /** Formatter for the hover-tooltip x-label, when it should differ from the
   * axis-tick formatter (e.g. quarterly tick labels but a precise month in the
   * tooltip). Falls back to `xFormatter`. */
  xTooltipFormatter?: (v: number) => string;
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
  /** Minimum visible span of the primary y-axis (in data units), used only with
   * `yScale`. Guards against the auto-fit zooming into a microscopic range when
   * the data is near-flat (e.g. a held rate path drifting a couple bp) and making
   * that drift read as dramatic. Wider data ranges are unaffected. */
  yMinSpan?: number;
  /** Secondary (right-hand) y-axis. Its presence — or any series with
   * `secondaryAxis` — enables the dual-axis layout. */
  y2Name?: string;
  y2Formatter?: (v: number) => string;
  y2Scale?: boolean;
  /** When set, this chart's legend visibility is persisted in the store under
   * this key, so show/hide choices survive remounts and time-range changes
   * (instead of resetting to the `hiddenByDefault` seed each mount). Must be a
   * stable id, unique per chart. Omit for charts whose legend is ephemeral. */
  persistKey?: string;
  /** Hide this chart's own legend UI while still honouring `legend.selected`
   * for series visibility. Used when an external/shared legend drives the
   * selection (e.g. the Sectors tab's one master legend over every chart). When
   * several charts share a `persistKey`, that one legend controls them all. */
  hideLegend?: boolean;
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
  xTooltipFormatter,
  xMin,
  xMax,
  xInterval,
  syncedX,
  onHoverX,
  yScale,
  yMinSpan,
  y2Name,
  y2Formatter,
  y2Scale,
  persistKey,
  hideLegend,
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
  // every re-render. We track the selection and feed it back into the option so
  // it survives those re-renders. When `persistKey` is set the selection lives
  // in the store (surviving remounts and time-range changes); otherwise it's
  // local component state. Either way it's seeded from any `hiddenByDefault`
  // series so they start hidden until a click — or a stored pref — reveals them.
  const seededSelection: Record<string, boolean> = {};
  for (const s of series) if (s.hiddenByDefault) seededSelection[s.name] = false;

  const storedSelection = useGameStore((s) =>
    persistKey ? s.chartLegends[persistKey] : undefined,
  );
  const setChartLegend = useGameStore((s) => s.setChartLegend);
  const [localSelection, setLocalSelection] =
    useState<Record<string, boolean>>(seededSelection);

  const legendSelected = persistKey
    ? (storedSelection ?? seededSelection)
    : localSelection;

  const updateLegendSelected = (sel: Record<string, boolean>) => {
    if (persistKey) setChartLegend(persistKey, sel);
    else setLocalSelection(sel);
  };
  // The echarts handler is bound once on mount; point a ref at the latest
  // updater so a changing persistKey/store action is never captured stale.
  const updateLegendRef = useRef(updateLegendSelected);
  updateLegendRef.current = updateLegendSelected;

  // Shift-click "isolate" support. echarts' legendselectchanged event carries no
  // keyboard modifier, so a capture-phase mousedown records whether shift was
  // held; the handler then shows only the clicked series (or, when that series
  // is already the sole visible one, restores all). The handler is bound once,
  // so the live selection and series list are read through refs, not captured.
  const shiftHeldRef = useRef(false);
  const legendSelectedRef = useRef(legendSelected);
  legendSelectedRef.current = legendSelected;
  const seriesNamesRef = useRef<string[]>([]);
  seriesNamesRef.current = series.map((s) => s.name);

  useEffect(() => {
    const inst = chartRef.current?.getEchartsInstance();
    if (!inst) return;
    const dom = inst.getDom() as HTMLElement;
    // Capture phase, so the shift flag is recorded before echarts handles the
    // ensuing legend click.
    const onDown = (e: MouseEvent) => {
      shiftHeldRef.current = e.shiftKey;
    };
    dom.addEventListener("mousedown", onDown, true);

    const handler = (...args: unknown[]) => {
      const params = args[0] as
        | { name?: string; selected?: Record<string, boolean> }
        | undefined;
      // Shift-click isolates: show only the clicked series — or, when it is
      // already the sole visible one, restore every series. Computed from the
      // pre-click selection, overriding echarts' default per-item toggle.
      if (shiftHeldRef.current && params?.name) {
        const names = seriesNamesRef.current;
        const sel = legendSelectedRef.current;
        const clicked = params.name;
        const isVisible = (n: string) => sel[n] !== false;
        const alreadyIsolated = names.every(
          (n) => isVisible(n) === (n === clicked),
        );
        const next: Record<string, boolean> = {};
        for (const n of names) next[n] = alreadyIsolated ? true : n === clicked;
        updateLegendRef.current(next);
        return;
      }
      if (params?.selected) updateLegendRef.current({ ...params.selected });
    };
    inst.on("legendselectchanged", handler);
    return () => {
      inst.off("legendselectchanged", handler);
      dom.removeEventListener("mousedown", onDown, true);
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

  const hasY2 = !!y2Name || series.some((s) => s.secondaryAxis);
  const fp = series.findIndex((s) => !s.secondaryAxis);
  const firstPrimaryIdx = fp === -1 ? 0 : fp;
  const firstSecondaryIdx = series.findIndex((s) => s.secondaryAxis);

  const refItem = (r: ReferenceLine) => ({
    yAxis: r.value,
    name: r.label ?? "",
    lineStyle: {
      type: "dashed" as const,
      color: r.color ?? TEXT_DIM,
      opacity: 0.6,
    },
  });
  const primaryRefItems = refLines.filter((r) => r.axis !== 1).map(refItem);
  const secondaryRefItems = refLines.filter((r) => r.axis === 1).map(refItem);
  const syncItems = showSyncLine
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
    : [];
  // The sync vertical and primary-axis ref lines ride on the first primary
  // series; secondary-axis ref lines ride on the first secondary series (so
  // their `yAxis` value is read against the right-hand axis).
  const primaryMarkItems: Array<Record<string, unknown>> = [
    ...primaryRefItems,
    ...syncItems,
  ];

  // Enforce a minimum visible span by widening the auto-fit extent around its
  // midpoint when the data range is narrower than `yMinSpan` (no effect on wider
  // ranges). ECharts calls these with the data's own {min,max}.
  const spanBound = (which: "min" | "max") =>
    yMinSpan === undefined
      ? undefined
      : (e: { min: number; max: number }) => {
          const mid = (e.min + e.max) / 2;
          const half = Math.max((e.max - e.min) / 2, yMinSpan / 2);
          return which === "min" ? mid - half : mid + half;
        };

  const primaryYAxis = {
    type: "value" as const,
    // hideLegend charts reclaim the top band for the plot (grid.top is tight), so
    // an axis name at the top would collide with the title — and the unit already
    // shows on every tick label. Drop the redundant name for those charts.
    name: hideLegend ? undefined : yName,
    scale: yScale ?? false,
    min: spanBound("min"),
    max: spanBound("max"),
    nameTextStyle: { color: TEXT_DIM },
    axisLine: { lineStyle: { color: BORDER } },
    splitLine: { lineStyle: { color: GRID_LINE } },
    axisLabel: {
      color: TEXT_DIM,
      formatter: yFormatter ? ((v: number) => yFormatter(v)) : undefined,
    },
  };
  const secondaryYAxis = {
    type: "value" as const,
    name: hideLegend ? undefined : y2Name,
    scale: y2Scale ?? false,
    position: "right" as const,
    nameTextStyle: { color: TEXT_DIM },
    axisLine: { lineStyle: { color: BORDER } },
    // Hide the right axis's own grid lines so they don't double up on the
    // primary axis's; the right axis just labels the secondary scale.
    splitLine: { show: false as const },
    axisLabel: {
      color: TEXT_DIM,
      formatter: y2Formatter ? ((v: number) => y2Formatter(v)) : undefined,
    },
  };

  const option: EChartsOption = {
    animation: false,
    backgroundColor: "transparent",
    title: title ? { text: title, textStyle: { color: TEXT, fontSize: 14 } } : undefined,
    legend: {
      // Hidden when an external/shared legend drives selection, but kept in the
      // option so `selected` still governs which series are drawn.
      show: !hideLegend && series.length > 1,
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
      // Leave room on the right for the secondary axis's labels + name.
      right: hasY2 ? 56 : 16,
      // With the legend hidden, reclaim the band normally reserved for it (which
      // would otherwise sit empty above the plot) — just leave room for a title.
      top: hideLegend
        ? title
          ? 32
          : 8
        : title
          ? series.length > 5
            ? 84
            : 64
          : 32,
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
        const xTip = xTooltipFormatter ?? xFormatter;
        const xLabel =
          typeof xRaw === "number" && xTip
            ? xTip(xRaw)
            : String(xRaw ?? "");
        const rows = list.map((p) => {
          const point = p as {
            marker?: string;
            seriesName?: string;
            value?: unknown;
          };
          const val = Array.isArray(point.value) ? point.value[1] : point.value;
          // Format against whichever axis this series belongs to.
          const spec = series.find((sp) => sp.name === point.seriesName);
          const fmt = spec?.secondaryAxis ? y2Formatter : yFormatter;
          const formatted =
            typeof val === "number" && fmt ? fmt(val) : String(val);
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
    yAxis: hasY2 ? [primaryYAxis, secondaryYAxis] : primaryYAxis,
    series: series.map((s, i) => {
      const lineColor = s.color ?? PALETTE[i % PALETTE.length];
      // First secondary series carries the right-axis ref lines; first primary
      // series carries the left-axis ref lines plus the x sync line.
      const mark =
        i === firstSecondaryIdx && secondaryRefItems.length > 0
          ? secondaryRefItems
          : i === firstPrimaryIdx && primaryMarkItems.length > 0
            ? primaryMarkItems
            : null;
      return {
        name: s.name,
        type: "line" as const,
        smooth: false,
        symbol: "none",
        yAxisIndex: s.secondaryAxis ? 1 : 0,
        lineStyle: {
          color: lineColor,
          width: 2,
          ...(s.dashed ? { type: "dashed" as const } : {}),
        },
        itemStyle: { color: lineColor },
        data: s.data as Array<[number, number]>,
        ...(mark
          ? {
              markLine: {
                symbol: "none",
                silent: true,
                animation: false,
                label: {
                  color: TEXT_DIM,
                  formatter: "{b}",
                },
                data: mark,
              },
            }
          : {}),
      };
    }),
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
