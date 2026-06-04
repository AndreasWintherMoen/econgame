import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { quarterLabel, useGameStore } from "../state/store";
import { useViewedRun } from "./useViewed";
import { DEFAULT_TIER_PARAMS } from "../sim/households";
import { WEEKS_PER_YEAR } from "../sim/time";
import { latestRelease, type PublishedStats } from "../sim/types";
import { pct, signedPct, stressBucket, stressColor } from "./format";
import { TimeRangeSelector } from "./TimeRangeSelector";

// Per-tier line colors, ordered t1..t5 (bottom→top), matching the Markets tab so
// a tier reads the same color wherever it appears.
const TIER_COLORS = ["#ff7eb6", "#ffb84d", "#7ee787", "#4ea1ff", "#bc8cff"];

// Near-white dashed overlay marking the income/debt-weighted aggregate (the same
// headline the KPI strip shows) on each per-tier chart, so the average reads
// distinctly against the five tier colors.
const AVG_COLOR = "#e6edf3";

// The household composite-stress index runs on a larger scale than the sector
// stress index (its debt-service / default terms carry weights of 80 / 40), so a
// "typical" household stress sits well above 1. Normalize by this full-scale
// before applying the shared 0..1 calm/elevated/hot buckets and color ramp, so a
// calm economy reads calm and only genuine spikes read hot. Display-only — it
// does not touch the stress index the simulation actually uses. */
const HOUSEHOLD_STRESS_FULL_SCALE = 2.5;
const stressDisplay = (s: number) => s / HOUSEHOLD_STRESS_FULL_SCALE;

// One master legend (and the interactive stress heatmap) drives every per-tier
// chart at once: they all share this persist key, so writing it toggles tier
// visibility across the whole tab. Tier series are keyed by shortName, so the
// selection map's keys are tier short names.
const TIER_LEGEND_KEY = "households-tiers";
const TIER_NAMES = DEFAULT_TIER_PARAMS.map((p) => p.shortName);

/** A tier is visible unless explicitly set false (matching how LineChart reads
 * the selection map). */
const tierVisible = (sel: Record<string, boolean>, name: string) =>
  sel[name] !== false;

/** Plain toggle of one tier's visibility, keeping the rest. */
function toggleTier(
  sel: Record<string, boolean>,
  clicked: string,
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const n of TIER_NAMES) next[n] = tierVisible(sel, n);
  next[clicked] = !tierVisible(sel, clicked);
  return next;
}

/** Isolate one tier (hide the rest) — or, if it is already the only visible one,
 * restore all. Shared by the master legend's shift-click and the heatmap's row
 * click. */
function isolateTier(
  sel: Record<string, boolean>,
  clicked: string,
): Record<string, boolean> {
  const alreadyIsolated = TIER_NAMES.every(
    (n) => tierVisible(sel, n) === (n === clicked),
  );
  const next: Record<string, boolean> = {};
  for (const n of TIER_NAMES) next[n] = alreadyIsolated ? true : n === clicked;
  return next;
}

/** Income-share-weighted aggregate of a per-tier released array, weighting by the
 * released live income shares (so the headline tracks the observed distribution).
 * Returns null if the array is absent (e.g. YoY growth in the first warmup year). */
function weightedAgg(
  values: number[] | undefined,
  weights: number[] | undefined,
): number | null {
  if (!values) return null;
  let acc = 0;
  let wsum = 0;
  for (let i = 0; i < values.length; i++) {
    const w = weights?.[i] ?? 0;
    acc += w * (values[i] ?? 0);
    wsum += w;
  }
  return wsum > 0 ? acc / wsum : null;
}

/** The most recent release at least a year before `latestWeek`, for a trailing-1y
 * delta on a level series (releases are chronological). */
function releaseYearAgo(
  releases: readonly PublishedStats[],
  latestWeek: number,
): PublishedStats | undefined {
  let best: PublishedStats | undefined;
  for (const r of releases) {
    if (r.releasedAtWeek <= latestWeek - WEEKS_PER_YEAR) best = r;
    else break;
  }
  return best;
}

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

const TABLE: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
};

const TH: React.CSSProperties = {
  textAlign: "right",
  padding: "8px 10px",
  background: "#0e1217",
  color: "var(--text-dim)",
  fontWeight: 500,
  borderBottom: "1px solid var(--border)",
};

