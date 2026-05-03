import { quarterLabel, useGameStore } from "../state/store";
import { currentMacro, latestRelease } from "../sim/types";
import {
  TONE_COLOR,
  type Tone,
  equityGrowthTone,
  gdpGrowthTone,
  inflationTone,
  outputGapTone,
  unemploymentTone,
} from "./tone";
import { WEEKS_PER_QUARTER } from "../sim/time";

const KPI_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "8px 14px",
  borderRight: "1px solid var(--border)",
  minWidth: 110,
};

const LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};

const VALUE_BASE: React.CSSProperties = {
  fontSize: 18,
  fontVariantNumeric: "tabular-nums",
};

const SUB: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
};

function valueStyle(tone?: Tone): React.CSSProperties {
  return tone ? { ...VALUE_BASE, color: TONE_COLOR[tone] } : VALUE_BASE;
}

function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

function signedPct(v: number, digits = 2): string {
  const sign = v >= 0 ? "+" : "−";
  return `${sign}${Math.abs(v * 100).toFixed(digits)}%`;
}

function bp(delta: number): string {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
}

const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;

/** Trailing 1y stock-market return. Runs always have ≥10y of pre-game history,
 * so the trailing window is always available. Returns undefined only if the
 * history is too short to look back a year. */
function equityAnnualizedGrowth(
  history: readonly { markets: { equityIndex: number } }[],
): number | undefined {
  if (history.length <= WEEKS_PER_YEAR) return undefined;
  const cur = history[history.length - 1].markets.equityIndex;
  const past = history[history.length - 1 - WEEKS_PER_YEAR].markets.equityIndex;
  if (past <= 0) return undefined;
  return cur / past - 1;
}

export function TopBar() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);
  const release = latestRelease(run);
  const equityGrowth = equityAnnualizedGrowth(run.history);
  const longYield =
    cur.markets.yieldCurve.find((p) => p.months === 120)?.rate ?? cur.policyRate;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "stretch",
        background: "var(--bg-panel)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        marginBottom: 12,
        overflowX: "auto",
      }}
    >
      <div style={{ ...KPI_STYLE, minWidth: 130 }}>
        <span style={LABEL}>Quarter</span>
        <span style={VALUE_BASE}>{quarterLabel(cur.week)}</span>
        <span style={SUB}>w {(cur.week % (WEEKS_PER_QUARTER * 4)) + 1}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Policy rate</span>
        <span style={VALUE_BASE}>{pct(cur.policyRate, 2)}</span>
        <span style={SUB}>
          real {bp(cur.policyRate - cur.inflationExpected)}
        </span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>CPI (released)</span>
        <span
          style={valueStyle(
            release
              ? inflationTone(release.cpi, cur.inflationTarget)
              : undefined,
          )}
        >
          {release ? pct(release.cpi) : "—"}
        </span>
        <span style={SUB}>
          target {pct(cur.inflationTarget)}
          {release ? ` · Q${release.quarter}` : ""}
        </span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Unemployment</span>
        <span
          style={valueStyle(
            release
              ? unemploymentTone(release.unemployment, cur.naturalUnemployment)
              : undefined,
          )}
        >
          {release ? pct(release.unemployment) : "—"}
        </span>
        <span style={SUB}>natural {pct(cur.naturalUnemployment)}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>GDP growth</span>
        <span
          style={valueStyle(
            release ? gdpGrowthTone(release.gdpGrowth) : undefined,
          )}
        >
          {release ? pct(release.gdpGrowth) : "—"}
        </span>
        <span style={SUB}>annualized</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Output gap</span>
        <span style={valueStyle(outputGapTone(cur.outputGap))}>
          {signedPct(cur.outputGap)}
        </span>
        <span style={SUB}>true (analyst est.)</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>CB balance sheet</span>
        <span style={VALUE_BASE}>{cur.cbBalanceSheet.toFixed(0)}</span>
        <span style={SUB}>
          {cur.qeFlowQuarterly === 0
            ? "neutral"
            : `${cur.qeFlowQuarterly > 0 ? "QE" : "QT"} ${cur.qeFlowQuarterly > 0 ? "+" : ""}${cur.qeFlowQuarterly.toFixed(1)}/q`}
        </span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Stock market</span>
        <span
          style={valueStyle(
            equityGrowth !== undefined
              ? equityGrowthTone(equityGrowth, longYield)
              : undefined,
          )}
        >
          {equityGrowth !== undefined ? signedPct(equityGrowth, 1) : "—"}
        </span>
        <span style={SUB}>YoY · 10y {pct(longYield, 1)}</span>
      </div>

      <div style={{ ...KPI_STYLE, borderRight: "none" }}>
        <span style={LABEL}>Financial stress</span>
        <span style={valueStyle(financialStressTone(cur.financialStress))}>
          {financialStressLabel(cur.financialStress)}
        </span>
        <span style={SUB}>idx {cur.financialStress.toFixed(2)}</span>
      </div>
    </div>
  );
}

function financialStressTone(s: number): Tone {
  if (s < 0.3) return "good";
  if (s < 0.7) return "neutral";
  return "bad";
}

function financialStressLabel(s: number): string {
  if (s < 0.3) return "calm";
  if (s < 0.7) return "elevated";
  return "severe";
}
