import { monthLabel, quarterLabel } from "../state/store";
import { useViewedRun } from "./useViewed";
import {
  LONG_TENOR_MONTHS,
  currentMacro,
  latestGdpRelease,
  latestRelease,
  yieldAt,
} from "../sim/types";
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
import { pct, signedPct, trailingYoY } from "./format";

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

function bp(delta: number): string {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
}

export function TopBar() {
  const run = useViewedRun();
  if (!run) return null;
  const cur = currentMacro(run);
  const release = latestRelease(run);
  // GDP prints only quarterly, so the latest (often interim) release may lack it;
  // show the most recent release that actually carries a GDP figure.
  const gdpRelease = latestGdpRelease(run);
  // Trailing 1y stock-market return. Runs always have ≥10y of pre-game history,
  // so the trailing window is normally available.
  const equityGrowth = trailingYoY(
    run.history,
    (s) => s.markets.equityIndex,
  );
  const longYield =
    yieldAt(cur.markets.yieldCurve, LONG_TENOR_MONTHS) ?? cur.policyRate;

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
          real {bp(cur.policyRate - cur.inflationExpectedShort)}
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
          {release ? pct(release.cpi, 1) : "—"}
        </span>
        <span style={SUB}>
          target {pct(cur.inflationTarget, 1)}
          {release ? ` · ${monthLabel(release.releasedAtWeek - 1)}` : ""}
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
          {release ? pct(release.unemployment, 1) : "—"}
        </span>
        <span style={SUB}>natural {pct(cur.naturalUnemployment, 1)}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>GDP growth</span>
        <span
          style={valueStyle(
            gdpRelease?.gdpGrowth !== undefined
              ? gdpGrowthTone(gdpRelease.gdpGrowth)
              : undefined,
          )}
        >
          {gdpRelease?.gdpGrowth !== undefined
            ? pct(gdpRelease.gdpGrowth, 1)
            : "—"}
        </span>
        <span style={SUB}>YoY</span>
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
            equityGrowth !== null
              ? equityGrowthTone(equityGrowth, longYield)
              : undefined,
          )}
        >
          {equityGrowth !== null ? signedPct(equityGrowth, 1) : "—"}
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
