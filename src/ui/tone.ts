// Visual tone helpers — map a stat value to a "good / neutral / bad" tone
// so KPIs can be colored at a glance.

export type Tone = "good" | "neutral" | "bad";

export const TONE_COLOR: Record<Tone, string> = {
  good: "#7ee787",
  neutral: "var(--text)",
  bad: "#ff8080",
};

/** Inflation deviation from target. */
export function inflationTone(inflation: number, target: number): Tone {
  const dev = Math.abs(inflation - target);
  if (dev < 0.005) return "good"; // within 50 bp of target
  if (dev < 0.02) return "neutral"; // within 2 pp
  return "bad";
}

/** Unemployment vs. natural rate. Symmetric — overheating hurts too. */
export function unemploymentTone(u: number, natural: number): Tone {
  const dev = Math.abs(u - natural);
  if (dev < 0.005) return "good";
  if (dev < 0.02) return "neutral";
  return "bad";
}

/** YoY real GDP growth (an annual rate, so the bands are the same as for any
 * annualized growth figure). */
export function gdpGrowthTone(growth: number): Tone {
  if (growth < 0) return "bad"; // contraction
  if (growth < 0.01) return "neutral"; // anemic
  if (growth > 0.05) return "neutral"; // possibly overheating
  return "good"; // healthy 1–5%
}

/** Output gap symmetry: 0% best, large absolute = bad. */
export function outputGapTone(gap: number): Tone {
  const abs = Math.abs(gap);
  if (abs < 0.005) return "good";
  if (abs < 0.02) return "neutral";
  return "bad";
}

/** Equity index relative to baseline 100. */
export function equityTone(idx: number): Tone {
  if (idx < 80) return "bad";
  if (idx > 110) return "good";
  return "neutral";
}

/** Annualized stock-market return judged against the risk-free (10y nominal) rate.
 * Healthy equities clear the long yield by an equity risk premium of ~2–12 pp;
 * below the long yield is worse than bonds, above 12 pp signals bubble risk. */
export function equityGrowthTone(
  annualizedGrowth: number,
  riskFreeRate: number,
): Tone {
  const premium = annualizedGrowth - riskFreeRate;
  if (premium < 0) return "bad";
  if (premium < 0.02) return "neutral";
  if (premium > 0.12) return "neutral";
  return "good";
}

/** Credibility 0..1. */
export function credibilityTone(cred: number): Tone {
  if (cred < 0.5) return "bad";
  if (cred > 0.75) return "good";
  return "neutral";
}
