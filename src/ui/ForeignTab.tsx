import { useGameStore } from "../state/store";
import { COUNTRY_ARCHETYPES } from "../sim/archetypes";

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

export function ForeignTab() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Foreign peer countries</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            home FX index {cur.fxIndex.toFixed(3)} · global commodity shock{" "}
            {(cur.commodityShock * 100).toFixed(1)} bp
          </span>
        </div>
        <table style={TABLE}>
          <thead>
            <tr>
              <th style={{ ...TH, textAlign: "left" }}>Peer</th>
              <th style={{ ...TH, textAlign: "left" }}>Archetype</th>
              <th style={TH}>GDP vs home</th>
              <th style={TH}>Output gap</th>
              <th style={TH}>Inflation</th>
              <th style={TH}>Target</th>
              <th style={TH}>Policy rate</th>
              <th style={TH}>FX vs home</th>
              <th style={TH}>Openness</th>
            </tr>
          </thead>
          <tbody>
            {cur.peers.map((p) => {
              const arch = COUNTRY_ARCHETYPES[p.archetypeId];
              return (
                <tr key={p.id}>
                  <td style={TD_LEFT}>{p.name}</td>
                  <td
                    style={{
                      ...TD_LEFT,
                      color: "var(--text-dim)",
                      fontSize: 12,
                    }}
                  >
                    {arch?.name ?? p.archetypeId}
                  </td>
                  <td style={TD}>{(p.profile.gdpShareVsHome * 100).toFixed(0)}%</td>
                  <td style={TD}>
                    {p.outputGap >= 0 ? "+" : ""}
                    {pct(p.outputGap)}
                  </td>
                  <td style={TD}>{pct(p.inflation)}</td>
                  <td style={{ ...TD, color: "var(--text-dim)" }}>
                    {pct(p.inflationTarget)}
                  </td>
                  <td style={TD}>{pct(p.policyRate)}</td>
                  <td style={TD}>{p.fxVsHome.toFixed(3)}</td>
                  <td style={{ ...TD, color: "var(--text-dim)" }}>
                    {(p.profile.openness * 100).toFixed(0)}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
