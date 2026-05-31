import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { longTermNominalRate, pathLevelAt } from "./markets";
import type { MacroState, RatePathAdjustment } from "./types";

const base = createCalmInitialState(); // policyRate = initialPolicyRate, gap 0, week 0

// Attach a fresh published schedule (publishedAtWeek = now ⇒ all moves still ahead).
function withAdj(
  s: MacroState,
  adjustments: RatePathAdjustment[],
): MacroState {
  return {
    ...s,
    guidance: { publishedAtWeek: s.week, adjustments, revisionCount: 1 },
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
