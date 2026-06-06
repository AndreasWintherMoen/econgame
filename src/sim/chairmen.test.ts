import { describe, expect, it } from "vitest";
import {
  applyTermEnd,
  computeChairmanStats,
  newChairCredibilityRecovery,
  reappointmentProbability,
  type ChairmanRecord,
} from "./chairmen";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { Decisions, MacroState } from "./types";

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

function buildHistoryQuarters(
  quarters: number,
  d: Decisions,
  seed: number,
): MacroState[] {
  let s = createCalmInitialState();
  const rng = mulberry32(seed);
  const history: MacroState[] = [s];
  const totalWeeks = quarters * WEEKS_PER_QUARTER;
  for (let i = 0; i < totalWeeks; i++) {
    s = step(s, d, rng).state;
    history.push(s);
  }
  return history;
}

const initialChair: ChairmanRecord = {
  name: "Mira Holt",
  startWeek: 0,
  endWeek: null,
  termsServed: 1,
  traits: [],
};

describe("chairman reappointment", () => {
  it("higher credibility increases reappointment probability", () => {
    const lowCred = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.3,
      },
      1,
      DEFAULT_CONFIG,
    );
    const highCred = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.95,
      },
      1,
      DEFAULT_CONFIG,
    );
    expect(highCred).toBeGreaterThan(lowCred);
  });

  it("large inflation deviation lowers reappointment probability", () => {
    const onTarget = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    const blewIt = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0.04,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    expect(onTarget).toBeGreaterThan(blewIt);
  });

  it("deep output gap recession penalises", () => {
    const calm = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    const recession = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: -0.04,
        avgFinancialStress: 0,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    expect(calm).toBeGreaterThan(recession);
  });

  it("computeChairmanStats averages over the chair's tenure window", () => {
    const history = buildHistoryQuarters(20, decisions(), 1);
    const lastWeek = history[history.length - 1]!.week;
    const stats = computeChairmanStats(initialChair, history, lastWeek);
    expect(stats.weeksServed).toBe(20 * WEEKS_PER_QUARTER + 1);
    expect(stats.finalCredibility).toBeGreaterThan(0);
    expect(stats.avgInflationDev).toBeGreaterThan(-0.05);
    expect(stats.avgInflationDev).toBeLessThan(0.05);
  });

  it("applyTermEnd is a no-op before the term-end week", () => {
    const history = buildHistoryQuarters(10, decisions(), 1);
    const lastWeek = history[history.length - 1]!.week;
    const result = applyTermEnd(
      [initialChair],
      history,
      lastWeek,
      mulberry32(1),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it("applyTermEnd produces a transition outcome at term-end", () => {
    const history = buildHistoryQuarters(20, decisions(), 1);
    const lastWeek = history[history.length - 1]!.week;
    const result = applyTermEnd(
      [initialChair],
      history,
      lastWeek,
      mulberry32(1),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.event).toMatch(/Mira Holt/);
    expect([1, 2]).toContain(result.chairmen.length);
  });

  it("a chair with terrible synthetic stats has a low reappointment probability", () => {
    const p = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0.05,
        avgOutputGap: -0.05,
        avgFinancialStress: 0,
        finalCredibility: 0.20,
      },
      1,
      DEFAULT_CONFIG,
    );
    expect(p).toBeLessThan(0.20);
  });

  it("high average financial stress lowers reappointment probability", () => {
    const calm = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    const stressed = reappointmentProbability(
      {
        weeksServed: 20 * WEEKS_PER_QUARTER,
        avgInflationDev: 0,
        avgOutputGap: 0,
        avgFinancialStress: 0.5,
        finalCredibility: 0.85,
      },
      1,
      DEFAULT_CONFIG,
    );
    expect(calm).toBeGreaterThan(stressed);
    expect(calm - stressed).toBeCloseTo(
      0.5 * DEFAULT_CONFIG.reappointmentStressPenalty,
      6,
    );
  });

  it("longer-tenured chairs face lower reappointment probability", () => {
    const stats = {
      weeksServed: 20 * WEEKS_PER_QUARTER,
      avgInflationDev: 0,
      avgOutputGap: 0,
      avgFinancialStress: 0,
      finalCredibility: 0.85,
    };
    const firstReappt = reappointmentProbability(stats, 1, DEFAULT_CONFIG);
    const fourthReappt = reappointmentProbability(stats, 4, DEFAULT_CONFIG);
    expect(firstReappt).toBeGreaterThan(fourthReappt);
    expect(firstReappt - fourthReappt).toBeCloseTo(
      3 * DEFAULT_CONFIG.reappointmentTenureDecay,
      6,
    );
  });
});

describe("new-chair fresh-start credibility recovery", () => {
  const { newChairCredBaseline: base } = DEFAULT_CONFIG;

  it("recovers a discredited bank PARTWAY toward the baseline (not a reset)", () => {
    const bump = newChairCredibilityRecovery(0.2, DEFAULT_CONFIG);
    expect(bump).toBeGreaterThan(0); // a new face earns some benefit-of-the-doubt
    expect(0.2 + bump).toBeLessThan(base); // …but only partway — never reaches the baseline
  });

  it("does NOT change a bank already above the baseline (asymmetric — only pulls up)", () => {
    expect(newChairCredibilityRecovery(0.8, DEFAULT_CONFIG)).toBe(0);
    expect(newChairCredibilityRecovery(base, DEFAULT_CONFIG)).toBe(0);
  });

  it("the lower the inherited credibility, the bigger the lift", () => {
    expect(newChairCredibilityRecovery(0.2, DEFAULT_CONFIG)).toBeGreaterThan(
      newChairCredibilityRecovery(0.5, DEFAULT_CONFIG),
    );
  });
});
