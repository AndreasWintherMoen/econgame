import { useState } from "react";
import { WEEKS_PER_QUARTER, WEEKS_PER_YEAR } from "../sim/time";
import {
  TIME_RANGE_WEEKS,
  monthLabel,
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
  xTooltipFormatter: (q: number) => string;
}

function weekFormatter(week: number): string {
  return quarterLabel(Math.round(week));
}

// Axis ticks stay quarterly (sparse + readable); the hover tooltip resolves to
// the precise calendar month instead.
function monthTooltipFormatter(week: number): string {
  return monthLabel(Math.round(week));
}

function pickInterval(spanWeeks: number): number {
  if (spanWeeks <= WEEKS_PER_QUARTER * 8) return WEEKS_PER_QUARTER; // every quarter
  if (spanWeeks <= WEEKS_PER_QUARTER * 24) return WEEKS_PER_YEAR; // yearly
  if (spanWeeks <= WEEKS_PER_QUARTER * 60) return WEEKS_PER_YEAR * 2; // every 2y
  if (spanWeeks <= WEEKS_PER_QUARTER * 140) return WEEKS_PER_YEAR * 5; // every 5y
  return WEEKS_PER_YEAR * 10; // every 10y
}

/**
 * Bundles axis bounds, formatter, and cross-chart hover state for any tab
 * showing weekly time-series LineCharts. Spread the result onto each chart.
 */
export function useTimeSeriesAxis(): TimeSeriesAxisProps {
  const run = useGameStore((s) => s.run);
  const range = useGameStore((s) => s.timeRange);
  const [hoveredX, setHoveredX] = useState<number | null>(null);
  const cur = run?.history[run.history.length - 1];
  const lookback = TIME_RANGE_WEEKS[range];
  const rawMin = cur
    ? Number.isFinite(lookback)
      ? Math.max(0, cur.week - lookback)
      : (run?.history[0]?.week ?? 0)
    : 0;
  const rawMax = cur?.week ?? 0;
  // The chart fills exactly the visible lookback. Ticks are placed at fixed
  // intervals starting from xMin — for a 1y window that's a quarterly tick,
  // for a 5y window a yearly tick — so the labels stay readable even though
  // the leftmost tick isn't necessarily Q1.
  const xMin = rawMin;
  const xMax = rawMax;
  const xInterval = pickInterval(xMax - xMin);
  return {
    syncedX: hoveredX,
    onHoverX: setHoveredX,
    xMin,
    xMax,
    xInterval,
    xFormatter: weekFormatter,
    xTooltipFormatter: monthTooltipFormatter,
  };
}
