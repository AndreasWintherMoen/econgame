import { useGameStore } from "../state/store";
import {
  paramsForTier,
  type TierParams,
  type TierState,
} from "../sim/households";
import { WEEKS_PER_QUARTER } from "../sim/time";

const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;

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

/** Annualized growth of a tier index (income or consumption). Uses trailing 1y
 * if available, else annualizes from run start. Returns undefined at week 0. */
function annualizedTierGrowth(
  history: readonly { tiers: readonly TierState[] }[],
  tierId: string,
  pick: (t: TierState) => number,
): number | undefined {
  if (history.length < 2) return undefined;
  const cur = history[history.length - 1]!.tiers.find((t) => t.id === tierId);
  if (!cur) return undefined;
  const lookback = Math.min(WEEKS_PER_YEAR, history.length - 1);
  const past = history[history.length - 1 - lookback]!.tiers.find(
    (t) => t.id === tierId,
  );
  if (!past) return undefined;
  const pastVal = pick(past);
  if (pastVal <= 0) return undefined;
  return Math.pow(pick(cur) / pastVal, WEEKS_PER_YEAR / lookback) - 1;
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
  const initialPolicyRate = run.history[0]!.policyRate;
  const isYoY = run.history.length - 1 >= WEEKS_PER_YEAR;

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
              <th style={TH}>Real income {isYoY ? "(YoY)" : "(ann.)"}</th>
              <th style={TH}>Real consumption {isYoY ? "(YoY)" : "(ann.)"}</th>
              <th style={TH}>Stress</th>
            </tr>
          </thead>
          <tbody>
            {cur.tiers.map((t) => {
              const params = paramsForTier(t.id);
              const realIncomeChange = annualizedTierGrowth(
                run.history,
                t.id,
                (x) => x.incomeIndex,
              );
              const realConsumptionChange = annualizedTierGrowth(
                run.history,
                t.id,
                (x) => x.consumptionIndex,
              );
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
                  <td style={TD}>{pct(t.defaultRate, 2)}</td>
                  <td style={TD}>
                    {realIncomeChange === undefined
                      ? "—"
                      : `${realIncomeChange >= 0 ? "+" : ""}${(realIncomeChange * 100).toFixed(2)}%`}
                  </td>
                  <td style={TD}>
                    {realConsumptionChange === undefined
                      ? "—"
                      : `${realConsumptionChange >= 0 ? "+" : ""}${(realConsumptionChange * 100).toFixed(2)}%`}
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
