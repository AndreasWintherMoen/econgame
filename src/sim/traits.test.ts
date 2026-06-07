import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { stepTiers, type HouseholdContext } from "./households";
import { createCalmInitialState } from "./init";
import { expectedAvgShortRate, inflationRiskPremium, termPremium } from "./markets";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { ChairModifiers } from "./traits";
import {
  CHAIR_TRAITS,
  type ChairTraitId,
  type ChairTraitInstance,
  combineModifiers,
  NEUTRAL_MODIFIERS,
  rollTier,
  rollTraits,
  type Tier,
  TIER_FACTORS,
  tierStars,
  traitById,
} from "./traits";
import type { Decisions, MacroState } from "./types";

const T = (traitId: ChairTraitId, tier: Tier = 2): ChairTraitInstance => ({
  traitId,
  tier,
});
/** Resolved modifiers for a single trait at a tier. */
const M = (traitId: ChairTraitId, tier: Tier = 2): ChairModifiers =>
  combineModifiers([T(traitId, tier)]);

// ---------------------------------------------------------------------------
// Catalog + combine math
// ---------------------------------------------------------------------------

describe("trait catalog", () => {
  it("has 18 traits with unique ids", () => {
    expect(CHAIR_TRAITS.length).toBe(18);
    const ids = CHAIR_TRAITS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every trait sets exactly one valid ChairModifiers effect", () => {
    const neutralKeys = new Set(Object.keys(NEUTRAL_MODIFIERS));
    for (const t of CHAIR_TRAITS) {
      const keys = Object.keys(t.effects);
      expect(keys.length, `${t.id} should set exactly one effect`).toBe(1);
      expect(neutralKeys.has(keys[0]!), `${t.id} effect ${keys[0]} is a real field`).toBe(true);
    }
  });

  it("the field→trait mapping is 1:1 (no two traits touch the same field)", () => {
    const fields = CHAIR_TRAITS.map((t) => Object.keys(t.effects)[0]!);
    expect(new Set(fields).size).toBe(fields.length);
  });

  it("traitById returns the trait or undefined", () => {
    expect(traitById("inflationHawk")?.name).toBe("Inflation Hawk");
    expect(traitById("nonexistent")).toBeUndefined();
  });

  it("combineModifiers with empty array returns neutral", () => {
    expect(combineModifiers([])).toEqual(NEUTRAL_MODIFIERS);
  });

  it("TIER_FACTORS are 0.5 / 1.0 / 2.0 (T3 widened for the game layer)", () => {
    expect(TIER_FACTORS[1]).toBe(0.5);
    expect(TIER_FACTORS[2]).toBe(1.0);
    expect(TIER_FACTORS[3]).toBe(2.0);
  });

  it("tier scales a multiplier's DEVIATION from 1 linearly (T3 = 2× T2)", () => {
    // QE Maestro base 1.4 → T1 1.2, T2 1.4, T3 1.8 (deviation 0.2 / 0.4 / 0.8).
    expect(M("qeMaestro", 1).qeTermPremiumMultiplier).toBeCloseTo(1.2, 8);
    expect(M("qeMaestro", 2).qeTermPremiumMultiplier).toBeCloseTo(1.4, 8);
    expect(M("qeMaestro", 3).qeTermPremiumMultiplier).toBeCloseTo(1.8, 8);
  });

  it("tier scales a reducer toward (and flooring at) 0", () => {
    // Cryptic base 0.6 → T1 0.8, T2 0.6, T3 0.2; floor keeps it ≥ 0, never inverted.
    expect(M("cryptic", 1).surpriseCredScaleMultiplier).toBeCloseTo(0.8, 8);
    expect(M("cryptic", 2).surpriseCredScaleMultiplier).toBeCloseTo(0.6, 8);
    expect(M("cryptic", 3).surpriseCredScaleMultiplier).toBeCloseTo(0.2, 8);
    expect(M("cryptic", 3).surpriseCredScaleMultiplier).toBeGreaterThanOrEqual(0);
  });

  it("tier scales an additive shift linearly (T3 = 2× T2)", () => {
    expect(M("politicallySavvy", 1).reappointmentBaseShift).toBeCloseTo(0.04, 8);
    expect(M("politicallySavvy", 2).reappointmentBaseShift).toBeCloseTo(0.08, 8);
    expect(M("politicallySavvy", 3).reappointmentBaseShift).toBeCloseTo(0.16, 8);
  });

  it("rollTraits produces valid distinct instances", () => {
    const rng = mulberry32(42);
    const picked = rollTraits(rng, 3);
    expect(picked.length).toBe(3);
    expect(new Set(picked.map((p) => p.traitId)).size).toBe(3);
    for (const p of picked) expect(traitById(p.traitId)).toBeDefined();
  });

  it("rollTier returns 1/2/3", () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 50; i++) expect([1, 2, 3]).toContain(rollTier(rng));
  });

  it("tierStars renders filled stars", () => {
    expect(tierStars(1)).toBe("★☆☆");
    expect(tierStars(3)).toBe("★★★");
  });
});

