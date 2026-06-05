// Headless measurement harness for the recessionary-bias refinements
// (docs/recessionary-bias-plan.md). Reproduces the plan's decompositions so
// Fix 1 / Fix 2 / the warmup can be measured before & after. Like
// scenarios.test.ts this "passes" trivially; the value is the printed tables.
//
// Run with: npx vitest run src/sim/recessionary-bias.measure.test.ts --reporter=verbose

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32, type RNG } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { Decisions, MacroState } from "./types";

const GAME_START_RATE = DEFAULT_CONFIG.initialPolicyRate; // 2.5%
const NEUTRAL_NOMINAL_RATE =
  DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget; // ~2.98%

/** All structural shocks + events silenced — pure deterministic drift. */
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

const SHOCKS_NO_EVENTS: SimConfig = {
  ...DEFAULT_CONFIG,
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

function runOneQuarter(
  s: MacroState,
  d: Decisions,
  rng: RNG,
  config: SimConfig,
): MacroState {
  let cur = s;
  for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
    cur = step(cur, d, rng, config, NEUTRAL_MODIFIERS).state;
  }
  return cur;
}

const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const signed = (v: number, d = 2) =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Hold a constant policy rate from the calm initial state with the supplied
 * config; return the trajectory of aggregate states (incl. the initial). */
function holdRun(
  rate: number,
  quarters: number,
  seed: number,
  config: SimConfig,
): MacroState[] {
  let s = createCalmInitialState(config, mulberry32(seed));
  const stepRng = mulberry32(seed * 1_000_003);
  const d = decisions({ policyRate: rate });
  const out: MacroState[] = [s];
  for (let q = 0; q < quarters; q++) {
    s = runOneQuarter(s, d, stepRng, config);
    out.push(s);
  }
  return out;
}

