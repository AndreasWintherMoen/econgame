import { LineChart } from "../charts/LineChart";
import { useTimeSeriesAxis } from "../charts/useTimeSeriesAxis";
import {
  TIME_RANGE_QUARTERS,
  type TimeRange,
  useGameStore,
} from "../state/store";
import type { MacroState, PublishedStats } from "../sim/types";
import { TimeRangeSelector } from "./TimeRangeSelector";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

function pct(v: number): string {
  return `${(v * 100).toFixed(2)}%`;
}

function sliceHistory<T extends { quarter: number }>(
  series: readonly T[],
  curQuarter: number,
  range: TimeRange,
): readonly T[] {
  const lookback = TIME_RANGE_QUARTERS[range];
  if (!Number.isFinite(lookback)) return series;
  const minQuarter = curQuarter - lookback;
  return series.filter((s) => s.quarter >= minQuarter);
}

export function Dashboard() {
  const run = useGameStore((s) => s.run);
  const range = useGameStore((s) => s.timeRange);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;
  const history: readonly MacroState[] = sliceHistory(
    run.history,
    cur.quarter,
    range,
  );
  const releases: readonly PublishedStats[] = sliceHistory(
    run.releases,
    cur.quarter,
    range,
  );

  const rateSeries = history.map((s) => [s.quarter, s.policyRate * 100] as const);
  const realRate = history.map(
    (s) => [s.quarter, (s.policyRate - s.inflationExpected) * 100] as const,
  );
  const inflationTruth = history.map(
    (s) => [s.quarter, s.inflation * 100] as const,
  );
  const inflationReleased = releases.map(
    (r) => [r.quarter, r.cpi * 100] as const,
  );
  const unemploymentTruth = history.map(
    (s) => [s.quarter, s.unemployment * 100] as const,
  );
  const unemploymentReleased = releases.map(
    (r) => [r.quarter, r.unemployment * 100] as const,
  );
  const outputGap = history.map(
    (s) => [s.quarter, s.outputGap * 100] as const,
  );
  const credibility = history.map(
    (s) => [s.quarter, s.credibility * 100] as const,
  );

  // Short (3m) vs long (10y) nominal yield from yield curve
  const shortYield = history.map((s) => {
    const p = s.markets.yieldCurve.find((q) => q.months === 3);
    return [s.quarter, (p?.rate ?? s.policyRate) * 100] as const;
  });
  const longYield = history.map((s) => {
    const p = s.markets.yieldCurve.find((q) => q.months === 120);
    return [s.quarter, (p?.rate ?? s.policyRate) * 100] as const;
  });

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          marginBottom: 8,
        }}
      >
        <TimeRangeSelector />
      </div>
      <div
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}
      >
        <div style={PANEL}>
          <LineChart
            title="Policy Rate"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "FFR (nominal)", data: rateSeries, color: "#4ea1ff" },
              { name: "real (ex ante)", data: realRate, color: "#ffb84d", dashed: true },
            ]}
            refLines={[{ value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Inflation"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "true", data: inflationTruth, color: "#4ea1ff" },
              { name: "released", data: inflationReleased, color: "#ffb84d", dashed: true },
            ]}
            refLines={[
              { value: cur.inflationTarget * 100, label: `target ${pct(cur.inflationTarget)}` },
            ]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Unemployment"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "true", data: unemploymentTruth, color: "#7ee787" },
              { name: "released", data: unemploymentReleased, color: "#ffb84d", dashed: true },
            ]}
            refLines={[
              { value: cur.naturalUnemployment * 100, label: `natural ${pct(cur.naturalUnemployment)}` },
            ]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Output gap"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "gap", data: outputGap, color: "#bc8cff" }]}
            refLines={[{ value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Credibility"
            yName="%"
            yFormatter={(v) => `${v.toFixed(0)}%`}
            series={[{ name: "credibility", data: credibility, color: "#7ee787" }]}
            refLines={[{ value: 100 }, { value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Yields (3m vs 10y)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "3m", data: shortYield, color: "#4ea1ff" },
              { name: "10y", data: longYield, color: "#ffb84d" },
            ]}
            refLines={[{ value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}
