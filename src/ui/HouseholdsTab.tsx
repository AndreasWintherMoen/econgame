import { useGameStore } from "../state/store";
import { paramsForTier } from "../sim/households";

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
  const t = Math.max(0, Math.min(1, stress));
  if (t < 0.5) {
    const k = t / 0.5;
    return `rgba(126, 231, 135, ${0.15 + 0.25 * (1 - k)})`;
  }
  const k = (t - 0.5) / 0.5;
  return `rgba(255, 123, 114, ${0.15 + 0.45 * k})`;
}

export function HouseholdsTab() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;
  const initial = run.history[0]!;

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
          <h3 style={{ margin: 0, fontSize: 14 }}>Household income tiers</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            5 quintiles · weighted by income share · drives the inequality channel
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
            {cur.tiers.map((t) => {
              const params = paramsForTier(t.id);
              const initTier = initial.tiers.find((x) => x.id === t.id) ?? t;
              const realIncomeChange = t.incomeIndex / initTier.incomeIndex - 1;
              const realConsumptionChange =
                t.consumptionIndex / initTier.consumptionIndex - 1;
              const baselineDS = initTier.debtServiceRatio;
              const stress =
                Math.max(0, t.debtServiceRatio - baselineDS) * 80 +
                Math.max(0, t.defaultRate - params.initialDefaultRate) * 20 +
                Math.max(0, -realConsumptionChange) * 5;
              return (
                <tr key={t.id} style={{ background: stressColor(stress) }}>
                  <td style={TD_LEFT}>{params.name}</td>
                  <td style={TD}>{(params.incomeShare * 100).toFixed(0)}%</td>
                  <td style={TD}>{(params.variableRateExposure * 100).toFixed(0)}%</td>
                  <td style={TD}>{t.debtToIncome.toFixed(2)}×</td>
                  <td style={TD}>{pct(t.debtServiceRatio, 2)}</td>
                  <td style={TD}>{pct(t.defaultRate, 2)}</td>
                  <td style={TD}>
                    {realIncomeChange >= 0 ? "+" : ""}
                    {(realIncomeChange * 100).toFixed(2)}%
                  </td>
                  <td style={TD}>
                    {realConsumptionChange >= 0 ? "+" : ""}
                    {(realConsumptionChange * 100).toFixed(2)}%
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
