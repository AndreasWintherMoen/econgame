import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import {
  carryForwardAdjustments,
  computeMarkets,
  inflationRiskPremium,
  longTermNominalRate,
  pathLevelAt,
} from "./markets";
import { WEEKS_PER_QUARTER } from "./time";
import type { MacroState, RatePath, RatePathAdjustment } from "./types";

const base = createCalmInitialState(); // policyRate = initialPolicyRate, gap 0, week 0

// Attach a fresh published schedule (publishedAtWeek = now ⇒ all moves still ahead).
function withAdj(
  s: MacroState,
  adjustments: RatePathAdjustment[],
): MacroState {
  return {
    ...s,
    guidance: {
      publishedAtWeek: s.week,
      publishedAtRate: s.policyRate,
      adjustments,
      revisionCount: 1,
    },
  };
}

describe("curve-follows-path engine (adjustments / step model)", () => {
  it("a scheduled cut lowers long rates vs an empty schedule", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const easing = longTermNominalRate(
      withAdj(base, [
        { atQuarter: 4, delta: -0.02 },
        { atQuarter: 8, delta: -0.02 },
      ]),
      DEFAULT_CONFIG,
      60,
    );
    expect(easing).toBeLessThan(flat);
  });

  it("a scheduled hike raises long rates (uncapped — cooling is safe)", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const tightening = longTermNominalRate(
      withAdj(base, [
        { atQuarter: 4, delta: 0.025 },
        { atQuarter: 8, delta: 0.025 },
      ]),
      DEFAULT_CONFIG,
      60,
    );
    expect(tightening).toBeGreaterThan(flat);
  });

  it("timing matters: a SOONER cut lowers the 2y more than a later one", () => {
    const soon = longTermNominalRate(
      withAdj(base, [{ atQuarter: 2, delta: -0.02 }]),
      DEFAULT_CONFIG,
      24,
    );
    const later = longTermNominalRate(
      withAdj(base, [{ atQuarter: 7, delta: -0.02 }]),
      DEFAULT_CONFIG,
      24,
    );
    expect(soon).toBeLessThan(later);
  });

  it("the easing pull is hard-capped (no long-rate remote control)", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 120);
    const extreme = longTermNominalRate(
      withAdj(base, [{ atQuarter: 4, delta: -0.1 }]),
      DEFAULT_CONFIG,
      120,
    );
    expect(flat - extreme).toBeLessThanOrEqual(DEFAULT_CONFIG.pathMaxEasingPull + 1e-9);
  });

  it("easing transmission attenuates in a deep slump (spiral guard)", () => {
    const adj: RatePathAdjustment[] = [{ atQuarter: 4, delta: -0.02 }];
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const healthy = longTermNominalRate(
      withAdj({ ...base, outputGap: 0 }, adj),
      DEFAULT_CONFIG,
      60,
    );
    const slump = longTermNominalRate(
      withAdj({ ...base, outputGap: -0.08 }, adj),
      DEFAULT_CONFIG,
      60,
    );
    expect(flat - healthy).toBeGreaterThan(0.001);
    expect(flat - slump).toBeLessThan(flat - healthy);
  });

  it("pathLevelAt is a step: holds the rate, then jumps at the scheduled quarter", () => {
    const s = withAdj(base, [{ atQuarter: 4, delta: 0.01 }]); // +100bp at 1y
    const r = base.policyRate;
    expect(pathLevelAt(s, 6)).toBeCloseTo(r); // before the move
    expect(pathLevelAt(s, 11)).toBeCloseTo(r); // still before (move is at 12mo)
    expect(pathLevelAt(s, 12)).toBeCloseTo(r + 0.01); // the move lands
    expect(pathLevelAt(s, 36)).toBeCloseTo(r + 0.01); // holds after
  });
});

