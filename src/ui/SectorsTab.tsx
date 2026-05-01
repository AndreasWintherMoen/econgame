import { useGameStore } from "../state/store";
import { DEFAULT_SECTOR_PARAMS, paramsForSector } from "../sim/sectors";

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
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;

  const initialLeverageById = new Map(
    DEFAULT_SECTOR_PARAMS.map((p) => [p.id, p.initialLeverage]),
  );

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
              const initLev = initialLeverageById.get(s.id) ?? s.leverage;
              const dLev = (s.leverage - initLev) / initLev;
              const annualizedCG = s.creditGrowth * 4;
              // Stress: combination of negative gap, rising leverage, high credit growth.
              const stress =
                Math.max(0, -s.outputGap) * 8 +
                Math.max(0, dLev) * 1.5 +
                Math.max(0, annualizedCG - 0.05) * 4;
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
                    {dLev >= 0 ? "+" : ""}
                    {(dLev * 100).toFixed(1)}%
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
    </div>
  );
}
