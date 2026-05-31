import { quarterLabel, useGameStore } from "../state/store";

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

function pct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}

export function HistoryTab() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const releases = run.releases;
  // Index history by the week each release was published — that's the natural
  // join key for "what truth corresponds to this release".
  const histByReleaseWeek = new Map(run.history.map((s) => [s.week, s]));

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
                <th style={{ ...TH, textAlign: "left" }}>Period</th>
                <th style={TH}>Released</th>
                <th style={TH}>CPI</th>
                <th style={TH}>Unemp.</th>
                <th style={TH}>GDP growth (a.r.)</th>
                <th style={TH}>True CPI</th>
                <th style={TH}>True U</th>
                <th style={TH}>Output gap</th>
                <th style={TH}>Policy rate</th>
              </tr>
            </thead>
            <tbody>
              {[...releases].reverse().map((r) => {
                const truth = histByReleaseWeek.get(r.releasedAtWeek);
                return (
                  <tr key={r.releasedAtWeek}>
                    {/* Period = the quarter the figures describe (ended at the
                        release boundary); Released = the boundary itself (start
                        of the next quarter). No publication lag is modeled. */}
                    <td style={TD_LEFT}>{quarterLabel(r.releasedAtWeek - 1)}</td>
                    <td style={TD}>{quarterLabel(r.releasedAtWeek)}</td>
                    <td style={TD}>{pct(r.cpi)}</td>
                    <td style={TD}>{pct(r.unemployment)}</td>
                    <td style={TD}>{pct(r.gdpGrowth)}</td>
                    <td style={{ ...TD, color: "var(--text-dim)" }}>
                      {truth ? pct(truth.inflation) : "—"}
                    </td>
                    <td style={{ ...TD, color: "var(--text-dim)" }}>
                      {truth ? pct(truth.unemployment) : "—"}
                    </td>
                    <td style={{ ...TD, color: "var(--text-dim)" }}>
                      {truth ? pct(truth.outputGap) : "—"}
                    </td>
                    <td style={{ ...TD, color: "var(--text-dim)" }}>
                      {truth ? pct(truth.policyRate) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
