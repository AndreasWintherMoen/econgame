// THROWAWAY diagnostic: hold an extreme policy rate for 10y from a calm start and watch
// whether the economy runs away (realistic) or self-stabilizes toward target (suspected
// over-anchoring). Deterministic — all shocks/events OFF — so this is PURE policy
// transmission, no random events. Run:
//   npx vitest run src/sim/extreme-policy.measure.test.ts --reporter=verbose
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32, type RNG } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { Decisions, MacroState } from "./types";

const DET: SimConfig = {
  ...DEFAULT_CONFIG,
  demandShockSigma: 0,
  supplyShockSigma: 0,
  equityNoiseSigma: 0,
  tpShockSigma: 0,
  levelShockSigma: 0,
  sectorShockMultiplier: 0,
  commodityShockSigma: 0,
  commodityCycleSigma: 0,
  commodityWorldDemandGain: 0,
  peerInitGapSigma: 0,
  peerInitInflationSigma: 0,
  peerInitFxSigma: 0,
  peerInitSizeSigma: 0,
  eventTriggerMultiplier: 0,
};

function decisions(rate: number): Decisions {
  return {
    policyRate: rate,
    discountSpread: DET.defaultDiscountSpread,
    reserveRatio: DET.structuralReserveRatio.advancedServices,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DET.defaultHousingLtvCap,
    capitalRatioMin: DET.defaultCapitalRatioMin,
    householdDtiCap: DET.defaultHouseholdDtiCap,
    fxIntervention: 0,
  };
}

function runQuarter(s: MacroState, d: Decisions, rng: RNG, cfg: SimConfig): MacroState {
  let cur = s;
  for (let w = 0; w < WEEKS_PER_QUARTER; w++) cur = step(cur, d, rng, cfg).state;
  return cur;
}

const p = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const sg = (v: number, d = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;

function holdRate(
  rate: number,
  quarters: number,
  cfg: SimConfig = DET,
  label = "",
): MacroState {
  let s = createCalmInitialState(cfg, mulberry32(1));
  const rng = mulberry32(7);
  console.log(
    `\n━━━ Hold policy rate ${p(rate)} for ${quarters / 4}y${label ? " — " + label : ""} (neutral nominal ≈ ${p(cfg.neutralRealRate + cfg.initialInflationTarget)}) ━━━`,
  );
  console.log("  yr | inflation |  gap   | cred | finStress | inflExp | breakeven | equity");
  let peakInfl = 0,
    troughInfl = 0,
    peakGap = 0,
    troughGap = 0;
  for (let q = 0; q < quarters; q++) {
    s = runQuarter(s, decisions(rate), rng, cfg);
    peakInfl = Math.max(peakInfl, s.inflation);
    troughInfl = Math.min(troughInfl, s.inflation);
    peakGap = Math.max(peakGap, s.outputGap);
    troughGap = Math.min(troughGap, s.outputGap);
    if ((q + 1) % 4 === 0) {
      console.log(
        `  ${String((q + 1) / 4).padStart(2)} | ${sg(s.inflation).padStart(8)} | ${sg(s.outputGap).padStart(6)} | ${p(s.credibility, 0).padStart(4)} | ${s.financialStress.toFixed(2).padStart(8)} | ${sg(s.inflationExpected).padStart(6)} | ${sg(s.markets.breakeven).padStart(7)} | ${s.markets.equityIndex.toFixed(0).padStart(5)}`,
      );
    }
  }
  console.log(
    `  range: inflation [${sg(troughInfl)}, ${sg(peakInfl)}] · gap [${sg(troughGap)}, ${sg(peakGap)}] · final cred ${p(s.credibility, 0)}`,
  );
  return s;
}

/** Coherence guard: the sim must stay FINITE and inside its soft-limiter envelope no matter
 * how extreme the policy — "brutal, not broken". (These bounds are the anti-NaN limiters we
 * KEEP; the difficulty rework should make extremes hurt more, never produce NaN/Infinity.) */
function expectCoherent(s: MacroState): void {
  expect(Number.isFinite(s.inflation)).toBe(true);
  expect(Number.isFinite(s.outputGap)).toBe(true);
  expect(Number.isFinite(s.credibility)).toBe(true);
  expect(s.inflation).toBeLessThanOrEqual(0.6); // sector/aggregate inflation soft-clamp
  expect(s.inflation).toBeGreaterThanOrEqual(-0.6);
  expect(Math.abs(s.outputGap)).toBeLessThanOrEqual(0.6); // gap soft-clamp
  expect(s.credibility).toBeGreaterThanOrEqual(0);
  expect(s.credibility).toBeLessThanOrEqual(1);
}

describe("extreme-policy diagnostic (deliberate breaking)", () => {
  it("0% for 10y — should OVERHEAT (deeply stimulative)", () => {
    expectCoherent(holdRate(0, 40));
  });
  it("7% for 10y — should CRASH/DEFLATE (deeply restrictive)", () => {
    expectCoherent(holdRate(0.07, 40));
  });

  // COUNTERFACTUAL: same 0% hold, but with the expectations anchor LOOSENED — low floor
  // + fast credibility decay, so expectations can de-anchor. If inflation now runs away,
  // the anchor (not the transmission or the hard 25-60% clamps) is the binding guardrail.
  const LOOSE: SimConfig = {
    ...DET,
    expectationsAnchorFloor: 0.1, // was 0.45 — let expectations track realized
    credibilityDeviationScale: 60, // was 15 — credibility craters faster on deviation
  };
  it("0% for 10y, anchor LOOSENED — does inflation run away?", () => {
    expectCoherent(holdRate(0, 40, LOOSE, "anchor loosened (floor 0.1, fast cred decay)"));
  });
});
