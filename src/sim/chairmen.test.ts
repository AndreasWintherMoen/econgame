import { describe, expect, it } from "vitest";
import {
  applyTermEnd,
  computeChairmanStats,
  reappointmentProbability,
  type ChairmanRecord,
} from "./chairmen";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import type { Decisions, MacroState } from "./types";

function decisions(overrides: Partial<Decisions> = {}): Decisions {
  return {
    policyRate: DEFAULT_CONFIG.initialPolicyRate,
    discountRate: DEFAULT_CONFIG.initialDiscountRate,
    reserveRatio: DEFAULT_CONFIG.initialReserveRatio,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
    fxIntervention: 0,
    ...overrides,
  };
}

function buildHistoryAt(quarters: number, d: Decisions, seed: number): MacroState[] {
  let s = createCalmInitialState();
  const rng = mulberry32(seed);
  const history: MacroState[] = [s];
  for (let i = 0; i < quarters; i++) {
    s = step(s, d, rng).state;
    history.push(s);
  }
  return history;
}

const initialChair: ChairmanRecord = {
  name: "Mira Holt",
  startQuarter: 0,
  endQuarter: null,
  termsServed: 1,
  traits: [],
};

describe("chairman reappointment", () => {
  it("higher credibility increases reappointment probability", () => {
    const lowCred = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0,
        avgOutputGap: 0,
        finalCredibility: 0.3,
      },
      DEFAULT_CONFIG,
    );
    const highCred = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0,
        avgOutputGap: 0,
        finalCredibility: 0.95,
      },
      DEFAULT_CONFIG,
    );
    expect(highCred).toBeGreaterThan(lowCred);
  });

  it("large inflation deviation lowers reappointment probability", () => {
    const onTarget = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0,
        avgOutputGap: 0,
        finalCredibility: 0.85,
      },
      DEFAULT_CONFIG,
    );
    const blewIt = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0.04,
        avgOutputGap: 0,
        finalCredibility: 0.85,
      },
      DEFAULT_CONFIG,
    );
    expect(onTarget).toBeGreaterThan(blewIt);
  });

  it("deep output gap recession penalises", () => {
    const calm = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0,
        avgOutputGap: 0,
        finalCredibility: 0.85,
      },
      DEFAULT_CONFIG,
    );
    const recession = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0,
        avgOutputGap: -0.04,
        finalCredibility: 0.85,
      },
      DEFAULT_CONFIG,
    );
    expect(calm).toBeGreaterThan(recession);
  });

  it("computeChairmanStats averages over the chair's tenure window", () => {
    const history = buildHistoryAt(20, decisions(), 1);
    const stats = computeChairmanStats(initialChair, history, 20);
    expect(stats.quartersServed).toBe(21);
    expect(stats.finalCredibility).toBeGreaterThan(0);
    expect(stats.avgInflationDev).toBeGreaterThan(-0.05);
    expect(stats.avgInflationDev).toBeLessThan(0.05);
  });

  it("applyTermEnd is a no-op before the term-end quarter", () => {
    const history = buildHistoryAt(10, decisions(), 1);
    const result = applyTermEnd(
      [initialChair],
      history,
      10,
      mulberry32(1),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it("applyTermEnd produces a transition outcome at term-end", () => {
    const history = buildHistoryAt(20, decisions(), 1);
    const result = applyTermEnd(
      [initialChair],
      history,
      20,
      mulberry32(1),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.event).toMatch(/Mira Holt/);
    // Either reappointed (1 chair, termsServed bumped) or replaced (2 chairs).
    expect([1, 2]).toContain(result.chairmen.length);
  });

  it("a chair with terrible synthetic stats has a low reappointment probability", () => {
    const p = reappointmentProbability(
      {
        quartersServed: 20,
        avgInflationDev: 0.05, // 5 pp average miss
        avgOutputGap: -0.05, // sustained -5% gap
        finalCredibility: 0.20,
      },
      DEFAULT_CONFIG,
    );
    expect(p).toBeLessThan(0.20);
  });
});
