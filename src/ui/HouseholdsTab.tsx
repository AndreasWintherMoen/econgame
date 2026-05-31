import { useGameStore } from "../state/store";
import { paramsForTier, type TierParams } from "../sim/households";
import { currentMacro, latestRelease } from "../sim/types";
import { pct, signedPct, stressColor } from "./format";

/** Spread between policy rate and effective consumer/mortgage rate, used only
 * for the displayed DSR. The simulation's internal `debtServiceRatio` is a
 * deliberately reduced proxy used for delta-based stress and consumption
 * calculations; the displayed value is recomputed here so the player sees a
 * number comparable to real-world DSR (~5–15% for typical households). */
const DISPLAY_MORTGAGE_SPREAD = 0.02; // 200 bp

/** Realistic-looking DSR for the UI. Blends current and initial policy rates
 * by variable-rate exposure (fixed-rate debt is "locked in" at origination),
 * adds the mortgage spread, then expresses as a fraction of annual income. */
function displayDebtServiceRatio(
  params: TierParams,
  dti: number,
  policyRate: number,
  initialPolicyRate: number,
): number {
  const effectiveRate =
    params.variableRateExposure * policyRate +
    (1 - params.variableRateExposure) * initialPolicyRate;
  return dti * (effectiveRate + DISPLAY_MORTGAGE_SPREAD);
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

export function HouseholdsTab() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);
  const initialPolicyRate = run.history[0]!.policyRate;
  // Default rate and real income/consumption are published monthly (noisy),
  // not observed live — read them from the latest release. DTI, debt service,
  // and stress remain live/structural figures.
  const release = latestRelease(run);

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
            {cur.tiers.map((t, i) => {
              const params = paramsForTier(t.id);
              // Release arrays are in tier order, so index i aligns with this tier.
              const releasedDefault = release?.tierDefaultRates[i];
              const realIncomeChange = release?.tierIncomeYoY?.[i] ?? null;
              const realConsumptionChange = release?.tierConsumptionYoY?.[i] ?? null;
              const stress = t.stress;
              return (
                <tr key={t.id} style={{ background: stressColor(stress) }}>
                  <td style={TD_LEFT}>{params.name}</td>
                  <td style={TD}>{(params.incomeShare * 100).toFixed(0)}%</td>
                  <td style={TD}>{(params.variableRateExposure * 100).toFixed(0)}%</td>
                  <td style={TD}>{t.debtToIncome.toFixed(2)}×</td>
                  <td style={TD}>
                    {pct(
                      displayDebtServiceRatio(
                        params,
                        t.debtToIncome,
                        cur.policyRate,
                        initialPolicyRate,
                      ),
                      1,
                    )}
                  </td>
                  <td style={TD}>
                    {releasedDefault === undefined
                      ? "—"
                      : pct(releasedDefault, 2)}
                  </td>
                  <td style={TD}>
                    {realIncomeChange === null
                      ? "—"
                      : signedPct(realIncomeChange)}
                  </td>
                  <td style={TD}>
                    {realConsumptionChange === null
                      ? "—"
                      : signedPct(realConsumptionChange)}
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
