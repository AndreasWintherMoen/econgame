import { useState } from "react";
import { LineChart } from "../charts/LineChart";
import { useTimeSeriesAxis } from "../charts/useTimeSeriesAxis";
import {
  TIME_RANGE_WEEKS,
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

const PANEL_HEADER: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  marginBottom: 4,
};

const PANEL_TITLE: React.CSSProperties = {
  color: "var(--text)",
  fontSize: 14,
  fontWeight: 600,
};

const TOGGLE_BTN: React.CSSProperties = {
  background: "transparent",
  color: "var(--text-dim)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "2px 8px",
  cursor: "pointer",
  fontSize: 11,
  fontVariantNumeric: "tabular-nums",
};

const TOGGLE_BTN_ACTIVE: React.CSSProperties = {
  ...TOGGLE_BTN,
  background: "#1d3a5f",
  color: "#cde0ff",
  border: "1px solid #2d5a8f",
  fontWeight: 600,
};

type SeriesMode = "true" | "released";

function SeriesToggle({
  value,
  onChange,
}: {
  value: SeriesMode;
  onChange: (v: SeriesMode) => void;
}) {
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {(["true", "released"] as const).map((m) => (
        <button
          type="button"
          key={m}
          style={m === value ? TOGGLE_BTN_ACTIVE : TOGGLE_BTN}
          onClick={() => onChange(m)}
        >
          {m}
        </button>
      ))}
    </div>
  );
}

function pct(v: number): string {
  return `${(v * 100).toFixed(2)}%`;
}

function sliceByWeek<T>(
  series: readonly T[],
  weekOf: (s: T) => number,
  curWeek: number,
  range: TimeRange,
): readonly T[] {
  const lookback = TIME_RANGE_WEEKS[range];
  if (!Number.isFinite(lookback)) return series;
  const minWeek = curWeek - lookback;
  return series.filter((s) => weekOf(s) >= minWeek);
}

export function Dashboard() {
  const run = useGameStore((s) => s.run);
  const range = useGameStore((s) => s.timeRange);
  const axis = useTimeSeriesAxis();
  const [inflationMode, setInflationMode] = useState<SeriesMode>("true");
  const [unemploymentMode, setUnemploymentMode] = useState<SeriesMode>("true");
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;
  const history: readonly MacroState[] = sliceByWeek(
    run.history,
    (s) => s.week,
    cur.week,
    range,
  );
  const releases: readonly PublishedStats[] = sliceByWeek(
    run.releases,
    (r) => r.releasedAtWeek,
    cur.week,
    range,
  );

  const rateSeries = history.map((s) => [s.week, s.policyRate * 100] as const);
  const realRate = history.map(
    (s) => [s.week, (s.policyRate - s.inflationExpected) * 100] as const,
  );
  const inflationTruth = history.map(
    (s) => [s.week, s.inflation * 100] as const,
  );
  const inflationReleased = releases.map(
    (r) => [r.releasedAtWeek, r.cpi * 100] as const,
  );
  const unemploymentTruth = history.map(
    (s) => [s.week, s.unemployment * 100] as const,
  );
  const unemploymentReleased = releases.map(
    (r) => [r.releasedAtWeek, r.unemployment * 100] as const,
  );
  const outputGap = history.map(
    (s) => [s.week, s.outputGap * 100] as const,
  );
  // Filter to the visible time window so the auto-scaled y-axis fits the
  // selected range rather than the full history.
  const equityIndex = history
    .filter((s) => s.week >= axis.xMin && s.week <= axis.xMax)
    .map((s) => [s.week, s.markets.equityIndex] as const);

  // Short (3m) vs long (10y) nominal yield from yield curve
  const shortYield = history.map((s) => {
    const p = s.markets.yieldCurve.find((q) => q.months === 3);
    return [s.week, (p?.rate ?? s.policyRate) * 100] as const;
  });
  const longYield = history.map((s) => {
    const p = s.markets.yieldCurve.find((q) => q.months === 120);
    return [s.week, (p?.rate ?? s.policyRate) * 100] as const;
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
          <div style={PANEL_HEADER}>
            <span style={PANEL_TITLE}>Inflation</span>
            <SeriesToggle value={inflationMode} onChange={setInflationMode} />
          </div>
          <LineChart
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={
              inflationMode === "true"
                ? [{ name: "true", data: inflationTruth, color: "#4ea1ff" }]
                : [{ name: "released", data: inflationReleased, color: "#ffb84d", dashed: true }]
            }
            refLines={[
              { value: cur.inflationTarget * 100, label: `target ${pct(cur.inflationTarget)}` },
            ]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <div style={PANEL_HEADER}>
            <span style={PANEL_TITLE}>Unemployment</span>
            <SeriesToggle
              value={unemploymentMode}
              onChange={setUnemploymentMode}
            />
          </div>
          <LineChart
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={
              unemploymentMode === "true"
                ? [{ name: "true", data: unemploymentTruth, color: "#7ee787" }]
                : [{ name: "released", data: unemploymentReleased, color: "#ffb84d", dashed: true }]
            }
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
            title="Stock market index"
            yName=""
            yFormatter={(v) => v.toFixed(1)}
            series={[{ name: "index", data: equityIndex, color: "#7ee787" }]}
            yScale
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