describe("recessionary-bias measurement harness", () => {
  it("A. Deterministic structural drift (no shocks, no events)", () => {
    const quarters = 60; // 15y
    console.log(
      `\n━━━ A. Deterministic drift — hold rate ${quarters}q, no shocks/events ━━━`,
    );
    console.log("   held rate | terminal gap |  inflation |  unemp |  mean gap");
    const rows: { label: string; rate: number }[] = [
      { label: "game-start", rate: GAME_START_RATE },
      { label: "neutral-nom", rate: NEUTRAL_NOMINAL_RATE },
      { label: "−50 bp", rate: GAME_START_RATE - 0.005 },
    ];
    for (const r of rows) {
      const traj = holdRun(r.rate, quarters, 42, DETERMINISTIC);
      const last = traj[traj.length - 1]!;
      const meanGap = mean(traj.map((s) => s.outputGap));
      console.log(
        `${r.label.padStart(11)} (${pct(r.rate)}) | ${signed(last.outputGap).padStart(7)} | ${pct(last.inflation).padStart(7)} | ${pct(last.unemployment).padStart(5)} | ${signed(meanGap).padStart(7)}`,
      );
    }
  });

  it("B. Multi-seed hold: passive (events ON / OFF) vs active Taylor", () => {
    const seeds = 80;
    const quarters = 60; // 15y
    const clamp = (x: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, x));

    interface Policy {
      name: string;
      config: SimConfig;
      decide: (s: MacroState) => Decisions;
    }
    const passive: Policy["decide"] = () =>
      decisions({ policyRate: GAME_START_RATE });
    const taylor: Policy["decide"] = (s) => {
      const target =
        NEUTRAL_NOMINAL_RATE +
        1.5 * (s.inflation - s.inflationTarget) +
        0.5 * s.outputGap;
      return decisions({ policyRate: clamp(target, 0, 0.25) });
    };
    const policies: Policy[] = [
      { name: "Passive hold, events ON", config: DEFAULT_CONFIG, decide: passive },
      { name: "Passive hold, events OFF", config: SHOCKS_NO_EVENTS, decide: passive },
      { name: "Active Taylor, events ON", config: DEFAULT_CONFIG, decide: taylor },
    ];

    console.log(
      `\n━━━ B. ${seeds} seeds × ${quarters}q ━━━`,
    );
    console.log(
      "policy".padEnd(26) +
        " | mean gap | mean inf | recess>2% | deep>5% | avg worst-q | worst gap | cred",
    );
    for (const p of policies) {
      const meanGaps: number[] = [];
      const meanInfs: number[] = [];
      const minGaps: number[] = [];
      const creds: number[] = [];
      for (let seed = 1; seed <= seeds; seed++) {
        let s = createCalmInitialState(p.config, mulberry32(seed));
        const stepRng = mulberry32(seed * 1_000_003);
        let gapSum = 0;
        let infSum = 0;
        let minGap = 0;
        for (let q = 0; q < quarters; q++) {
          s = runOneQuarter(s, p.decide(s), stepRng, p.config);
          gapSum += s.outputGap;
          infSum += s.inflation;
          if (s.outputGap < minGap) minGap = s.outputGap;
        }
        meanGaps.push(gapSum / quarters);
        meanInfs.push(infSum / quarters);
        minGaps.push(minGap);
        creds.push(s.credibility);
      }
      const recess = minGaps.filter((g) => g < -0.02).length;
      const deep = minGaps.filter((g) => g < -0.05).length;
      console.log(
        p.name.padEnd(26) +
          ` | ${signed(mean(meanGaps)).padStart(7)} | ${pct(mean(meanInfs)).padStart(7)} | ` +
          `${`${recess}/${seeds}`.padStart(8)} | ${`${deep}/${seeds}`.padStart(6)} | ` +
          `${signed(mean(minGaps)).padStart(8)} | ${signed(Math.min(...minGaps)).padStart(8)} | ${pct(mean(creds), 0).padStart(5)}`,
      );
    }
  });

  it("C. Passive deflation-spiral floor (worst-case depth)", () => {
    // Sweep seeds under a passive hold (events ON) and report the deepest gap
    // any single quarter reaches — the spiral floor. The plan wants this to
    // bottom at a plausible severe-depression depth, not cartoon −38%.
    const seeds = 60;
    const quarters = 60;
    let worst = 0;
    let worstSeed = -1;
    let worstInf = 0;
    const perSeedMin: number[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const stepRng = mulberry32(seed * 1_000_003);
      let seedMin = 0;
      let seedMinInf = 0;
      for (let q = 0; q < quarters; q++) {
        s = runOneQuarter(s, decisions({ policyRate: GAME_START_RATE }), stepRng, DEFAULT_CONFIG);
        if (s.outputGap < seedMin) {
          seedMin = s.outputGap;
          seedMinInf = s.inflation;
        }
      }
      perSeedMin.push(seedMin);
      if (seedMin < worst) {
        worst = seedMin;
        worstSeed = seed;
        worstInf = seedMinInf;
      }
    }
    perSeedMin.sort((a, b) => a - b);
    const p95deep = perSeedMin[Math.floor(perSeedMin.length * 0.05)] ?? 0;
    console.log(`\n━━━ C. Passive deflation-spiral floor (${seeds} seeds × ${quarters}q) ━━━`);
    console.log(
      `Deepest single-quarter gap across all seeds: ${signed(worst)} (seed ${worstSeed}, inflation ${pct(worstInf)} at trough)`,
    );
    console.log(`5th-percentile worst-quarter gap (tail floor): ${signed(p95deep)}`);
    console.log(`Median worst-quarter gap: ${signed(perSeedMin[Math.floor(perSeedMin.length / 2)] ?? 0)}`);
  });

  it("D. Calibration sweep: fiscalStabilizerStrength (around the chosen value)", () => {
    // Calibration record. The deflation spiral is near-unstable, so the worst-
    // case passive floor is a TAIL event: it stays at the −38% soft-clamp
    // asymptote until the cushion+anchor combination crosses a bifurcation, then
    // drops to a cushion-balance floor (~−13 to −16%). The chosen default
    // (fiscalStabilizerStrength 0.15, expectationsAnchorFloor 0.35) sits in the
    // stable interior — confirmed at 1000 seeds during calibration. This is a
    // quick regime check at modest seed count; the worst-case floor needs many
    // hundreds of seeds to surface, so don't read the absolute number here as
    // the guaranteed floor — re-run at high seed count when re-tuning.
    const seeds = 120;
    const quarters = 60;
    const clamp = (x: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, x));
    const taylor = (s: MacroState): Decisions => {
      const target =
        NEUTRAL_NOMINAL_RATE +
        1.5 * (s.inflation - s.inflationTarget) +
        0.5 * s.outputGap;
      return decisions({ policyRate: clamp(target, 0, 0.25) });
    };
    console.log(`\n━━━ D. fiscalStabilizerStrength sweep (${seeds} seeds × ${quarters}q) ━━━`);
    console.log(
      "Passivity cost shows in inflation control + tail risk, not the mean gap.",
    );
    console.log(
      "  S   | pasv gap | pasv |infΔ| | actv |infΔ| | pasv deep | spiral floor | worst defl",
    );
    // Note: expectationsAnchorFloor is held at its (new) default here, so even
    // the S=0 row already has the anchor doing its anti-spiral work.
    for (const S of [0, 0.05, 0.07, 0.1, 0.15]) {
      const cfg: SimConfig = { ...DEFAULT_CONFIG, fiscalStabilizerStrength: S };
      const passiveGaps: number[] = [];
      const passiveInfDev: number[] = [];
      const activeInfDev: number[] = [];
      const passiveMin: number[] = [];
      const passiveMinInf: number[] = [];
      let passiveDeep = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        let sp = createCalmInitialState(cfg, mulberry32(seed));
        let sa = createCalmInitialState(cfg, mulberry32(seed));
        const rngP = mulberry32(seed * 1_000_003);
        const rngA = mulberry32(seed * 1_000_003);
        let pSum = 0;
        let pInfDev = 0;
        let aInfDev = 0;
        let pMin = 0;
        let pMinInf = 0;
        for (let q = 0; q < quarters; q++) {
          sp = runOneQuarter(sp, decisions({ policyRate: GAME_START_RATE }), rngP, cfg);
          sa = runOneQuarter(sa, taylor(sa), rngA, cfg);
          pSum += sp.outputGap;
          pInfDev += Math.abs(sp.inflation - sp.inflationTarget);
          aInfDev += Math.abs(sa.inflation - sa.inflationTarget);
          if (sp.outputGap < pMin) pMin = sp.outputGap;
          if (sp.inflation < pMinInf) pMinInf = sp.inflation;
        }
        passiveGaps.push(pSum / quarters);
        passiveInfDev.push(pInfDev / quarters);
        activeInfDev.push(aInfDev / quarters);
        passiveMin.push(pMin);
        passiveMinInf.push(pMinInf);
        if (pMin < -0.05) passiveDeep++;
      }
      console.log(
        `${S.toFixed(2)} | ${signed(mean(passiveGaps)).padStart(7)} | ${pct(mean(passiveInfDev)).padStart(7)} | ${pct(mean(activeInfDev)).padStart(7)} | ${`${passiveDeep}/${seeds}`.padStart(8)} | ${signed(Math.min(...passiveMin)).padStart(8)} | ${signed(Math.min(...passiveMinInf)).padStart(8)}`,
      );
    }
  });

  it("harness completes", () => {
    expect(true).toBe(true);
  });
});
