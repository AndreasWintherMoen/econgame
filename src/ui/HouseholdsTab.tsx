import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { quarterLabel, useGameStore } from "../state/store";
import { DEFAULT_TIER_PARAMS, type TierParams } from "../sim/households";
import { WEEKS_PER_YEAR } from "../sim/time";
import { currentMacro, latestRelease, type PublishedStats } from "../sim/types";
import { pct, signedPct, stressBucket, stressColor } from "./format";
import { TimeRangeSelector } from "./TimeRangeSelector";

// Per-tier line colors, ordered t1..t5 (bottom→top), matching the Markets tab so
// a tier reads the same color wherever it appears.
const TIER_COLORS = ["#ff7eb6", "#ffb84d", "#7ee787", "#4ea1ff", "#bc8cff"];

// The household composite-stress index runs on a larger scale than the sector
// stress index (its debt-service / default terms carry weights of 80 / 40), so a
// "typical" household stress sits well above 1. Normalize by this full-scale
// before applying the shared 0..1 calm/elevated/hot buckets and color ramp, so a
// calm economy reads calm and only genuine spikes read hot. Display-only — it
// does not touch the stress index the simulation actually uses. */
const HOUSEHOLD_STRESS_FULL_SCALE = 2.5;
const stressDisplay = (s: number) => s / HOUSEHOLD_STRESS_FULL_SCALE;

/** Spread between policy rate and effective consumer/mortgage rate, used only
 * for the displayed DSR. The simulation's internal `debtServiceRatio` is a
 * deliberately reduced proxy used for delta-based stress and consumption
 * calculations; the displayed value is recomputed here so the player sees a
 * number comparable to real-world DSR (~5–15% for typical households). A later
 * phase unifies the two — for now this is still a cosmetic recompute, but it now
 * reads the PUBLISHED DTI so it tracks the released figures, not the live truth. */
const DISPLAY_MORTGAGE_SPREAD = 0.02; // 200 bp

/** Realistic-looking DSR for the UI. Blends current and initial policy rates
 * by variable-rate exposure (fixed-rate debt is "locked in" at origination),
 * adds the mortgage spread, then expresses as a fraction of annual income. */
function displayDebtServiceRatio(
  params: TierParams,
  dti: number,
  policyRate: number,
  initialPolicyRate: number,
): number {
  const effectiveRate =
    params.variableRateExposure * policyRate +
    (1 - params.variableRateExposure) * initialPolicyRate;
  return dti * (effectiveRate + DISPLAY_MORTGAGE_SPREAD);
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

export function HouseholdsTab() {
  const run = useGameStore((s) => s.run);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = currentMacro(run);
  // The policy rate is the bank's own lever (fully observable, not a noisy
  // release) — fine to read live for the displayed debt-service recompute.
  const policyRate = cur.policyRate;
  const initialPolicyRate = run.history[0]!.policyRate;
  // Everything else on this tab is a PUBLISHED statistic: household credit and
  // income data isn't continuously observable, so — like CPI — the player reads
  // periodic, slightly-noisy releases, never the live true state.
  const release = latestRelease(run);
  const shares = release?.tierIncomeShares;

  // Aggregate (income-share-weighted) summary figures from the latest release.
  const aggIncomeYoY = weightedAgg(release?.tierIncomeYoY, shares);
  const aggConsumptionYoY = weightedAgg(release?.tierConsumptionYoY, shares);
  const aggDefault = weightedAgg(release?.tierDefaultRates, shares);
  const aggDsr = weightedAgg(
    release?.tierDebtToIncome?.map((dti, i) =>
      displayDebtServiceRatio(
        DEFAULT_TIER_PARAMS[i]!,
        dti,
        policyRate,
        initialPolicyRate,
      ),
    ),
    shares,
  );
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
  const shareSeries = perTier((r) => r.tierIncomeShares, 100);
  const defaultSeries = perTier((r) => r.tierDefaultRates, 100);
  const incomeSeries = perTier((r) => r.tierIncomeYoY, 100);
  const consumptionSeries = perTier((r) => r.tierConsumptionYoY, 100);
  const dtiSeries = perTier((r) => r.tierDebtToIncome, 1);
  const savingSeries = perTier((r) => r.tierSavingsRate, 100);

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
            <span style={KPI_SUB}>weighted average</span>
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
                  <td style={TD}>
                    {dti === undefined
                      ? "—"
                      : pct(
                          displayDebtServiceRatio(
                            params,
                            dti,
                            policyRate,
                            initialPolicyRate,
                          ),
                          1,
                        )}
                  </td>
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

      {/* Stress heatmap (tiers × recent quarters) */}
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Household stress by tier</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            green = calm · red = hot · most recent at right
          </span>
        </div>
        <StressHeatmap releases={run.releases} axis={axis} />
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <TimeRangeSelector />
      </div>

      {/* Time-series charts (published) */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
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
        <div style={PANEL}>
          <LineChart
            title="Income share by tier"
            yName="%"
            yFormatter={(v) => `${v.toFixed(0)}%`}
            series={shareSeries}
            height={240}
            yScale
            persistKey="households-shares"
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
            persistKey="households-defaults"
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
            persistKey="households-dti"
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
            persistKey="households-income"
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
            persistKey="households-consumption"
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
            persistKey="households-saving"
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
  const MAX_COLS = 48;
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
        {DEFAULT_TIER_PARAMS.map((p, i) => (
          <div key={p.id} style={{ display: "flex", alignItems: "center" }}>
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
                    height: 18,
                    background: stressColor(stressDisplay(s)),
                    borderRight: "1px solid #0e1217",
                  }}
                />
              );
            })}
          </div>
        ))}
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