describe("carryForwardAdjustments (annual roll-forward of the path)", () => {
  const path: RatePath = {
    publishedAtWeek: 0,
    publishedAtRate: base.policyRate,
    adjustments: [
      { atQuarter: 2, delta: 0.01 }, // lands 2q after publish
      { atQuarter: 6, delta: 0.0075 },
      { atQuarter: 12, delta: -0.005 },
    ],
    revisionCount: 1,
  };

  it("re-anchors still-future moves to now and drops reached ones", () => {
    // 4 quarters on: the atQuarter-2 move has landed; 6 and 12 remain, now 2 and 8
    // quarters ahead.
    expect(carryForwardAdjustments(path, 4 * WEEKS_PER_QUARTER)).toEqual([
      { atQuarter: 2, delta: 0.0075 },
      { atQuarter: 8, delta: -0.005 },
    ]);
  });

  it("drops a move landing exactly in the current quarter", () => {
    // 6 quarters on: the atQuarter-6 move is 'now' (quartersAhead 0) → gone; only the
    // atQuarter-12 move survives, 6 quarters ahead.
    expect(carryForwardAdjustments(path, 6 * WEEKS_PER_QUARTER)).toEqual([
      { atQuarter: 6, delta: -0.005 },
    ]);
  });

  it("is empty once the whole schedule is in the past", () => {
    expect(carryForwardAdjustments(path, 20 * WEEKS_PER_QUARTER)).toEqual([]);
  });

  it("re-publishing the carried path implies the same levels as keeping the original", () => {
    // The equivalence the UX relies on: rolling forward then re-publishing must not
    // move the implied curve. Rebuilds from the actual current rate, so it holds even
    // if the player deviated (here the rate sits away from any path-implied level).
    const week = 4 * WEEKS_PER_QUARTER;
    const rate = 0.03;
    const orig: MacroState = { ...base, policyRate: rate, week, guidance: path };
    const rolled: MacroState = {
      ...base,
      policyRate: rate,
      week,
      guidance: {
        publishedAtWeek: week,
        publishedAtRate: rate,
        adjustments: carryForwardAdjustments(path, week),
        revisionCount: 2,
      },
    };
    for (let m = 0; m <= 60; m += 1) {
      expect(pathLevelAt(rolled, m)).toBeCloseTo(pathLevelAt(orig, m));
    }
  });
});

describe("inflation risk premium (Strand C: credibility → long yields)", () => {
  const cfg = DEFAULT_CONFIG;
  const T = cfg.initialInflationTarget;
  const irp = (cred: number, infl: number, months = 120) =>
    inflationRiskPremium(cred, infl, T, months, cfg);

  it("is zero while credibility is at/above the reference (no steady-state shift)", () => {
    expect(irp(cfg.inflationRiskPremiumCredRef, T)).toBe(0);
    expect(irp(0.95, T)).toBe(0);
  });

  it("widens as credibility falls below the reference", () => {
    expect(irp(0.5, T)).toBeGreaterThan(0);
    expect(irp(0.2, T)).toBeGreaterThan(irp(0.5, T)); // lower credibility ⇒ bigger premium
  });

  it("VANISHES in a deflation even at rock-bottom credibility (spiral guard)", () => {
    expect(irp(0.0, -0.01)).toBe(0); // expected deflation ⇒ no upside-inflation premium
    expect(irp(0.0, 0)).toBe(0);
  });

  it("scales with tenor", () => {
    expect(irp(0.5, T, 120)).toBeGreaterThan(irp(0.5, T, 24));
  });

  it("makes long yields rise as credibility erodes (inflation at target)", () => {
    const at = { ...base, inflation: T, inflationExpected: T };
    const credible = longTermNominalRate({ ...at, credibility: 0.95 }, cfg, 120);
    const shaky = longTermNominalRate({ ...at, credibility: 0.3 }, cfg, 120);
    expect(shaky).toBeGreaterThan(credible);
  });

  it("leaves long yields credibility-INVARIANT in a deflation (spiral guard)", () => {
    const dfl = { ...base, inflation: -0.01, inflationExpected: -0.01 };
    const credible = longTermNominalRate({ ...dfl, credibility: 0.95 }, cfg, 120);
    const shaky = longTermNominalRate({ ...dfl, credibility: 0.3 }, cfg, 120);
    expect(shaky).toBeCloseTo(credible, 10); // IRP gated off ⇒ credibility can't move yields
  });
});

describe("breakeven (market-implied inflation) — Strand C", () => {
  const cfg = DEFAULT_CONFIG;
  const T = cfg.initialInflationTarget;
  // computeMarkets is deterministic for the breakeven (no rng), so null rng/prevState is fine.
  const bk = (over: Partial<MacroState>) =>
    computeMarkets({ ...base, ...over }, base.markets, null, null, cfg).breakeven;

  it("hugs target when credible and inflation is on target", () => {
    expect(bk({ credibility: 0.95, inflation: T, inflationExpected: T })).toBeCloseTo(T, 6);
  });

  it("rises ABOVE expected inflation (the risk-premium wedge) as credibility erodes", () => {
    const be = bk({ credibility: 0.3, inflation: 0.06, inflationExpected: 0.05 });
    expect(be).toBeGreaterThan(0.05); // breakeven = expectation + premium > expectation alone
  });

  it("carries NO premium in a deflation (= the bare expectation; IRP gated off)", () => {
    expect(bk({ credibility: 0.3, inflation: -0.01, inflationExpected: -0.01 })).toBeCloseTo(
      -0.01,
      6,
    );
  });
});
