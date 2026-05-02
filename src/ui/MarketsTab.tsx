import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useGameStore } from "../state/store";
import { DEFAULT_TIER_PARAMS, paramsForTier } from "../sim/households";
import { WEEKS_PER_QUARTER } from "../sim/time";
import type { MacroState } from "../sim/types";
import { TimeRangeSelector } from "./TimeRangeSelector";

const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

const TIER_COLORS = ["#ff7eb6", "#ffb84d", "#7ee787", "#4ea1ff", "#bc8cff"];

function visibleHistory(
  history: readonly MacroState[],
  axis: TimeSeriesAxisProps,
): readonly MacroState[] {
  return history.filter((s) => s.week >= axis.xMin && s.week <= axis.xMax);
}

/** Income-share-weighted YoY growth of a tier-level index, sampled at every
 * point in `visible`. Uses trailing 1y if available at that point, else
 * annualises from run start. Returns [week, percent] pairs. */
function computeAggregateYoY(
  fullHistory: readonly MacroState[],
  visible: readonly MacroState[],
  pick: (t: MacroState["tiers"][number]) => number,
): ReadonlyArray<readonly [number, number]> {
  if (fullHistory.length < 2) return [];
  return visible
    .map((s) => {
      const idxInFull = fullHistory.indexOf(s);
      if (idxInFull <= 0) return null;
      const lookback = Math.min(WEEKS_PER_YEAR, idxInFull);
      const past = fullHistory[idxInFull - lookback]!;
      let weighted = 0;
      for (let i = 0; i < s.tiers.length; i++) {
        const params = DEFAULT_TIER_PARAMS[i]!;
        const cur = pick(s.tiers[i]!);
        const prev = pick(past.tiers[i]!);
        if (prev <= 0) continue;
        const annualized = Math.pow(cur / prev, WEEKS_PER_YEAR / lookback) - 1;
        weighted += params.incomeShare * annualized;
      }
      return [s.week, weighted * 100] as const;
    })
    .filter((p): p is readonly [number, number] => p !== null);
}

export function MarketsTab() {
  const run = useGameStore((s) => s.run);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;
  const visible = visibleHistory(run.history, axis);

  // 1. Yield curve snapshot (X = tenor years; not a time series)
  const curve = cur.markets.yieldCurve.map(
    (p) => [p.months / 12, p.rate * 100] as const,
  );

  // 2. 10y term premium time series
  const tp = visible.map((s) => [s.week, s.markets.termPremium * 100] as const);

  // 3. CB balance sheet time series
  const balanceSheet = visible.map((s) => [s.week, s.cbBalanceSheet] as const);

  // 4. Financial stress over time
  const finStress = visible.map(
    (s) => [s.week, s.financialStress] as const,
  );

  // 5. Default rates per tier
  const defaultRateSeries = run.history[0]!.tiers.map((tier, i) => {
    const params = paramsForTier(tier.id);
    const data = visible.map(
      (s) => [s.week, (s.tiers[i]?.defaultRate ?? 0) * 100] as const,
    );
    return {
      name: params.shortName,
      longName: params.name,
      data,
      color: TIER_COLORS[i],
    };
  });

  // 6. Yield curve slope (10y − 3m) over time. Negative ⇒ inversion ⇒ classic
  //    recession signal.
  const slopeSeries = visible.map((s) => {
    const long = s.markets.yieldCurve.find((p) => p.months === 120)?.rate;
    const short = s.markets.yieldCurve.find((p) => p.months === 3)?.rate;
    return [s.week, ((long ?? s.policyRate) - (short ?? s.policyRate)) * 100] as const;
  });

  // 7. Aggregate real income vs consumption YoY (income-share weighted).
  //    Trailing 1y if we have ≥ 1 year of history, else annualise from start.
  const aggIncomeYoY = computeAggregateYoY(
    run.history,
    visible,
    (t) => t.incomeIndex,
  );
  const aggConsumptionYoY = computeAggregateYoY(
    run.history,
    visible,
    (t) => t.consumptionIndex,
  );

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
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 12,
        }}
      >
        <div style={PANEL}>
          <LineChart
            title="Yield curve (current)"
            xName="Tenor (years)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "yield", data: curve, color: "#4ea1ff" }]}
            refLines={[{ value: cur.policyRate * 100, label: "policy rate" }]}
            height={220}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Yield curve slope (10y − 3m)"
            yName="pp"
            yFormatter={(v) => `${v.toFixed(2)} pp`}
            series={[{ name: "slope", data: slopeSeries, color: "#4ea1ff" }]}
            refLines={[{ value: 0, label: "inversion" }]}
            height={220}
            yScale
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="10y term premium"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "tp", data: tp, color: "#ffb84d" }]}
            refLines={[{ value: 0 }]}
            height={220}
            yScale
            {...axis}
          />
        </div>

        <div style={PANEL}>
          <LineChart
            title="Financial stress"
            yName="index"
            yFormatter={(v) => v.toFixed(2)}
            series={[{ name: "stress", data: finStress, color: "#ff7b72" }]}
            refLines={[
              { value: 0.3, label: "elevated" },
              { value: 0.7, label: "severe" },
            ]}
            height={220}
            yScale
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <FxVsHomeChart axis={axis} />
        </div>
        <div style={PANEL}>
          <FxIndexChart axis={axis} />
        </div>

        <div style={PANEL}>
          <LineChart
            title="Default rates by tier"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={defaultRateSeries}
            height={220}
            yScale
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Real income vs consumption (YoY)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              {
                name: "income",
                data: aggIncomeYoY,
                color: "#7ee787",
              },
              {
                name: "consumption",
                data: aggConsumptionYoY,
                color: "#ffb84d",
              },
            ]}
            refLines={[{ value: 0 }]}
            height={220}
            yScale
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="CB balance sheet"
            yName="units"
            yFormatter={(v) => v.toFixed(0)}
            series={[
              {
                name: "balance sheet",
                data: balanceSheet,
                color: "#bc8cff",
              },
            ]}
            refLines={[{ value: 100, label: "neutral" }]}
            height={220}
            yScale
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}

function FxVsHomeChart({ axis }: { axis: TimeSeriesAxisProps }) {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const visible = visibleHistory(run.history, axis);
  const peerNames = run.history[0]?.peers.map((p) => p.name) ?? [];
  const series = peerNames.map((name, i) => {
    const data = visible.map(
      (s) => [s.week, s.peers[i]?.fxVsHome ?? 1] as const,
    );
    return { name, data };
  });
  return (
    <LineChart
      title="FX vs home (per peer)"
      yName="fx"
      yFormatter={(v) => v.toFixed(3)}
      series={series}
      refLines={[{ value: 1, label: "parity" }]}
      height={220}
      yScale
      {...axis}
    />
  );
}

function FxIndexChart({ axis }: { axis: TimeSeriesAxisProps }) {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const visible = visibleHistory(run.history, axis);
  const fxIndex = visible.map((s) => [s.week, s.fxIndex] as const);
  return (
    <LineChart
      title="Home FX index (trade-weighted)"
      yName="index"
      yFormatter={(v) => v.toFixed(3)}
      series={[{ name: "fx index", data: fxIndex, color: "#7ee787" }]}
      refLines={[{ value: 1, label: "baseline" }]}
      height={220}
      yScale
      {...axis}
    />
  );
}