// ---------------------------------------------------------------------------
// Sim-consumption tests — every trait field must actually MOVE the trajectory.
// This is the guard the old system lacked: a field that no sim code reads would
// leave the run byte-identical to neutral and fail here.
// ---------------------------------------------------------------------------

const noShockConfig = {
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

function decisions(overrides: Partial<Decisions> = {}): Decisions {
  return {
    policyRate: DEFAULT_CONFIG.initialPolicyRate,
    discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
    reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
    householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
    fxIntervention: 0,
    ...overrides,
  };
}

/** Final state after running `quarters` under decisions `d` with chair modifiers `m`,
 * same seed for both tracks so any difference is attributable purely to `m`. */
function finalState(
  d: Decisions,
  m: ChairModifiers,
  quarters: number,
  seed = 1,
): MacroState {
  let s = createCalmInitialState(noShockConfig);
  const rng = mulberry32(seed);
  const weeks = quarters * WEEKS_PER_QUARTER;
  for (let i = 0; i < weeks; i++) s = step(s, d, rng, noShockConfig, m).state;
  return s;
}

const differs = (a: number, b: number): boolean => Math.abs(a - b) > 1e-9;
const totalLeverage = (s: MacroState): number =>
  s.sectors.reduce((acc, sec) => acc + sec.leverage, 0);

describe("trait sim-consumption — each field moves the trajectory", () => {
  // 1. credibilityDecayMultiplier (Inflation Hawk): an off-warranted rate erodes
  //    credibility; the hawk's erodes slower → higher final credibility.
  it("Inflation Hawk slows credibility erosion under policy error", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 8);
    const hawk = finalState(d, M("inflationHawk"), 8);
    expect(hawk.credibility).toBeGreaterThan(base.credibility);
  });

  // 2. pathBelievabilityMultiplier (Plain-Spoken): markets price more of a published
  //    path → the expected average short rate sits closer to the path level.
  it("Plain-Spoken makes the market follow a published path more", () => {
    const base = createCalmInitialState(noShockConfig);
    const s = {
      ...base,
      guidance: {
        publishedAtWeek: base.week,
        publishedAtRate: base.policyRate,
        adjustments: [{ atQuarter: 4, delta: 0.02 }],
        revisionCount: 1,
      },
    };
    const neutral = expectedAvgShortRate(s, 120, noShockConfig, NEUTRAL_MODIFIERS);
    const plain = expectedAvgShortRate(s, 120, noShockConfig, M("plainSpoken"));
    expect(differs(neutral, plain)).toBe(true);
    // A hike in the path pulls the expected average UP; more believability → higher.
    expect(plain).toBeGreaterThan(neutral);
  });

  // 3. surpriseCredScaleMultiplier (Cryptic): an un-telegraphed move nicks credibility;
  //    Cryptic nicks less → higher credibility after the surprise.
  it("Cryptic softens the surprise credibility nick", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 1);
    const cryptic = finalState(d, M("cryptic"), 1);
    expect(cryptic.credibility).toBeGreaterThan(base.credibility);
  });

  // 4. creditGrowthMultiplier (Bank-Friendly): warmer baseline credit → more leverage.
  it("Bank-Friendly lifts baseline credit growth", () => {
    const d = decisions();
    const base = finalState(d, NEUTRAL_MODIFIERS, 8);
    const bank = finalState(d, M("bankFriendly"), 8);
    expect(totalLeverage(bank)).toBeGreaterThan(totalLeverage(base));
  });

  // 5. qeTermPremiumMultiplier (QE Maestro): stronger term-premium compression.
  it("QE Maestro compresses the term premium harder", () => {
    const excess = noShockConfig.cbBalanceSheetNeutral + 100;
    const neutral = termPremium(120, excess, 0, noShockConfig, 1);
    const qe = termPremium(120, excess, 0, noShockConfig, M("qeMaestro").qeTermPremiumMultiplier);
    expect(qe).toBeLessThan(neutral);
  });

  // 6. ltvEffectMultiplier (Housing Specialist): a tighter LTV cap bites harder.
  it("Housing Specialist makes an LTV cap bite harder", () => {
    const d = decisions({ housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap - 0.1 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 8);
    const spec = finalState(d, M("housingSpecialist"), 8);
    const housing = (s: MacroState) => s.sectors.find((x) => x.id === "housing")!.leverage;
    expect(differs(housing(base), housing(spec))).toBe(true);
  });

  // 7. fxInterventionMultiplier (FX Hawk): a given intervention moves FX more.
  it("FX Hawk amplifies FX intervention", () => {
    const d = decisions({ fxIntervention: 5 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 4);
    const fx = finalState(d, M("fxHawk"), 4);
    expect(differs(base.fxIndex, fx.fxIndex)).toBe(true);
  });

  // 8. inflationRiskPremiumMultiplier (Independent): markets demand less premium.
  it("Independent lowers the inflation-risk premium", () => {
    const neutral = inflationRiskPremium(0.5, 0.02, 0.02, 120, noShockConfig, 1);
    const indep = inflationRiskPremium(
      0.5,
      0.02,
      0.02,
      120,
      noShockConfig,
      M("independent").inflationRiskPremiumMultiplier,
    );
    expect(neutral).toBeGreaterThan(0);
    expect(indep).toBeLessThan(neutral);
  });

  // 9. reappointmentBaseShift (Politically Savvy) — its consumer (the confirmation
  //    vote) lands in election.ts (Phase 2). Here we assert the modifier resolves; the
  //    vote-probability consumption is covered by election.test.ts.
  it("Politically Savvy resolves a positive per-ballot shift", () => {
    expect(M("politicallySavvy").reappointmentBaseShift).toBeGreaterThan(0);
  });

  // 10. fiscalStabilizerMultiplier (Dual-Mandate Dove): deeper downturn cushion →
  //     shallower recession (less negative output gap) under a tight stance.
  it("Dual-Mandate Dove cushions a downturn", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.05 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 12);
    const dove = finalState(d, M("dualMandateDove"), 12);
    expect(base.outputGap).toBeLessThan(0); // scenario really is a downturn
    expect(dove.outputGap).toBeGreaterThan(base.outputGap);
  });

  // 11. capitalBufferCushionMultiplier (Capital Architect): a built buffer damps the
  //     micro-distress → systemic-stress inflow harder → lower financial stress.
  it("Capital Architect cushions financial stress when a buffer is built", () => {
    const d = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.06,
      capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin + 0.06,
    });
    const base = finalState(d, NEUTRAL_MODIFIERS, 20);
    const arch = finalState(d, M("capitalArchitect"), 20);
    expect(base.financialStress).toBeGreaterThan(0); // scenario generates stress
    expect(arch.financialStress).toBeLessThan(base.financialStress);
  });

  // 12. isDiscountSpreadSensitivityMultiplier (Lender of Last Resort): a non-default
  //     discount spread transmits more strongly → different trajectory.
  it("Lender of Last Resort changes discount-window transmission", () => {
    const d = decisions({ discountSpread: DEFAULT_CONFIG.defaultDiscountSpread + 0.02 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 6);
    const lolr = finalState(d, M("lenderOfLastResort"), 6);
    expect(differs(base.outputGap, lolr.outputGap)).toBe(true);
  });

  // 13. reservesDampeningMultiplier (Reserve-Requirement Hand): an off-structural
  //     reserve ratio transmits more strongly → different trajectory.
  it("Reserve-Requirement Hand strengthens reserve-ratio transmission", () => {
    const d = decisions({
      reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices + 0.05,
    });
    const base = finalState(d, NEUTRAL_MODIFIERS, 6);
    const rrh = finalState(d, M("reserveRequirementHand"), 6);
    expect(differs(base.outputGap, rrh.outputGap)).toBe(true);
  });

  // 14. creditProcyclicalityMultiplier (Bubble-Hunter): damps the credit accelerator
  //     when sectors have gaps → different leverage than neutral.
  it("Bubble-Hunter damps the credit accelerator", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 8);
    const hunter = finalState(d, M("bubbleHunter"), 8);
    expect(differs(totalLeverage(base), totalLeverage(hunter))).toBe(true);
  });

  // 15. policyShockStressMultiplier (Steady Hand): a surprise move spikes less stress.
  it("Steady Hand reduces the policy-shock stress pulse", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 1);
    const steady = finalState(d, M("steadyHand"), 1);
    expect(base.financialStress).toBeGreaterThan(0);
    expect(steady.financialStress).toBeLessThan(base.financialStress);
  });

  // 16. pcExpectationsCredibilityMultiplier (Expectations Anchor): credibility anchors
  //     pricing more → inflation trajectory differs under a deviation-inducing stance.
  it("Expectations Anchor changes Phillips-curve anchoring", () => {
    const d = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04 });
    const base = finalState(d, NEUTRAL_MODIFIERS, 12);
    const anchor = finalState(d, M("expectationsAnchor"), 12);
    expect(differs(base.inflation, anchor.inflation)).toBe(true);
  });

  // 17. dtiGateBandMultiplier (Household-Debt Sentinel): widens the gate band, so the
  //     DTI cap throttles build-up harder near the cap.
  it("Household-Debt Sentinel throttles DTI build-up harder", () => {
    const base = createCalmInitialState(noShockConfig);
    const maxDti = Math.max(...base.tiers.map((t) => t.debtToIncome));
    const ctx: HouseholdContext = {
      policyRate: noShockConfig.initialPolicyRate,
      aggregateOutputGap: 0,
      trendWeeklyGrowth: 0,
      initialPolicyRate: noShockConfig.initialPolicyRate,
      housingLeverageDeviation: 0,
      housingCreditNet: 0.02, // a positive build-up impulse
      equityGap: 0,
      dtiCap: maxDti + 0.1, // cap just above the most-levered tier → gate binds
    };
    const sumDti = (ts: ReturnType<typeof stepTiers>) =>
      ts.reduce((acc, t) => acc + t.debtToIncome, 0);
    const neutral = sumDti(stepTiers(base.tiers, ctx, noShockConfig, NEUTRAL_MODIFIERS));
    const sentinel = sumDti(stepTiers(base.tiers, ctx, noShockConfig, M("householdDebtSentinel")));
    expect(sentinel).toBeLessThan(neutral);
  });

  // 18. recessionDefaultMultiplier (Forbearance): fewer household defaults in a slump.
  it("Forbearance lowers household defaults in a downturn", () => {
    const base = createCalmInitialState(noShockConfig);
    const ctx: HouseholdContext = {
      policyRate: noShockConfig.initialPolicyRate,
      aggregateOutputGap: -0.05, // recession → cycleStress > 0
      trendWeeklyGrowth: 0,
      initialPolicyRate: noShockConfig.initialPolicyRate,
      housingLeverageDeviation: 0,
      housingCreditNet: 0,
      equityGap: 0,
      dtiCap: 5, // far above any tier → DTI gate inert here
    };
    const sumDefault = (ts: ReturnType<typeof stepTiers>) =>
      ts.reduce((acc, t) => acc + t.defaultRate, 0);
    const neutral = sumDefault(stepTiers(base.tiers, ctx, noShockConfig, NEUTRAL_MODIFIERS));
    const forb = sumDefault(stepTiers(base.tiers, ctx, noShockConfig, M("forbearance")));
    expect(forb).toBeLessThan(neutral);
  });
});