const TD: React.CSSProperties = {
  textAlign: "right",
  padding: "6px 10px",
  borderBottom: "1px solid #1a2026",
};

const TD_LEFT: React.CSSProperties = { ...TD, textAlign: "left" };

// One KPI cell in the aggregate summary strip.
const KPI: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "8px 14px",
  borderRight: "1px solid var(--border)",
  minWidth: 120,
};
const KPI_LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.3,
};
const KPI_VALUE: React.CSSProperties = { fontSize: 18, fontVariantNumeric: "tabular-nums" };
const KPI_SUB: React.CSSProperties = { fontSize: 11, color: "var(--text-dim)" };

/** One legend for the whole Households tab. Click a tier to toggle it across
 * every per-tier chart; shift-click to isolate it (and shift-click the isolated
 * one again to restore all) — applied to all charts at once via the shared
 * TIER_LEGEND_KEY selection. The trailing key documents the dashed weighted-
 * average overlay the charts carry. */
function TierLegend() {
  const stored = useGameStore((s) => s.chartLegends[TIER_LEGEND_KEY]);
  const setChartLegend = useGameStore((s) => s.setChartLegend);
  const sel = stored ?? {};
  const onChip = (e: React.MouseEvent, name: string) => {
    setChartLegend(
      TIER_LEGEND_KEY,
      e.shiftKey ? isolateTier(sel, name) : toggleTier(sel, name),
    );
  };
  return (
    <div
      title="Click a tier to toggle it on every chart · shift-click to isolate it"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "4px 12px",
        userSelect: "none",
      }}
    >
      {DEFAULT_TIER_PARAMS.map((p, i) => {
        const vis = tierVisible(sel, p.shortName);
        return (
          <span
            key={p.id}
            title={p.name}
            onClick={(e) => onChip(e, p.shortName)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: vis ? TIER_COLORS[i] : "#3a414a",
              }}
            />
            <span style={{ color: vis ? "var(--text)" : "var(--text-dim)" }}>
              {p.shortName}
            </span>
          </span>
        );
      })}
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          fontSize: 12,
          color: "var(--text-dim)",
        }}
      >
        <span
          style={{
            width: 14,
            borderTop: `2px dashed ${AVG_COLOR}`,
            display: "inline-block",
          }}
        />
        weighted avg
      </span>
    </div>
  );
}

