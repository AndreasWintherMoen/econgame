import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { longTermNominalRate, pathRateAt } from "./markets";
import type { MacroState, RatePath } from "./types";

const base = createCalmInitialState(); // policyRate = initialPolicyRate (2.5%), gap 0

function withPath(
  s: MacroState,
  points: RatePath["points"],
): MacroState {
  return {
    ...s,
    guidance: {
      publishedAtWeek: 0,
      anchorRate: s.policyRate,
      points,
      revisionCount: 0,
    },
  };
}

describe("curve-follows-path engine (MVP Stage 2)", () => {
  it("a credible easing path lowers long rates vs a flat path", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const easing = longTermNominalRate(
      withPath(base, [
        { horizonQuarters: 4, rate: 0.005 },
        { horizonQuarters: 12, rate: 0.005 },
      ]),
      DEFAULT_CONFIG,
      60,
    );
    expect(easing).toBeLessThan(flat);
  });

  it("a tightening path raises long rates (uncapped — cooling is safe)", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const tightening = longTermNominalRate(
      withPath(base, [
        { horizonQuarters: 4, rate: 0.05 },
        { horizonQuarters: 12, rate: 0.05 },
      ]),
      DEFAULT_CONFIG,
      60,
    );
    expect(tightening).toBeGreaterThan(flat);
  });

  it("horizon matters: a longer easing path grips the 10y harder than a short one", () => {
    const short = longTermNominalRate(
      withPath(base, [{ horizonQuarters: 2, rate: 0.005 }]),
      DEFAULT_CONFIG,
      120,
    );
    const long = longTermNominalRate(
      withPath(base, [{ horizonQuarters: 12, rate: 0.005 }]),
      DEFAULT_CONFIG,
      120,
    );
    expect(long).toBeLessThan(short);
  });

  it("the easing pull is hard-capped (no long-rate remote control)", () => {
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 120);
    const extreme = longTermNominalRate(
      withPath(base, [{ horizonQuarters: 12, rate: -0.01 }]),
      DEFAULT_CONFIG,
      120,
    );
    expect(flat - extreme).toBeLessThanOrEqual(DEFAULT_CONFIG.pathMaxEasingPull + 1e-9);
  });

  it("easing transmission attenuates in a deep slump (spiral guard)", () => {
    const points = [{ horizonQuarters: 12, rate: 0.005 }];
    const flat = longTermNominalRate(base, DEFAULT_CONFIG, 60);
    const healthy = longTermNominalRate(
      withPath({ ...base, outputGap: 0 }, points),
      DEFAULT_CONFIG,
      60,
    );
    const slump = longTermNominalRate(
      withPath({ ...base, outputGap: -0.08 }, points),
      DEFAULT_CONFIG,
      60,
    );
    // Healthy economy: the easing path moves the long rate. Deep slump: it barely does.
    expect(flat - healthy).toBeGreaterThan(0.001);
    expect(flat - slump).toBeLessThan(flat - healthy);
  });

  it("pathRateAt interpolates: anchor at 0, linear between, flat past last", () => {
    const path: RatePath = {
      publishedAtWeek: 0,
      anchorRate: 0.03,
      points: [{ horizonQuarters: 4, rate: 0.01 }],
      revisionCount: 0,
    };
    expect(pathRateAt(path, 0)).toBeCloseTo(0.03);
    expect(pathRateAt(path, 6)).toBeCloseTo(0.02); // halfway through the 12-month ramp
    expect(pathRateAt(path, 24)).toBeCloseTo(0.01); // flat past the last point
  });
});
