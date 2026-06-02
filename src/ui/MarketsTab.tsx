import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useViewedRun, useViewedNation } from "./useViewed";
import { useGameStore } from "../state/store";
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

  // 7b. Commodity price index. Global (one world price all nations face), so it's
  //     POV-independent. The price gap is stored as a deviation from baseline;
  //     show it as an index (100 = baseline) with the slow supercycle trend split
  //     out from the full price (which also carries fast swings + event spikes).
  const commodityPrice = visible.map(
    (s) => [s.week, (1 + s.commodityShock) * 100] as const,
  );
  const commodityTrend = visible.map(
    (s) => [s.week, (1 + s.commodityCycle) * 100] as const,
  );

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
            title="Commodity price index"
            yName="index"
            yFormatter={(v) => v.toFixed(1)}
            series={[
              { name: "price", data: commodityPrice, color: "#e3b341" },
              { name: "supercycle", data: commodityTrend, color: "#6e7681" },
            ]}
            refLines={[{ value: 100, label: "baseline" }]}
            height={220}
            yScale
            {...axis}
          />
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

/** All nations in a world snapshot as {id, name, fxVsHome, tradeWeight}. Home is
 * the snapshot's own top-level economy (fxVsHome = 1, the numeraire); peers carry
 * their own fxVsHome. Any cross-rate is a ratio of two fxVsHome values, so we can
 * re-base FX onto ANY nation's currency, not just home. */
function nationsOf(s: MacroState) {
  const w = (eco: { profile: { gdpShareVsHome: number; openness: number } }) =>
    eco.profile.gdpShareVsHome * eco.profile.openness;
  return [
    { id: s.id, name: s.name, fxVsHome: s.fxVsHome, weight: w(s) },
    ...s.peers.map((p) => ({ id: p.id, name: p.name, fxVsHome: p.fxVsHome, weight: w(p) })),
  ];
}

function FxVsHomeChart({ axis }: { axis: TimeSeriesAxisProps }) {
  // FX of every OTHER nation against the viewed nation's currency. Viewing home
  // this is the usual "peers vs home"; viewing a peer it re-bases — home and the
  // other peers, each as a cross-rate (their fxVsHome ÷ the viewed nation's). The
  // viewed nation sits at parity (the reference line). Reads the real run so home
  // is in the set.
  const run = useGameStore((s) => s.run);
  const { id: viewedId, name: viewedName } = useViewedNation();
  if (!run) return null;
  const visible = visibleHistory(run.history, axis);
  const last = run.history[run.history.length - 1];
  const others = last ? nationsOf(last).filter((n) => n.id !== viewedId) : [];
  const series = others.map((n) => ({ name: n.name, data: [] as Array<readonly [number, number]> }));
  for (const s of visible) {
    const all = nationsOf(s);
    const viewedFx = all.find((x) => x.id === viewedId)?.fxVsHome ?? 1;
    others.forEach((n, idx) => {
      const nFx = all.find((x) => x.id === n.id)?.fxVsHome ?? 1;
      series[idx]!.data.push([s.week, nFx / viewedFx]);
    });
  }
  return (
    <LineChart
      title={`FX vs ${viewedName}`}
      yName="fx"
      yFormatter={(v) => v.toFixed(3)}
      series={series}
      refLines={[{ value: 1, label: `${viewedName} (parity)` }]}
      height={220}
      yScale
      {...axis}
    />
  );
}

function FxIndexChart({ axis }: { axis: TimeSeriesAxisProps }) {
  // Trade-weighted FX index from the viewed nation's seat — the viewed nation's OWN
  // effective exchange rate, oriented so HIGHER = the viewed nation is STRONGER
  // (matching the stored home fxIndex). Home uses its stored index (which also folds
  // in intervention + event effects). A peer's index is the trade-weighted average
  // of the viewed nation's currency AGAINST each partner (viewedFx / partnerFx) —
  // weighted by partner trade size (a reasonable proxy; the nation's own bilateral
  // trade matrix is the Phase-6 multilateral work, but the shape is right).
  const run = useGameStore((s) => s.run);
  const { id: viewedId, name: viewedName, isHome } = useViewedNation();
  if (!run) return null;
  const visible = visibleHistory(run.history, axis);
  const data = isHome
    ? visible.map((s) => [s.week, s.fxIndex] as const)
    : visible.map((s) => {
        const all = nationsOf(s);
        const viewedFx = all.find((x) => x.id === viewedId)?.fxVsHome ?? 1;
        let wSum = 0;
        let weighted = 0;
        for (const n of all) {
          if (n.id === viewedId) continue;
          wSum += n.weight;
          weighted += n.weight * (viewedFx / n.fxVsHome);
        }
        return [s.week, wSum > 0 ? weighted / wSum : 1] as const;
      });
  return (
    <LineChart
      title={`${viewedName} FX index (trade-weighted)`}
      yName="index"
      yFormatter={(v) => v.toFixed(3)}
      series={[{ name: "fx index", data, color: "#7ee787" }]}
      refLines={[{ value: 1, label: "baseline" }]}
      height={220}
      yScale
      {...axis}
    />
  );
}
