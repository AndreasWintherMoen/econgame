import { useState } from "react";
import {
  TIME_RANGE_QUARTERS,
  quarterLabel,
  useGameStore,
} from "../state/store";

export interface TimeSeriesAxisProps {
  syncedX: number | null;
  onHoverX: (x: number | null) => void;
  xMin: number;
  xMax: number;
  xInterval: number;
  xFormatter: (q: number) => string;
}

function quarterFormatter(q: number): string {
  return quarterLabel(Math.round(q));
}

function pickInterval(spanQuarters: number): number {
  if (spanQuarters <= 8) return 1;
  if (spanQuarters <= 24) return 4;
  if (spanQuarters <= 60) return 8;
  if (spanQuarters <= 140) return 20;
  return 40;
}

/**
 * Bundles axis bounds, formatter, and cross-chart hover state for any tab
 * showing quarterly time-series LineCharts. Spread the result onto each chart.
 */
export function useTimeSeriesAxis(): TimeSeriesAxisProps {
  const run = useGameStore((s) => s.run);
  const range = useGameStore((s) => s.timeRange);
  const [hoveredX, setHoveredX] = useState<number | null>(null);
  const cur = run?.history[run.history.length - 1];
  const lookback = TIME_RANGE_QUARTERS[range];
  const rawMin = cur
    ? Number.isFinite(lookback)
      ? Math.max(0, cur.quarter - lookback)
      : (run?.history[0]?.quarter ?? 0)
    : 0;
  const rawMax = cur?.quarter ?? 0;
  // Snap to year boundaries so ticks land on Q1.
  const xMin = Math.floor(rawMin / 4) * 4;
  const xMax = Math.ceil(rawMax / 4) * 4;
  const xInterval = pickInterval(xMax - xMin);
  return {
    syncedX: hoveredX,
    onHoverX: setHoveredX,
    xMin,
    xMax,
    xInterval,
    xFormatter: quarterFormatter,
  };
}
