import { Fragment, useState } from "react";
import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useGameStore } from "../state/store";
import { DEFAULT_SECTOR_PARAMS, paramsForSector, type SectorId } from "../sim/sectors";
import {
  currentMacro,
  latestGdpRelease,
  type MacroState,
  type PublishedStats,
} from "../sim/types";
import { pct, pp, signedPct, stressColor, trailingYoY } from "./format";
import { TimeRangeSelector } from "./TimeRangeSelector";

// Distinct colors for the 10 sector lines, ordered to match
// DEFAULT_SECTOR_PARAMS so adjacent sectors stay visually distinguishable.
const SECTOR_COLORS = [
  "#4ea1ff", // housing
  "#ffb84d", // finance
  "#7ee787", // mfgDurable
  "#ff7eb6", // mfgNondurable
  "#bc8cff", // energy
  "#79b8ff", // tech
  "#fcc419", // retail
  "#51cf66", // healthcare
  "#ff8787", // government
  "#a3a8b8", // agriculture
];

// Colors for the three percentage series in a sector's expanded detail panel.
// Leverage gets the sector's own line color (SECTOR_COLORS) to tie it visually
// back to the aggregate charts below.
const DETAIL_PCT_COLORS = {
  outputGap: "#4ea1ff",
  inflation: "#ffb84d",
  creditGrowth: "#7ee787",
};

// Fixed colors for the two lines on the accordion's leverage chart. Both are
// static (independent of which sector is expanded) so the legend reads the same
// whatever sector you open: purple = leverage (×), teal = GDP contribution (pp).
const LEVERAGE_COLOR = "#bc8cff";
const CONTRIB_COLOR = "#3bc9db";

function visibleHistory(
  history: readonly MacroState[],
  axis: TimeSeriesAxisProps,
): readonly MacroState[] {
  return history.filter((s) => s.week >= axis.xMin && s.week <= axis.xMax);
}

/** Trailing 1y change in a sector's leverage. Runs always have ≥10y of pre-
 * game history, so the lookback is always available. Returns null only if the
 * run is somehow shorter than a year. */
function leverageYoY(
  history: readonly { week: number; sectors: readonly { id: SectorId; leverage: number }[] }[],
  sectorId: SectorId,
): number | null {
  return trailingYoY(history, (s) => {
    const sector = s.sectors.find((x) => x.id === sectorId);
    return sector ? sector.leverage : 0;
  });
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

// Cell that hosts a sector's expanded chart panel (spans the full table width).
const DETAIL_CELL: React.CSSProperties = {
  padding: 12,
  background: "#0e1217",
  borderBottom: "1px solid #1a2026",
};

// Small expand/collapse caret in the sector-name cell.
const CARET: React.CSSProperties = {
  color: "var(--text-dim)",
  marginRight: 6,
  fontSize: 10,
  display: "inline-block",
  width: 8,
};

export function SectorsTab() {
  const run = useGameStore((s) => s.run);
  const axis = useTimeSeriesAxis();
  // Accordion: at most one sector's detail panel is open at a time.
  const [expandedId, setExpandedId] = useState<SectorId | null>(null);
  if (!run) return null;
  const cur = currentMacro(run);
  const visible = visibleHistory(run.history, axis);
  // GDP contribution is part of the quarterly GDP report, so it's read from the
  // latest quarter-end release rather than recomputed from weekly true history.
  const gdpRelease = latestGdpRelease(run);

  const creditGrowthSeries = DEFAULT_SECTOR_PARAMS.map((p, i) => ({
    name: p.shortName,
    longName: p.name,
    color: SECTOR_COLORS[i],
    data: visible.map(
      (s) => [s.week, (s.sectors[i]?.creditGrowth ?? 0) * 52 * 100] as const,
    ),
  }));

  const leverageSeries = DEFAULT_SECTOR_PARAMS.map((p, i) => ({
    name: p.shortName,
    longName: p.name,
    color: SECTOR_COLORS[i],
    data: visible.map(
      (s) => [s.week, s.sectors[i]?.leverage ?? p.initialLeverage] as const,
    ),
  }));

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "1fr",
        gap: 12,
      }}
    >
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Sectoral state</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            10 sectors · weighted rollups feed aggregate output gap & inflation
          </span>
        </div>
        <table style={TABLE}>
          <thead>
            <tr>
              <th style={{ ...TH, textAlign: "left" }}>Sector</th>
              <th style={TH}>Output weight</th>
              <th style={TH}>Output gap</th>
              <th style={TH} title="Contribution to GDP growth (trailing 1y)">
                GDP contr.
              </th>
              <th style={TH}>Inflation</th>
              <th style={TH}>Credit growth (a.r.)</th>
              <th style={TH}>Leverage</th>
              <th style={TH}>Δ leverage</th>
              <th style={TH}>Stress</th>
            </tr>
          </thead>
          <tbody>
            {cur.sectors.map((s, i) => {
              const p = paramsForSector(s.id);
              const dLev = leverageYoY(run.history, s.id);
              const contrib = gdpRelease?.sectorGdpContributions?.[i] ?? null;
              const annualizedCG = s.creditGrowth * 52;
              const stress = s.stress;
              const expanded = expandedId === s.id;
              return (
                <Fragment key={s.id}>
                  <tr
                    onClick={() => setExpandedId(expanded ? null : s.id)}
                    style={{ background: stressColor(stress), cursor: "pointer" }}
                  >
                    <td style={TD_LEFT}>
                      <span style={CARET}>{expanded ? "▾" : "▸"}</span>
                      {p.name}
                    </td>
                    <td style={TD}>{(p.outputWeight * 100).toFixed(0)}%</td>
                    <td style={TD}>
                      {s.outputGap >= 0 ? "+" : ""}
                      {pct(s.outputGap)}
                    </td>
                    <td style={TD}>{contrib === null ? "—" : pp(contrib)}</td>
                    <td style={TD}>{pct(s.inflation)}</td>
                    <td style={TD}>
                      {annualizedCG >= 0 ? "+" : ""}
                      {pct(annualizedCG)}
                    </td>
                    <td style={TD}>{s.leverage.toFixed(2)}×</td>
                    <td style={TD}>
                      {dLev === null ? "—" : signedPct(dLev, 1)}
                    </td>
                    <td style={TD}>
                      {stress < 0.3
                        ? "calm"
                        : stress < 0.7
                          ? "elevated"
                          : "hot"}
                    </td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={9} style={DETAIL_CELL}>
                        <SectorDetail
                          name={p.name}
                          history={visible}
                          releases={run.releases}
                          index={i}
                          axis={axis}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
        }}
      >
        <TimeRangeSelector />
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 12,
        }}
      >
        <div style={PANEL}>
          <LineChart
            title="Sector credit growth (a.r.)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(1)}%`}
            series={creditGrowthSeries}
            refLines={[{ value: 0 }]}
            height={320}
            yScale
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Sector leverage (debt / output)"
            yName="×"
            yFormatter={(v) => `${v.toFixed(2)}×`}
            series={leverageSeries}
            height={320}
            yScale
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}

