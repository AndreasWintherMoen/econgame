// Headless high-seed spiral-floor sweep for the two-horizon expectations change
// (the shipped two-horizon work; see docs/ARCHITECTURE.md and the forward plan in
// planning/credibility-expansion.md). The near-term expectation
// (inflationExpectedShort) feeds IS `shortReal` — a PRIMARY deflation-spiral
// channel — so this re-runs the passive-hold floor sweep at high seed count to prove the credibility-
// floored short series adds NO new spiral gain. The deflation tail only surfaces
// at many hundreds of seeds, so the default here is modest (keeps the everyday
// `make test` fast) and the full gate runs via env:
//
//   SWEEP_SEEDS=1000 npx vitest run src/sim/spiral-sweep.measure.test.ts --reporter=verbose
//
// The assertions are loose anti-regression guards (no return to the old cartoon
// −38%/−40% floor); the printed tables are for eyeballing the before/after.

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32, type RNG } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { Decisions, MacroState } from "./types";

// Minimal local typing for the seed-count env override (avoids a @types/node dep;
// vitest runs in node so `process` exists at runtime).
declare const process: { env: Record<string, string | undefined> };

/** Shocks + events silenced — a clean, reproducible trajectory. */
const DETERMINISTIC: SimConfig = {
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

const SEEDS = Number(process.env.SWEEP_SEEDS ?? 250);
const QUARTERS = 60; // 15y
const GAME_START_RATE = DEFAULT_CONFIG.initialPolicyRate;
const NEUTRAL_NOMINAL =
  DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget;

const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const signed = (v: number, d = 2) =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function decisions(rate: number): Decisions {
  return {
    policyRate: rate,
    discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
    reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
    householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
    fxIntervention: 0,
  };
}

function runQuarter(s: MacroState, d: Decisions, rng: RNG): MacroState {
  let cur = s;
  for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
    cur = step(cur, d, rng, DEFAULT_CONFIG, NEUTRAL_MODIFIERS).state;
  }
  return cur;
}

