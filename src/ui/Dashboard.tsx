import { LineChart } from "../charts/LineChart";
import { useTimeSeriesAxis } from "../charts/useTimeSeriesAxis";
import {
  TIME_RANGE_WEEKS,
  type TimeRange,
  monthLabel,
  useGameStore,
} from "../state/store";
import { useViewedRun } from "./useViewed";
import {
  STANDARD_TENORS_MONTHS,
  type MacroState,
  type PublishedStats,
  currentMacro,
  yieldAt,
} from "../sim/types";
import { pct } from "./format";
import { TimeRangeSelector } from "./TimeRangeSelector";

// All six priced tenors, ordered short→long with a cool→warm gradient so the
// curve's shape — and any inversion — reads at a glance. Colors come from the
// dashboard's existing palette; 3m and 10y keep their prior blue/orange so the
// chart stays recognizable. Typing `months` to the tenor grid makes dropping a
// tenor from STANDARD_TENORS_MONTHS a compile error here.
const YIELD_TENORS: readonly {
  months: (typeof STANDARD_TENORS_MONTHS)[number];
  name: string;
  color: string;
  /** Start hidden in the legend (still one click away). The 30y rarely adds
   * information beyond the 10y but stretches the y-axis, so it's off by default. */
  hiddenByDefault?: boolean;
}[] = [
  { months: 3, name: "3m", color: "#4ea1ff" },
  { months: 12, name: "1y", color: "#3bc9db" },
  { months: 24, name: "2y", color: "#7ee787" },
  { months: 60, name: "5y", color: "#fcc419" },
  { months: 120, name: "10y", color: "#ffb84d" },
  { months: 360, name: "30y", color: "#ff8787", hiddenByDefault: true },
];

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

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
  const run = useViewedRun();
  const range = useGameStore((s) => s.timeRange);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = currentMacro(run);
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
  // Near-term real policy rate: nominal minus the ~1y expectation, so the line
  // breathes during shocks (the long anchor barely moves at high credibility).
  const realRate = history.map(
    (s) => [s.week, (s.policyRate - s.inflationExpectedShort) * 100] as const,
  );
  // The player is the central banker: they only ever see the official
  // (released) figures — the true underlying series is deliberately not
  // surfaced, so reading inflation/unemployment means reading noisy published
  // data, just like a real policymaker. (The `true` series still lives in
  // `run.history` for tests and any hindsight tooling.)
  const inflationReleased = releases.map(
    (r) => [r.releasedAtWeek, r.cpi * 100] as const,
  );
  // Market-implied (breakeven) inflation — continuously-traded market data (like yields),
  // read live from history, NOT a lagged release. The market's own inflation forecast: it
  // hugs target while you're credible and peels away (carrying a risk premium) as faith
  // erodes — so credibility becomes legible right next to realized inflation.
  const breakevenSeries = history.map(
    (s) => [s.week, s.markets.breakeven * 100] as const,
  );
  const unemploymentReleased = releases.map(
    (r) => [r.releasedAtWeek, r.unemployment * 100] as const,
  );
  const outputGap = history.map(
    (s) => [s.week, s.outputGap * 100] as const,
  );
  // `history` is already sliced to the selected range (which matches the axis
  // window), so the auto-scaled y-axis already fits the visible data.
  const equityIndex = history.map(
    (s) => [s.week, s.markets.equityIndex] as const,
  );

  // Full nominal yield curve over time — one line per priced tenor. Falls back
  // to the policy rate only if a tenor is somehow absent (it never is in
  // practice; the curve always carries all of STANDARD_TENORS_MONTHS).
  const yieldSeries = YIELD_TENORS.map((t) => ({
    name: t.name,
    color: t.color,
    hiddenByDefault: t.hiddenByDefault,
    data: history.map((s) => {
      const rate = yieldAt(s.markets.yieldCurve, t.months);
      return [s.week, (rate ?? s.policyRate) * 100] as const;
    }),
  }));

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
              { name: "inflation", data: inflationReleased, color: "#4ea1ff" },
              { name: "market-implied", data: breakevenSeries, color: "#ffa657" },
            ]}
            refLines={[
              { value: cur.inflationTarget * 100, label: `target ${pct(cur.inflationTarget)}` },
            ]}
            height={220}
            {...axis}
            // Monthly release points: −1 keeps the quarter-end print on the
            // quarter's final month (matching the History tab) rather than the
            // next quarter's first month.
            xTooltipFormatter={(w) => monthLabel(Math.round(w) - 1)}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Unemployment"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "unemployment", data: unemploymentReleased, color: "#7ee787" }]}
            refLines={[
              { value: cur.naturalUnemployment * 100, label: `natural ${pct(cur.naturalUnemployment)}` },
            ]}
            height={220}
            {...axis}
            // See the inflation chart: −1 aligns the quarter-end month label.
            xTooltipFormatter={(w) => monthLabel(Math.round(w) - 1)}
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
            title="Yields (by tenor)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={yieldSeries}
            yScale
            persistKey="economy-yields"
            height={220}
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}
