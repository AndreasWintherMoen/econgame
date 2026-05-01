import { quarterLabel, useGameStore } from "../state/store";
import { currentMacro, latestRelease } from "../sim/types";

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

const VALUE: React.CSSProperties = {
  fontSize: 18,
  fontVariantNumeric: "tabular-nums",
};

const SUB: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
};

function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

function bp(delta: number): string {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
}

export function TopBar() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);
  const release = latestRelease(run);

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
      <div style={{ ...KPI_STYLE, minWidth: 180 }}>
        <span style={LABEL}>{run.countryName}</span>
        <span style={VALUE}>{run.chairName}</span>
        <span style={SUB}>seed {run.seed}</span>
      </div>
      <div style={{ ...KPI_STYLE, minWidth: 130 }}>
        <span style={LABEL}>Quarter</span>
        <span style={VALUE}>{quarterLabel(cur.quarter)}</span>
        <span style={SUB}>q {cur.quarter}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Policy rate</span>
        <span style={VALUE}>{pct(cur.policyRate, 2)}</span>
        <span style={SUB}>real {bp(cur.policyRate - cur.inflationExpected)}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>CPI (released)</span>
        <span style={VALUE}>
          {release ? pct(release.cpi) : "—"}
        </span>
        <span style={SUB}>
          target {pct(cur.inflationTarget)}
          {release ? ` · Q${release.quarter}` : ""}
        </span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Unemployment</span>
        <span style={VALUE}>
          {release ? pct(release.unemployment) : "—"}
        </span>
        <span style={SUB}>natural {pct(cur.naturalUnemployment)}</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>GDP growth</span>
        <span style={VALUE}>
          {release ? pct(release.gdpGrowth) : "—"}
        </span>
        <span style={SUB}>annualized</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Output gap</span>
        <span style={VALUE}>
          {(cur.outputGap * 100 >= 0 ? "+" : "") +
            (cur.outputGap * 100).toFixed(2) +
            "%"}
        </span>
        <span style={SUB}>true (analyst est.)</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>Credibility</span>
        <span style={VALUE}>{(cur.credibility * 100).toFixed(0)}%</span>
        <span style={SUB}>0–100</span>
      </div>

      <div style={KPI_STYLE}>
        <span style={LABEL}>CB balance sheet</span>
        <span style={VALUE}>{cur.cbBalanceSheet.toFixed(0)}</span>
        <span style={SUB}>neutral 100</span>
      </div>

      <div style={{ ...KPI_STYLE, borderRight: "none" }}>
        <span style={LABEL}>Equity index</span>
        <span style={VALUE}>{cur.markets.equityIndex.toFixed(0)}</span>
        <span style={SUB}>start 100</span>
      </div>
    </div>
  );
}
