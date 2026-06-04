import { describe, expect, it } from "vitest";
import { mulberry32 } from "./rng";
import {
  CHAIR_TRAITS,
  type ChairTraitId,
  type ChairTraitInstance,
  combineModifiers,
  NEUTRAL_MODIFIERS,
  rollTraits,
  type Tier,
  TIER_FACTORS,
  tierStars,
  traitById,
} from "./traits";

const T = (traitId: ChairTraitId, tier: Tier = 2): ChairTraitInstance => ({
  traitId,
  tier,
});

describe("trait catalog", () => {
  it("every trait id is unique", () => {
    const ids = CHAIR_TRAITS.map((t) => t.id);
    const set = new Set(ids);
    expect(set.size).toBe(ids.length);
  });

  it("traitById returns the trait or undefined", () => {
    expect(traitById("inflationHawk")?.name).toBe("Inflation Hawk");
    expect(traitById("nonexistent")).toBeUndefined();
  });

  it("combineModifiers with empty array returns neutral", () => {
    expect(combineModifiers([])).toEqual(NEUTRAL_MODIFIERS);
  });

  it("Inflation Hawk slows credibility decay and bumps starting credibility", () => {
    const m = combineModifiers([T("inflationHawk", 2)]);
    expect(m.credibilityDecayMultiplier).toBeLessThan(1);
    expect(m.initialCredibilityBonus).toBeGreaterThan(0);
    expect(m.guidanceMissPenaltyMultiplier).toBeGreaterThan(1);
  });

  it("Cryptic dampens forward-guidance pricing and softens miss penalty", () => {
    const m = combineModifiers([T("cryptic", 2)]);
    expect(m.forwardGuidanceWeight).toBeLessThan(1);
    expect(m.guidanceMissPenaltyMultiplier).toBeLessThan(1);
  });

  it("Politically Savvy raises reappointment shift but speeds credibility decay", () => {
    const m = combineModifiers([T("politicallySavvy", 2)]);
    expect(m.reappointmentBaseShift).toBeGreaterThan(0);
    expect(m.credibilityDecayMultiplier).toBeGreaterThan(1);
  });

  it("tier 3 amplifies effects vs tier 2 (Inflation Hawk)", () => {
    const t2 = combineModifiers([T("inflationHawk", 2)]);
    const t3 = combineModifiers([T("inflationHawk", 3)]);
    // +10pp at tier 2 → +15pp at tier 3
    expect(t3.initialCredibilityBonus).toBeGreaterThan(t2.initialCredibilityBonus);
    // 0.6 multiplier at tier 2 → smaller multiplier at tier 3 (more reduction)
    expect(t3.credibilityDecayMultiplier).toBeLessThan(t2.credibilityDecayMultiplier);
    // miss penalty 1.5× at tier 2 → larger at tier 3
    expect(t3.guidanceMissPenaltyMultiplier).toBeGreaterThan(t2.guidanceMissPenaltyMultiplier);
  });

  it("tier 1 attenuates effects vs tier 2 (Inflation Hawk)", () => {
    const t1 = combineModifiers([T("inflationHawk", 1)]);
    const t2 = combineModifiers([T("inflationHawk", 2)]);
    expect(t1.initialCredibilityBonus).toBeLessThan(t2.initialCredibilityBonus);
    // Less reduction in decay at tier 1 → multiplier closer to 1
    expect(t1.credibilityDecayMultiplier).toBeGreaterThan(t2.credibilityDecayMultiplier);
    expect(t1.guidanceMissPenaltyMultiplier).toBeLessThan(t2.guidanceMissPenaltyMultiplier);
  });

  it("tier 2 == base values exactly", () => {
    const m = combineModifiers([T("inflationHawk", 2)]);
    expect(m.initialCredibilityBonus).toBeCloseTo(0.10, 8);
    expect(m.credibilityDecayMultiplier).toBeCloseTo(0.6, 8);
    expect(m.guidanceMissPenaltyMultiplier).toBeCloseTo(1.5, 8);
  });

  it("TIER_FACTORS scale linearly: 0.5 / 1.0 / 1.5", () => {
    expect(TIER_FACTORS[1]).toBe(0.5);
    expect(TIER_FACTORS[2]).toBe(1.0);
    expect(TIER_FACTORS[3]).toBe(1.5);
  });

  it("rollTraits produces valid instances", () => {
    const rng = mulberry32(42);
    const picked = rollTraits(rng, 1);
    expect(picked.length).toBe(1);
    expect(traitById(picked[0]!.traitId)).toBeDefined();
    expect([1, 2, 3]).toContain(picked[0]!.tier);
  });

  it("tierStars renders the right number of filled stars", () => {
    expect(tierStars(1)).toBe("★☆☆");
    expect(tierStars(2)).toBe("★★☆");
    expect(tierStars(3)).toBe("★★★");
  });
});
