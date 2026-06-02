import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useViewedRun, useViewedNation } from "./useViewed";
import { DEFAULT_TIER_PARAMS, paramsForTier } from "../sim/households";
import {
  LONG_TENOR_MONTHS,
  SHORT_TENOR_MONTHS,
  type MacroState,
  type PublishedStats,
  currentMacro,
  yieldAt,
} from "../sim/types";
import { TimeRangeSelector } from "./TimeRangeSelector";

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

function visibleReleases(
  releases: readonly PublishedStats[],
  axis: TimeSeriesAxisProps,
): readonly PublishedStats[] {
  return releases.filter(
    (r) => r.releasedAtWeek >= axis.xMin && r.releasedAtWeek <= axis.xMax,
  );
}

/** Income-share-weighted aggregate of a per-tier released YoY-growth array
 * (income or consumption), plotted at each release that carries it. The growth
 * figures are computed and noised at publish time, so this just weights and
 * scales them. Releases in the first warmup year omit the array (no year-ago to
 * compare) and are skipped. Returns [week, percent] pairs. */
function aggregateReleasedYoY(
  releases: readonly PublishedStats[],
  pick: (r: PublishedStats) => number[] | undefined,
): ReadonlyArray<readonly [number, number]> {
  return releases
    .map((r) => {
      const arr = pick(r);
      if (!arr) return null;
      let weighted = 0;
      for (let t = 0; t < arr.length; t++) {
        weighted += (DEFAULT_TIER_PARAMS[t]?.incomeShare ?? 0) * arr[t]!;
      }
      return [r.releasedAtWeek, weighted * 100] as const;
    })
    .filter((p): p is readonly [number, number] => p !== null);
}

export function MarketsTab() {
  const run = useViewedRun();
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = currentMacro(run);
  const visible = visibleHistory(run.history, axis);
  // Default rates and income/consumption are published monthly (noisy), so these
  // charts read the release stream rather than the weekly true history.
  const relVisible = visibleReleases(run.releases, axis);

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

  // 5. Default rates per tier (monthly released, noisy). Release arrays are in
  //    tier order, so index i aligns with run.history[0].tiers[i].
  const defaultRateSeries = run.history[0]!.tiers.map((tier, i) => {
    const params = paramsForTier(tier.id);
    const data = relVisible.map(
      (r) => [r.releasedAtWeek, (r.tierDefaultRates[i] ?? 0) * 100] as const,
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
    const long = yieldAt(s.markets.yieldCurve, LONG_TENOR_MONTHS);
    const short = yieldAt(s.markets.yieldCurve, SHORT_TENOR_MONTHS);
    return [s.week, ((long ?? s.policyRate) - (short ?? s.policyRate)) * 100] as const;
  });

  // 7. Aggregate real income vs consumption YoY (income-share weighted), from
  //    the monthly released growth figures.
  const aggIncomeYoY = aggregateReleasedYoY(relVisible, (r) => r.tierIncomeYoY);
  const aggConsumptionYoY = aggregateReleasedYoY(
    relVisible,
    (r) => r.tierConsumptionYoY,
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
            title="Real income vs consumption"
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
  // Home-relative FX. In a foreign-nation POV the meaningful series is that
  // nation's OWN rate vs home (a peer has just the one bilateral rate); from home
  // we show every peer's rate vs home. Reads the viewed run so the peer view picks
  // up that nation's fxVsHome history.
  const run = useViewedRun();
  const { isHome, name } = useViewedNation();
  if (!run) return null;
  const visible = visibleHistory(run.history, axis);
  if (!isHome) {
    const data = visible.map((s) => [s.week, s.fxVsHome] as const);
    return (
      <LineChart
        title={`${name} — exchange rate vs home`}
        yName="fx"
        yFormatter={(v) => v.toFixed(3)}
        series={[{ name: "vs home", data, color: "#7ee787" }]}
        refLines={[{ value: 1, label: "parity" }]}
        height={220}
        yScale
        {...axis}
      />
    );
  }
  const peerNames = run.history[0]?.peers.map((p) => p.name) ?? [];
  const series = peerNames.map((nm, i) => {
    const data = visible.map(
      (s) => [s.week, s.peers[i]?.fxVsHome ?? 1] as const,
    );
    return { name: nm, data };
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
  // The trade-weighted FX index is a home-numeraire construct. A foreign nation's
  // own multilateral index (vs all its trade partners, incl. peer-to-peer cross-
  // rates) isn't modeled yet — that's the Phase-6 multilateral FX work — so in a
  // foreign POV we explain that rather than show home's index mislabeled.
  const run = useViewedRun();
  const { isHome } = useViewedNation();
  if (!run) return null;
  if (!isHome) {
    return (
      <div
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border)",
          borderRadius: 6,
          padding: 12,
          fontSize: 12,
          color: "var(--text-dim)",
          lineHeight: 1.6,
          display: "flex",
          alignItems: "center",
          minHeight: 220,
        }}
      >
        A trade-weighted FX index is computed only from your home nation’s seat.
        This nation’s own multilateral index — its currency against all of its
        trade partners, with peer-to-peer cross-rates — is a planned feature
        (multilateral trade/FX). For now its currency is tracked by its rate vs
        home, shown at left.
      </div>
    );
  }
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
