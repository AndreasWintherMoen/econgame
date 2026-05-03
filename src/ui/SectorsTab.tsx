import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useGameStore } from "../state/store";
import { DEFAULT_SECTOR_PARAMS, paramsForSector, type SectorId } from "../sim/sectors";
import { WEEKS_PER_QUARTER } from "../sim/time";
import type { MacroState } from "../sim/types";
import { TimeRangeSelector } from "./TimeRangeSelector";

const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;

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

function visibleHistory(
  history: readonly MacroState[],
  axis: TimeSeriesAxisProps,
): readonly MacroState[] {
  return history.filter((s) => s.week >= axis.xMin && s.week <= axis.xMax);
}

/** Trailing 1y change in a sector's leverage. Runs always have ≥10y of pre-
 * game history, so the lookback is always available. Returns undefined only
 * if the run is somehow shorter than a year. */
function leverageYoY(
  history: readonly { week: number; sectors: readonly { id: SectorId; leverage: number }[] }[],
  sectorId: SectorId,
): number | undefined {
  if (history.length <= WEEKS_PER_YEAR) return undefined;
  const cur = history[history.length - 1]!.sectors.find(
    (s) => s.id === sectorId,
  );
  const past = history[history.length - 1 - WEEKS_PER_YEAR]!.sectors.find(
    (s) => s.id === sectorId,
  );
  if (!cur || !past || past.leverage <= 0) return undefined;
  return cur.leverage / past.leverage - 1;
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

function pct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}

function stressColor(stress: number): string {
  // 0 = green, 1 = red
  const t = Math.max(0, Math.min(1, stress));
  if (t < 0.5) {
    const k = t / 0.5;
    return `rgba(126, 231, 135, ${0.15 + 0.25 * (1 - k)})`;
  }
  const k = (t - 0.5) / 0.5;
  return `rgba(255, 123, 114, ${0.15 + 0.45 * k})`;
}

export function SectorsTab() {
  const run = useGameStore((s) => s.run);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;
  const visible = visibleHistory(run.history, axis);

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
              <th style={TH}>Inflation</th>
              <th style={TH}>Credit growth (a.r.)</th>
              <th style={TH}>Leverage</th>
              <th style={TH}>Δ leverage</th>
              <th style={TH}>Stress</th>
            </tr>
          </thead>
          <tbody>
            {cur.sectors.map((s) => {
              const p = paramsForSector(s.id);
              const dLev = leverageYoY(run.history, s.id);
              const annualizedCG = s.creditGrowth * 52;
              const stress = s.stress;
              return (
                <tr
                  key={s.id}
                  style={{ background: stressColor(stress) }}
                >
                  <td style={TD_LEFT}>{p.name}</td>
                  <td style={TD}>{(p.outputWeight * 100).toFixed(0)}%</td>
                  <td style={TD}>
                    {s.outputGap >= 0 ? "+" : ""}
                    {pct(s.outputGap)}
                  </td>
                  <td style={TD}>{pct(s.inflation)}</td>
                  <td style={TD}>
                    {annualizedCG >= 0 ? "+" : ""}
                    {pct(annualizedCG)}
                  </td>
                  <td style={TD}>{s.leverage.toFixed(2)}×</td>
                  <td style={TD}>
                    {dLev === undefined
                      ? "—"
                      : `${dLev >= 0 ? "+" : ""}${(dLev * 100).toFixed(1)}%`}
                  </td>
                  <td style={TD}>
                    {stress < 0.3
                      ? "calm"
                      : stress < 0.7
                        ? "elevated"
                        : "hot"}
                  </td>
                </tr>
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
