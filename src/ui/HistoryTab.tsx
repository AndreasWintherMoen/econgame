import { monthLabel } from "../state/store";
import { useViewedRun } from "./useViewed";
import { pct } from "./format";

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
  position: "sticky",
  top: 0,
};

const TD: React.CSSProperties = {
  textAlign: "right",
  padding: "6px 10px",
  borderBottom: "1px solid #1a2026",
};

const TD_LEFT: React.CSSProperties = { ...TD, textAlign: "left" };

// Dimmed cell for the GDP column on interim (monthly) rows, which carry no GDP.
const TD_DIM: React.CSSProperties = { ...TD, color: "var(--text-dim)" };

export function HistoryTab() {
  const run = useViewedRun();
  if (!run) return null;
  const releases = run.releases;

  return (
    <div
      style={{
        background: "var(--bg-panel)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        padding: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          marginBottom: 8,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 14 }}>Released statistics</h3>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
          {releases.length} releases · most recent first
        </span>
      </div>
      {releases.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          No releases yet — advance one quarter to see the first release.
        </div>
      ) : (
        <div style={{ maxHeight: 600, overflowY: "auto" }}>
          <table style={TABLE}>
            <thead>
              <tr>
                <th style={{ ...TH, textAlign: "left" }}>Month</th>
                <th style={TH}>CPI</th>
                <th style={TH}>Unemp.</th>
                <th style={TH}>GDP growth (YoY)</th>
              </tr>
            </thead>
            <tbody>
              {[...releases].reverse().map((r) => (
                <tr key={r.releasedAtWeek}>
                  {/* Month the figures describe. releasedAtWeek − 1 keeps the
                      quarter-end release on the quarter's final month (no
                      publication lag is modeled). GDP prints only on the
                      quarter-end release, so it's blank on interim months. */}
                  <td style={TD_LEFT}>{monthLabel(r.releasedAtWeek - 1)}</td>
                  <td style={TD}>{pct(r.cpi)}</td>
                  <td style={TD}>{pct(r.unemployment)}</td>
                  <td style={r.gdpGrowth === undefined ? TD_DIM : TD}>
                    {r.gdpGrowth === undefined ? "—" : pct(r.gdpGrowth)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