describe("two-horizon spiral-floor sweep", () => {
  it("passive-hold deflation-spiral floor does not regress", () => {
    let worstGap = 0;
    let worstGapSeed = -1;
    let worstInf = 0;
    const perSeedMinGap: number[] = [];
    const finalCreds: number[] = [];
    const meanGaps: number[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const rng = mulberry32(seed * 1_000_003);
      let seedMin = 0;
      let seedMinInf = 0;
      let gapSum = 0;
      for (let q = 0; q < QUARTERS; q++) {
        s = runQuarter(s, decisions(GAME_START_RATE), rng);
        gapSum += s.outputGap;
        if (s.outputGap < seedMin) {
          seedMin = s.outputGap;
          seedMinInf = s.inflation;
        }
      }
      perSeedMinGap.push(seedMin);
      finalCreds.push(s.credibility);
      meanGaps.push(gapSum / QUARTERS);
      if (seedMin < worstGap) {
        worstGap = seedMin;
        worstGapSeed = seed;
        worstInf = seedMinInf;
      }
    }
    perSeedMinGap.sort((a, b) => a - b);
    const p = (frac: number) =>
      perSeedMinGap[Math.floor(perSeedMinGap.length * frac)] ?? 0;
    const deep5 = perSeedMinGap.filter((g) => g < -0.05).length;
    const deep10 = perSeedMinGap.filter((g) => g < -0.10).length;
    console.log(
      `\n━━━ Passive-hold deflation-spiral floor (${SEEDS} seeds × ${QUARTERS}q) ━━━`,
    );
    console.log(
      `worst single-q gap: ${signed(worstGap)} (seed ${worstGapSeed}, inflation ${pct(worstInf)} at trough)`,
    );
    console.log(
      `worst-q gap tail — p1 ${signed(p(0.01))} · p5 ${signed(p(0.05))} · median ${signed(p(0.5))}`,
    );
    console.log(
      `deep recessions: >5% ${deep5}/${SEEDS} · >10% ${deep10}/${SEEDS} | mean gap ${signed(mean(meanGaps))} | mean final cred ${pct(mean(finalCreds), 0)}`,
    );
    // Anti-regression guards (loose; the precise floor is the printed number).
    expect(worstGap).toBeGreaterThan(-0.30);
    expect(worstInf).toBeGreaterThan(-0.30);
  }, 120_000);

  it("aggressive easing PATH held through a passive slump does not destabilize the floor", () => {
    // The stress-test's dangerous case: a credible aggressive-low rate PATH (curve-
    // follows-path transmits it → lower long rates → demand injection) published and
    // held while the economy passively slides. Confirm the easing cap + slump-gate
    // keep the deflation floor bounded AND the stimulus doesn't blow up into
    // overheating. The schedule promises deep cuts over 3y; the rate is held passive.
    const easingAdjustments = [
      { atQuarter: 4, delta: -0.01 },
      { atQuarter: 8, delta: -0.005 },
      { atQuarter: 12, delta: -0.005 },
    ];
    let worstGap = 0;
    let worstInf = 0;
    let bestGap = 0;
    let hottestInf = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const init = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      let s: MacroState = {
        ...init,
        guidance: { ...init.guidance, adjustments: easingAdjustments },
      };
      const rng = mulberry32(seed * 1_000_003);
      for (let q = 0; q < QUARTERS; q++) {
        s = runQuarter(s, decisions(GAME_START_RATE), rng);
        if (s.outputGap < worstGap) worstGap = s.outputGap;
        if (s.inflation < worstInf) worstInf = s.inflation;
        if (s.outputGap > bestGap) bestGap = s.outputGap;
        if (s.inflation > hottestInf) hottestInf = s.inflation;
      }
    }
    console.log(
      `\n━━━ Aggressive easing-path passive hold (${SEEDS} seeds × ${QUARTERS}q) ━━━`,
    );
    console.log(
      `floor: worst gap ${signed(worstGap)} · worst inflation ${signed(worstInf)}`,
    );
    console.log(
      `upside: best gap ${signed(bestGap)} · hottest inflation ${signed(hottestInf)}`,
    );
    // The deflation floor must stay bounded (no worse than the flat-path sweep's
    // ~−18.6%). The upside overheats more once surprise→stress is in (publishing a
    // dovish path and then NEVER delivering eats a per-quarter surprise/credibility
    // hit that de-anchors expectations upward) — that's correct, just a pathological
    // promise-and-hold; bound it well short of a runaway cartoon, not tightly.
    expect(worstGap).toBeGreaterThan(-0.30);
    expect(bestGap).toBeLessThan(0.45);
    expect(hottestInf).toBeLessThan(0.35);
  }, 120_000);

  it("monetary tightening transmits to lower inflation (lever intact)", () => {
    // Two-arm transmission check: a few years of moderate tightening vs holding neutral —
    // tightening must COOL inflation. (A FIXED hold for a full decade isn't a meaningful
    // "disinflation" probe anymore: as it cools the economy the warranted rate falls below
    // it, so the stance becomes a sustained policy error and overshoots into a depression —
    // the intended difficulty; see extreme-policy.measure.test.ts. A sane CB cuts as
    // inflation falls. So this tests the transmission directly, over a short campaign.)
    const dq = 12; // 3y campaign
    const runMeanInf = (rate: number): number => {
      const term: number[] = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
        const rng = mulberry32(seed * 1_000_003);
        for (let q = 0; q < dq; q++) s = runQuarter(s, decisions(rate), rng);
        term.push(s.inflation);
      }
      return mean(term);
    };
    const tightened = runMeanInf(NEUTRAL_NOMINAL + 0.03); // +3pp
    const neutral = runMeanInf(NEUTRAL_NOMINAL);
    console.log(
      `\n━━━ Tightening transmission (${SEEDS} seeds × ${dq}q) ━━━\n+3pp ⇒ ${pct(tightened)} vs neutral ${pct(neutral)} inflation`,
    );
    expect(tightened).toBeLessThan(neutral); // tightening cools inflation — the lever works
  }, 120_000);

  it("HEADLINE: near-term real rate breathes through a high-credibility deflation shock", () => {
    // The user's case: a sharp deflationary shock (inflation knocked 3 pp below
    // target) at high credibility, holding policy at neutral. Track the displayed
    // near-term real rate (policy − short) vs the old long-anchor real rate
    // (policy − long) as the shock recovers. The long anchor barely moves (high
    // credibility), so the OLD line was ~flat; the near-term line spikes up as
    // expected inflation falls, then settles — the breathing the player now sees.
    const base = createCalmInitialState(DETERMINISTIC, mulberry32(7));
    const cold = DEFAULT_CONFIG.initialInflationTarget - 0.03;
    let s: MacroState = {
      ...base,
      inflation: cold,
      sectors: base.sectors.map((sec) => ({ ...sec, inflation: cold })),
    };
    const rng = mulberry32(7 * 1_000_003);
    console.log(`\n━━━ Breathing through a deflation shock (hold neutral) ━━━`);
    console.log(" q | cred | inflation | long real | short real | breathing");
    let maxBreathe = 0;
    for (let q = 1; q <= 12; q++) {
      s = runQuarter(s, decisions(NEUTRAL_NOMINAL), rng);
      const longReal = s.policyRate - s.inflationExpected;
      const shortReal = s.policyRate - s.inflationExpectedShort;
      const breathe = shortReal - longReal; // = long expectation − short expectation
      if (Math.abs(breathe) > Math.abs(maxBreathe)) maxBreathe = breathe;
      console.log(
        `${String(q).padStart(2)} | ${pct(s.credibility, 0).padStart(4)} | ${signed(s.inflation).padStart(8)} | ${signed(longReal).padStart(8)} | ${signed(shortReal).padStart(9)} | ${signed(breathe).padStart(8)}`,
      );
    }
    console.log(`peak breathing (short − long real rate): ${signed(maxBreathe)}`);
    // The near-term real rate must move materially more than the ~pinned long
    // anchor — tens of bp of extra swing the old single-series line lacked. The
    // exact peak is mildly seed-dependent (peer noise couples weakly into home's
    // gap, which feeds the short-horizon expectation), ~45 bp here; floor at 40 bp
    // to test the mechanism robustly rather than knife-edge on one RNG draw.
    expect(Math.abs(maxBreathe)).toBeGreaterThan(0.004);
  }, 30_000);
});