/** Expanded accordion panel for one sector: its full time-series broken into a
 * percentage panel (output gap, inflation, annualised credit growth — all small
 * %, so they share an axis) and a leverage panel that doubles as the home for
 * the sector's GDP-growth contribution on a secondary (right) axis — a ratio (×)
 * and a contribution (pp) live on different scales, so the dual axis keeps both
 * readable. Honours the shared time-range window and hover sync via `axis`.
 * `history` is the visible window (for the raw weekly level/rate series);
 * `releases` is the run's release stream — the GDP contribution is published
 * quarterly, so that line is plotted from releases, not weekly history. */
function SectorDetail({
  name,
  history,
  releases,
  index,
  axis,
}: {
  name: string;
  history: readonly MacroState[];
  releases: readonly PublishedStats[];
  index: number;
  axis: TimeSeriesAxisProps;
}) {
  const pctSeries = [
    {
      name: "Output gap",
      color: DETAIL_PCT_COLORS.outputGap,
      data: history.map(
        (s) => [s.week, (s.sectors[index]?.outputGap ?? 0) * 100] as const,
      ),
    },
    {
      name: "Inflation",
      color: DETAIL_PCT_COLORS.inflation,
      data: history.map(
        (s) => [s.week, (s.sectors[index]?.inflation ?? 0) * 100] as const,
      ),
    },
    {
      name: "Credit growth (a.r.)",
      color: DETAIL_PCT_COLORS.creditGrowth,
      data: history.map(
        (s) =>
          [s.week, (s.sectors[index]?.creditGrowth ?? 0) * 52 * 100] as const,
      ),
    },
  ];
  // Trailing-1y GDP contribution for this sector (in pp), published quarterly on
  // the GDP release — so plot the release stream (within the visible window),
  // not weekly history. Releases in the first warmup year omit it (no year-ago).
  const contribData: Array<readonly [number, number]> = [];
  for (const r of releases) {
    const c = r.sectorGdpContributions?.[index];
    if (c === undefined) continue;
    if (r.releasedAtWeek < axis.xMin || r.releasedAtWeek > axis.xMax) continue;
    contribData.push([r.releasedAtWeek, c * 100] as const);
  }
  const levSeries = [
    {
      name: "Leverage",
      color: LEVERAGE_COLOR,
      data: history.map(
        (s) => [s.week, s.sectors[index]?.leverage ?? 0] as const,
      ),
    },
    {
      name: "GDP contr.",
      longName: "Contribution to GDP growth (trailing 1y)",
      color: CONTRIB_COLOR,
      secondaryAxis: true,
      data: contribData,
    },
  ];
  return (
    <div>
      <div
        style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 8 }}
      >
        {name} · over time (follows the range selector)
      </div>
      <div
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
      >
        <LineChart
          title="Output gap · inflation · credit (%)"
          yName="%"
          yFormatter={(v) => `${v.toFixed(1)}%`}
          series={pctSeries}
          refLines={[{ value: 0 }]}
          height={260}
          yScale
          {...axis}
        />
        <LineChart
          title="Leverage (×) & GDP contribution (pp)"
          yName="×"
          yFormatter={(v) => `${v.toFixed(2)}×`}
          y2Name="pp"
          y2Formatter={(v) => `${v.toFixed(2)} pp`}
          y2Scale
          series={levSeries}
          refLines={[{ value: 0, axis: 1 }]}
          height={260}
          yScale
          {...axis}
        />
      </div>
    </div>
  );
}