export function HouseholdsTab() {
  const run = useViewedRun();
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  // Everything on this tab is a PUBLISHED statistic: household credit and income
  // data isn't continuously observable, so — like CPI — the player reads periodic,
  // slightly-noisy releases, never the live true state.
  const release = latestRelease(run);
  const shares = release?.tierIncomeShares;

  // Aggregate (income-share-weighted) summary figures from the latest release.
  const aggIncomeYoY = weightedAgg(release?.tierIncomeYoY, shares);
  const aggConsumptionYoY = weightedAgg(release?.tierConsumptionYoY, shares);
  // A default rate is conceptually DEBT-weighted ("% of debt going bad"), not
  // income-weighted. Debt per tier ≈ DTI × income, and income ≈ income share, so
  // the debt weight is DTI × income share. (Income/consumption/DSR/saving KPIs are
  // correctly income-weighted above/below.) Falls back to income shares if DTI is
  // somehow absent.
  const debtWeights =
    release?.tierDebtToIncome && shares
      ? release.tierDebtToIncome.map((dti, i) => dti * (shares[i] ?? 0))
      : shares;
  const aggDefault = weightedAgg(release?.tierDefaultRates, debtWeights);
  const aggDsr = weightedAgg(release?.tierDebtServiceRatio, shares);
  const aggSaving = weightedAgg(release?.tierSavingsRate, shares);
  const gini = release?.householdGini ?? null;
  const giniYearAgo = release
    ? releaseYearAgo(run.releases, release.releasedAtWeek)?.householdGini
    : undefined;
  const giniDelta =
    gini !== null && giniYearAgo !== undefined ? gini - giniYearAgo : null;

  // Time-series read from the release stream (within the visible window).
  const relVisible = run.releases.filter(
    (r) => r.releasedAtWeek >= axis.xMin && r.releasedAtWeek <= axis.xMax,
  );
  const giniSeries = [
    {
      name: "Gini",
      color: "#4ea1ff",
      data: relVisible.map(
        (r) => [r.releasedAtWeek, r.householdGini] as const,
      ),
    },
  ];
  const perTier = (pick: (r: PublishedStats) => number[] | undefined, scale = 1) =>
    DEFAULT_TIER_PARAMS.map((p, i) => ({
      name: p.shortName,
      longName: p.name,
      color: TIER_COLORS[i],
      data: relVisible
        .map((r) => {
          const arr = pick(r);
          if (!arr) return null;
          return [r.releasedAtWeek, (arr[i] ?? 0) * scale] as const;
        })
        .filter((d): d is readonly [number, number] => d !== null),
    }));
  // Weights for the aggregate overlay: income shares for flow/level figures,
  // debt weights (DTI × income share) for the default rate — the same weighting
  // the KPI strip uses, so the dashed line equals the headline number.
  const incomeWeightsOf = (r: PublishedStats) => r.tierIncomeShares;
  const debtWeightsOf = (r: PublishedStats): number[] | undefined => {
    const shares = r.tierIncomeShares;
    const dti = r.tierDebtToIncome;
    if (!shares) return undefined;
    if (!dti) return shares;
    return dti.map((d, i) => d * (shares[i] ?? 0));
  };
  // The weighted-average aggregate as a dashed near-white line over the release
  // window — the cross-tier headline alongside the per-tier dispersion.
  const avgSeries = (
    valuePick: (r: PublishedStats) => number[] | undefined,
    weightPick: (r: PublishedStats) => number[] | undefined,
    scale: number,
  ) => ({
    name: "Avg",
    longName: "Weighted average (KPI headline)",
    color: AVG_COLOR,
    dashed: true,
    data: relVisible
      .map((r) => {
        const agg = weightedAgg(valuePick(r), weightPick(r));
        return agg === null ? null : ([r.releasedAtWeek, agg * scale] as const);
      })
      .filter((d): d is readonly [number, number] => d !== null),
  });
  // A per-tier chart's full series: the five tier lines plus the aggregate.
  const tierChart = (
    pick: (r: PublishedStats) => number[] | undefined,
    weightPick: (r: PublishedStats) => number[] | undefined,
    scale: number,
  ) => [...perTier(pick, scale), avgSeries(pick, weightPick, scale)];

  // Income share has no meaningful "average" (the five shares sum to 100%), so it
  // is the one per-tier chart without an aggregate overlay.
  const shareSeries = perTier((r) => r.tierIncomeShares, 100);
  const defaultSeries = tierChart((r) => r.tierDefaultRates, debtWeightsOf, 100);
  const dtiSeries = tierChart((r) => r.tierDebtToIncome, incomeWeightsOf, 1);
  const dsrSeries = tierChart((r) => r.tierDebtServiceRatio, incomeWeightsOf, 100);
  const incomeSeries = tierChart((r) => r.tierIncomeYoY, incomeWeightsOf, 100);
  const consumptionSeries = tierChart(
    (r) => r.tierConsumptionYoY,
    incomeWeightsOf,
    100,
  );
  const savingSeries = tierChart((r) => r.tierSavingsRate, incomeWeightsOf, 100);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
      {/* Aggregate summary strip */}
      <div style={{ ...PANEL, padding: 0, overflowX: "auto" }}>
        <div style={{ display: "flex", flexWrap: "wrap" }}>
          <div style={KPI}>
            <span style={KPI_LABEL}>Income Gini</span>
            <span style={KPI_VALUE}>{gini === null ? "—" : gini.toFixed(3)}</span>
            <span style={KPI_SUB}>
              {giniDelta === null
                ? "inequality (0=equal)"
                : `${giniDelta >= 0 ? "+" : "−"}${Math.abs(giniDelta).toFixed(3)} vs 1y ago`}
            </span>
          </div>
          <div style={KPI}>
            <span style={KPI_LABEL}>Real income</span>
            <span style={KPI_VALUE}>
              {aggIncomeYoY === null ? "—" : signedPct(aggIncomeYoY)}
            </span>
            <span style={KPI_SUB}>weighted, trailing 1y</span>
          </div>
          <div style={KPI}>
            <span style={KPI_LABEL}>Real consumption</span>
            <span style={KPI_VALUE}>
              {aggConsumptionYoY === null ? "—" : signedPct(aggConsumptionYoY)}
            </span>
            <span style={KPI_SUB}>weighted, trailing 1y</span>
          </div>
          <div style={KPI}>
            <span style={KPI_LABEL}>Default rate</span>
            <span style={KPI_VALUE}>
              {aggDefault === null ? "—" : pct(aggDefault)}
            </span>
            <span style={KPI_SUB}>debt-weighted avg</span>
          </div>
          <div style={KPI}>
            <span style={KPI_LABEL}>Debt service</span>
            <span style={KPI_VALUE}>{aggDsr === null ? "—" : pct(aggDsr, 1)}</span>
            <span style={KPI_SUB}>of income, weighted</span>
          </div>
          <div style={{ ...KPI, borderRight: "none" }}>
            <span style={KPI_LABEL}>Saving rate</span>
            <span style={KPI_VALUE}>{aggSaving === null ? "—" : pct(aggSaving, 1)}</span>
            <span style={KPI_SUB}>of income, weighted</span>
          </div>
        </div>
      </div>

      {/* Per-tier snapshot (latest release) */}
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Household income tiers</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            5 quintiles · latest release · weighted by income share
          </span>
        </div>
        <table style={TABLE}>
          <thead>
            <tr>
              <th style={{ ...TH, textAlign: "left" }}>Tier</th>
              <th style={TH}>Income share</th>
              <th style={TH}>Variable-rate exposure</th>
              <th style={TH}>Debt / income</th>
              <th style={TH}>Debt service / income</th>
              <th style={TH}>Default rate</th>
              <th style={TH}>Real income</th>
              <th style={TH}>Real consumption</th>
              <th style={TH}>Stress</th>
            </tr>
          </thead>
          <tbody>
            {DEFAULT_TIER_PARAMS.map((params, i) => {
              // Release arrays are in tier order, so index i aligns with this tier.
              const share = release?.tierIncomeShares?.[i];
              const dti = release?.tierDebtToIncome?.[i];
              const dsr = release?.tierDebtServiceRatio?.[i];
              const releasedDefault = release?.tierDefaultRates?.[i];
              const realIncomeChange = release?.tierIncomeYoY?.[i] ?? null;
              const realConsumptionChange = release?.tierConsumptionYoY?.[i] ?? null;
              const stress = release?.tierStress?.[i] ?? 0;
              return (
                <tr key={params.id} style={{ background: stressColor(stressDisplay(stress)) }}>
                  <td style={TD_LEFT}>{params.name}</td>
                  <td style={TD}>
                    {share === undefined ? "—" : `${(share * 100).toFixed(0)}%`}
                  </td>
                  <td style={TD}>{(params.variableRateExposure * 100).toFixed(0)}%</td>
                  <td style={TD}>{dti === undefined ? "—" : `${dti.toFixed(2)}×`}</td>
                  <td style={TD}>{dsr === undefined ? "—" : pct(dsr, 1)}</td>
                  <td style={TD}>
                    {releasedDefault === undefined ? "—" : pct(releasedDefault, 2)}
                  </td>
                  <td style={TD}>
                    {realIncomeChange === null ? "—" : signedPct(realIncomeChange)}
                  </td>
                  <td style={TD}>
                    {realConsumptionChange === null
                      ? "—"
                      : signedPct(realConsumptionChange)}
                  </td>
                  <td style={TD}>{stressBucket(stressDisplay(stress))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <TierLegend />
        <TimeRangeSelector />
      </div>

      {/* Time-series charts (published) — a 3×3 grid with the stress heatmap as
          the second tile, beside Gini. Every per-tier chart shares TIER_LEGEND_KEY
          + hideLegend so the master legend above (and the heatmap) drive them
          together; Gini is single-series and stands apart. */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
        <div style={PANEL}>
          <LineChart
            title="Income inequality (Gini)"
            yName="Gini"
            yFormatter={(v) => v.toFixed(3)}
            series={giniSeries}
            height={240}
            yScale
            yMinSpan={0.05}
            {...axis}
          />
        </div>
        <div style={{ ...PANEL, display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginBottom: 8,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 14 }}>Household stress by tier</h3>
            <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
              calm→hot · click a tier to isolate
            </span>
          </div>
          {/* Center the (short) heatmap in the tile so it sits level with the
              taller line charts in its row rather than leaving a gap below. */}
          <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
            <StressHeatmap releases={run.releases} axis={axis} />
          </div>
        </div>
        <div style={PANEL}>
          <LineChart
            title="Income share by tier"
            yName="%"
            yFormatter={(v) => `${v.toFixed(0)}%`}
            series={shareSeries}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Real income by tier (trailing 1y)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={incomeSeries}
            refLines={[{ value: 0 }]}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Real consumption by tier (trailing 1y)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={consumptionSeries}
            refLines={[{ value: 0 }]}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Saving rate by tier (rises in downturns)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={savingSeries}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Debt / income by tier"
            yName="×"
            yFormatter={(v) => `${v.toFixed(2)}×`}
            series={dtiSeries}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Debt service / income by tier"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={dsrSeries}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Default rate by tier"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={defaultSeries}
            height={240}
            yScale
            persistKey={TIER_LEGEND_KEY}
            hideLegend
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}

/** A compact tiers × quarters stress grid. Reads the released per-tier stress on
 * quarter-end releases within the visible window, capped to the most recent
 * columns so it stays readable over multi-decade ranges. */
function StressHeatmap({
  releases,
  axis,
}: {
  releases: readonly PublishedStats[];
  axis: TimeSeriesAxisProps;
}) {
  // Clicking a tier row isolates that tier across every chart (and restores all
  // on a second click) by writing the shared tier-legend selection — so the
  // heatmap doubles as a tier selector, kept in sync with the master legend
  // (a tier hidden there dims its row here).
  const stored = useGameStore((s) => s.chartLegends[TIER_LEGEND_KEY]);
  const setChartLegend = useGameStore((s) => s.setChartLegend);
  const sel = stored ?? {};
  // Fewer columns than the old full-width panel, so the grid tile reads without
  // much horizontal scroll; older quarters still scroll into view.
  const MAX_COLS = 32;
  // Quarter-end releases (those carrying a GDP figure) within the window — one
  // column per quarter rather than per monthly release.
  const cols = releases
    .filter(
      (r) =>
        r.gdpGrowth !== undefined &&
        r.releasedAtWeek >= axis.xMin &&
        r.releasedAtWeek <= axis.xMax,
    )
    .slice(-MAX_COLS);
  if (cols.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
        No releases in range yet.
      </div>
    );
  }
  const labelEvery = Math.ceil(cols.length / 8);
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ display: "inline-block" }}>
        {DEFAULT_TIER_PARAMS.map((p, i) => {
          const vis = tierVisible(sel, p.shortName);
          return (
            <div
              key={p.id}
              onClick={() =>
                setChartLegend(TIER_LEGEND_KEY, isolateTier(sel, p.shortName))
              }
              title={`Click to isolate ${p.name} across all charts (click again to restore)`}
              style={{
                display: "flex",
                alignItems: "center",
                cursor: "pointer",
                opacity: vis ? 1 : 0.35,
              }}
            >
              <span
                style={{
                  width: 70,
                  fontSize: 11,
                  color: "var(--text-dim)",
                  textAlign: "right",
                  paddingRight: 8,
                  flexShrink: 0,
                }}
              >
                {p.shortName}
              </span>
              {cols.map((r, c) => {
                const s = r.tierStress?.[i] ?? 0;
                return (
                  <div
                    key={c}
                    title={`${p.name} · ${quarterLabel(r.releasedAtWeek)} · stress ${s.toFixed(2)} (${stressBucket(stressDisplay(s))})`}
                    style={{
                      width: 13,
                      height: 24,
                      background: stressColor(stressDisplay(s)),
                      borderRight: "1px solid #0e1217",
                    }}
                  />
                );
              })}
            </div>
          );
        })}
        {/* Quarter labels under the grid (sparse) */}
        <div style={{ display: "flex", marginTop: 2 }}>
          <span style={{ width: 70, flexShrink: 0 }} />
          {cols.map((r, c) => (
            <span
              key={c}
              style={{
                width: 13,
                fontSize: 9,
                color: "var(--text-dim)",
                whiteSpace: "nowrap",
                overflow: "visible",
              }}
            >
              {c % labelEvery === 0 ? quarterLabel(r.releasedAtWeek) : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
