// Warmup distribution check (docs/recessionary-bias-plan.md → "Warmup auto-
// pilot"). The 10-year pre-game warmup runs the founder Taylor rule against the
// economy and hands the resulting state to the player. After Fixes 1 & 2 the
// player's mean starting gap should sit near 0 with a roughly symmetric spread.
//
// This faithfully reproduces the macro trajectory of store.ts → startNewRun:
// same founder traits, same RNG threading (peers drawn from mulberry32(seed),
// then the same rng continues for stepping), same founder decisions per quarter.

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { founderTaylorDecisions } from "./founder";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { combineModifiers, rollTraits } from "./traits";
import type { MacroState } from "./types";

const PRE_QUARTERS = 40; // matches startNewRun

/** Reproduce the warmup for one seed; return the state the player inherits. */
function runWarmup(seed: number): MacroState {
  const config = DEFAULT_CONFIG;
  // Mirror startNewRun's founder setup exactly.
  const founderRng = mulberry32(seed ^ 0x9e3779b9);
  const founderTraits = rollTraits(founderRng, 1);
  const mods = combineModifiers(founderTraits);
  // createInitialRun uses mulberry32(seed) both to generate peers (inside
  // createCalmInitialState) and then as the run's stepping rng — the SAME
  // object, so peer-gen draws offset the shock stream. Replicate that.
  const rng = mulberry32(seed);
  let s = createCalmInitialState(config, rng, founderTraits);
  for (let q = 0; q < PRE_QUARTERS; q++) {
    const d = founderTaylorDecisions(s, config);
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      s = step(s, d, rng, config, mods).state;
    }
  }
  return s;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const stddev = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};
const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const signed = (v: number, d = 2) =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;

describe("warmup starting-economy distribution", () => {
  it("prints the player's inherited-state distribution", () => {
    const seeds = 200;
    const gaps: number[] = [];
    const infs: number[] = [];
    const unemps: number[] = [];
    const rates: number[] = [];
    const creds: number[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const s = runWarmup(seed);
      gaps.push(s.outputGap);
      infs.push(s.inflation);
      unemps.push(s.unemployment);
      rates.push(s.policyRate);
      creds.push(s.credibility);
    }
    const sorted = [...gaps].sort((a, b) => a - b);
    const q = (f: number) => sorted[Math.floor(sorted.length * f)] ?? 0;
    const posFrac = gaps.filter((g) => g > 0).length / gaps.length;

    console.log(`\n━━━ Warmup inherited-state distribution (${seeds} seeds) ━━━`);
    console.log(
      `Starting gap:   mean=${signed(mean(gaps))}, sd=${pct(stddev(gaps))}, ` +
        `p10=${signed(q(0.1))}, median=${signed(q(0.5))}, p90=${signed(q(0.9))}`,
    );
    console.log(`  fraction with positive gap: ${(posFrac * 100).toFixed(0)}% (≈50% ⇒ symmetric)`);
    console.log(`Starting inflation: mean=${pct(mean(infs))}, sd=${pct(stddev(infs))}`);
    console.log(`Starting unemp:     mean=${pct(mean(unemps))}, sd=${pct(stddev(unemps))}`);
    console.log(`Starting rate:      mean=${pct(mean(rates))}, sd=${pct(stddev(rates))}`);
    console.log(`Starting cred:      mean=${pct(mean(creds), 0)}, sd=${pct(stddev(creds), 0)}`);
  });

  it("hands the player a centred, non-catastrophic starting economy", () => {
    // Sanity assertion: over many seeds the inherited gap is centred near 0 and
    // not systematically recessionary, and inflation sits near target. This is
    // the player-facing pay-off of Fixes 1 (consistent neutral) & 2 (cushioned
    // tails) — the warmup auto-pilot no longer hands out a mislabelled-neutral,
    // chronically-soft starting economy.
    const seeds = 200;
    const gaps: number[] = [];
    const infs: number[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const s = runWarmup(seed);
      gaps.push(s.outputGap);
      infs.push(s.inflation);
    }
    const meanGap = mean(gaps);
    const meanInf = mean(infs);
    // Mean starting gap within ±1 pp of zero (centred, not chronically soft).
    expect(Math.abs(meanGap)).toBeLessThan(0.01);
    // Mean starting inflation within 1 pp of target (anchored).
    expect(Math.abs(meanInf - DEFAULT_CONFIG.initialInflationTarget)).toBeLessThan(0.01);
    // Worst-case inherited gap is a recession, not a handed-down catastrophe.
    expect(Math.min(...gaps)).toBeGreaterThan(-0.15);
  });
});
