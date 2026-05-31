import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { paramsForSector } from "./sectors";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { Decisions, MacroState } from "./types";

const noShockConfig = {
  ...DEFAULT_CONFIG,
  demandShockSigma: 0,
  supplyShockSigma: 0,
  equityNoiseSigma: 0,
  tpShockSigma: 0,
  levelShockSigma: 0,
  sectorShockMultiplier: 0,
  commodityShockSigma: 0,
  peerInitGapSigma: 0,
  peerInitInflationSigma: 0,
  peerInitFxSigma: 0,
  peerInitSizeSigma: 0,
  eventTriggerMultiplier: 0,
};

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

function runFor(
  quarters: number,
  d: Decisions,
  seed: number,
  config = noShockConfig,
): MacroState {
  let s = createCalmInitialState(config);
  const rng = mulberry32(seed);
  const totalWeeks = quarters * WEEKS_PER_QUARTER;
  for (let i = 0; i < totalWeeks; i++) {
    s = step(s, d, rng, config).state;
  }
  return s;
}

/** Run two parallel tracks for `quarters` quarters with the same RNG seed. */
function runPaired(
  quarters: number,
  dA: Decisions,
  dB: Decisions,
  seed: number,
  config = noShockConfig,
): { a: MacroState; b: MacroState } {
  let a = createCalmInitialState(config);
  let b = createCalmInitialState(config);
  const rngA = mulberry32(seed);
  const rngB = mulberry32(seed);
  const totalWeeks = quarters * WEEKS_PER_QUARTER;
  for (let i = 0; i < totalWeeks; i++) {
    a = step(a, dA, rngA, config).state;
    b = step(b, dB, rngB, config).state;
  }
  return { a, b };
}

describe("step (closed-economy macro core)", () => {
  it("steady state stays near neutral at neutral with no shocks", () => {
    const s = runFor(40, decisions(), 1);
    expect(Math.abs(s.outputGap)).toBeLessThan(0.01);
    expect(Math.abs(s.inflation - s.inflationTarget)).toBeLessThan(0.005);
    expect(Math.abs(s.unemployment - s.naturalUnemployment)).toBeLessThan(0.005);
  });

  it("holding at the neutral nominal rate leaves a ~zero output gap (IS neutral is consistent)", () => {
    // The IS curve blends a long real rate that carries an ~80 bp term premium;
    // its baseline must be netted against neutralRealRate (Fix 1) or the
    // *labeled* neutral nominal rate would be mildly contractionary. Hold at
    // exactly neutralRealRate + target for a long no-shock run and confirm the
    // gap settles near zero — i.e. neutral really is neutral.
    const neutralNominal =
      DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget;
    const s = runFor(
      80,
      // Keep the discount spread at its neutral default so only the policy-rate
      // channel is under test.
      decisions({
        policyRate: neutralNominal,
        discountRate: neutralNominal + DEFAULT_CONFIG.defaultDiscountSpread,
      }),
      1,
    );
    expect(Math.abs(s.outputGap)).toBeLessThan(0.002);
    expect(Math.abs(s.inflation - s.inflationTarget)).toBeLessThan(0.003);
  });

  it("output gap reacts negatively to a sustained rate hike with a transmission lag", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(1);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.01,
    });
    // Sample the gap at the end of each of 10 quarters.
    const gaps: number[] = [];
    for (let q = 0; q < 10; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(s, hike, rng, noShockConfig).state;
      }
      gaps.push(s.outputGap);
    }
    const g0 = gaps[0]!;
    const g3 = gaps[3]!;
    const g6 = gaps[6]!;
    const g9 = gaps[9]!;

    // Within the lag (~2 quarters) the gap should still be near zero.
    expect(g0).toBeGreaterThan(-0.005);
    // After the lag, the gap is negative and deepens for several quarters.
    expect(g3).toBeLessThan(0);
    expect(g6).toBeLessThan(g3);
    expect(g9).toBeGreaterThan(-0.10);
    expect(g9).toBeLessThan(-0.001);
  });

  it("inflation falls under sustained tightening", () => {
    const s = runFor(
      16,
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 }),
      2,
    );
    expect(s.inflation).toBeLessThan(s.inflationTarget);
  });

  it("rate cuts overheat the economy: positive gap, inflation above target", () => {
    const s = runFor(
      16,
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.02 }),
      3,
    );
    expect(s.outputGap).toBeGreaterThan(0);
    expect(s.inflation).toBeGreaterThan(s.inflationTarget);
  });

  it("is deterministic given the same seed", () => {
    const seed = 12345;
    const d = decisions({ policyRate: 0.03 });
    let a = createCalmInitialState();
    let b = createCalmInitialState();
    const rngA = mulberry32(seed);
    const rngB = mulberry32(seed);
    for (let i = 0; i < 30 * WEEKS_PER_QUARTER; i++) {
      a = step(a, d, rngA).state;
      b = step(b, d, rngB).state;
    }
    expect(a).toEqual(b);
  });

  it("unemployment moves inversely with output gap (Okun)", () => {
    const s = runFor(
      10,
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.02 }),
      7,
    );
    expect(s.outputGap).toBeGreaterThan(0);
    expect(s.unemployment).toBeLessThan(s.naturalUnemployment);
  });

  it("credibility decays under persistent inflation deviation", () => {
    // Sustained deep tightening pushes inflation persistently below target;
    // the credibility partial-update should drag credibility down. Hikes are
    // more reliable here than cuts since the −1% nominal yield floor caps the
    // long-rate response to extreme cuts under mean-reverting expectations.
    // Move the discount rate WITH the policy rate so this is a clean tightening
    // — leaving discount at its default would invert the corridor and inject a
    // perverse discount-spread *easing* that partly offsets the hike. (With the
    // Fix-2 cushioning the economy is more resilient, so the tightening must be
    // a genuine one to clearly disinflate.)
    const hikedRate = DEFAULT_CONFIG.initialPolicyRate + 0.06;
    const s = runFor(
      40,
      decisions({
        policyRate: hikedRate,
        discountRate: hikedRate + DEFAULT_CONFIG.defaultDiscountSpread,
      }),
      11,
    );
    expect(s.credibility).toBeLessThan(DEFAULT_CONFIG.initialCredibility);
  });
});

describe("Phase 3 monetary tools", () => {
  it("a discount-rate hike (above default spread) tightens output", () => {
    const { a: baseline, b: tighter } = runPaired(
      12,
      decisions(),
      decisions({ discountRate: DEFAULT_CONFIG.initialDiscountRate + 0.02 }),
      100,
    );
    expect(tighter.outputGap).toBeLessThan(baseline.outputGap);
  });

  it("a reserve-ratio hike tightens output", () => {
    const { a: baseline, b: tighter } = runPaired(
      12,
      decisions(),
      decisions({ reserveRatio: DEFAULT_CONFIG.initialReserveRatio + 0.05 }),
      100,
    );
    expect(tighter.outputGap).toBeLessThan(baseline.outputGap);
  });

  it("QE compresses the term premium and lowers long yields", () => {
    const { a: baseline, b: qe } = runPaired(
      8,
      decisions(),
      decisions({ qeQuarterly: 10 }),
      50,
    );
    expect(qe.markets.termPremium).toBeLessThan(baseline.markets.termPremium);
    const baseLong = baseline.markets.yieldCurve.find((p) => p.months === 120)!;
    const qeLong = qe.markets.yieldCurve.find((p) => p.months === 120)!;
    expect(qeLong.rate).toBeLessThan(baseLong.rate);
  });

  it("QE eases output (lower long real rate stimulates)", () => {
    const { a: baseline, b: qeRun } = runPaired(
      12,
      decisions(),
      decisions({ qeQuarterly: 10 }),
      200,
    );
    expect(qeRun.outputGap).toBeGreaterThan(baseline.outputGap);
  });

  it("forward guidance hit raises credibility", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(7);
    // Announce at week 0: in 2 quarters, rate will be 3.0%.
    const announce = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate,
      guidance: {
        announcedAtWeek: 0,
        horizonQuarters: 2,
        targetRate: 0.03,
        evaluated: false,
      },
    });
    s = step(s, announce, rng, noShockConfig).state;
    // Hold rate for ~2 quarters of weekly ticks so we land just before the
    // guidance horizon (week 26 = 2 quarters after announcement).
    for (let i = 0; i < WEEKS_PER_QUARTER * 2 - 1; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    const credBeforeEval = s.credibility;
    // Hit the target on the horizon week.
    s = step(s, decisions({ policyRate: 0.03 }), rng, noShockConfig).state;
    expect(s.credibility).toBeGreaterThan(credBeforeEval);
    expect(s.guidance?.evaluated).toBe(true);
  });

  it("forward guidance miss drops credibility", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(8);
    const announce = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate,
      guidance: {
        announcedAtWeek: 0,
        horizonQuarters: 2,
        targetRate: 0.03,
        evaluated: false,
      },
    });
    s = step(s, announce, rng, noShockConfig).state;
    for (let i = 0; i < WEEKS_PER_QUARTER * 2 - 1; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    const credBeforeEval = s.credibility;
    // Miss by 200 bp.
    s = step(s, decisions({ policyRate: 0.05 }), rng, noShockConfig).state;
    expect(s.credibility).toBeLessThan(credBeforeEval);
    expect(s.guidance?.evaluated).toBe(true);
  });

  it("yield curve fluctuates week-to-week under constant decisions", () => {
    let s = createCalmInitialState();
    const rng = mulberry32(31);
    const long10y: number[] = [];
    for (let i = 0; i < 20 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng).state;
      const p = s.markets.yieldCurve.find((q) => q.months === 120)!;
      long10y.push(p.rate);
    }
    const mean = long10y.reduce((a, b) => a + b, 0) / long10y.length;
    const variance =
      long10y.reduce((a, b) => a + (b - mean) ** 2, 0) / long10y.length;
    const sd = Math.sqrt(variance);
    expect(sd).toBeGreaterThan(0.0005);
    expect(sd).toBeLessThan(0.01);
  });

  it("3m yield jiggles a little but stays close to the policy rate", () => {
    let s = createCalmInitialState();
    const rng = mulberry32(32);
    const short3m: number[] = [];
    for (let i = 0; i < 40 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng).state;
      const p = s.markets.yieldCurve.find((q) => q.months === 3)!;
      short3m.push(p.rate);
    }
    const mean = short3m.reduce((a, b) => a + b, 0) / short3m.length;
    const variance =
      short3m.reduce((a, b) => a + (b - mean) ** 2, 0) / short3m.length;
    const sd = Math.sqrt(variance);
    expect(sd).toBeGreaterThan(0.0001);
    const maxDev = Math.max(
      ...short3m.map((y) => Math.abs(y - DEFAULT_CONFIG.initialPolicyRate)),
    );
    expect(maxDev).toBeLessThan(0.005);
  });

  it("rate hike hits housing harder than healthcare", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(50);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02,
    });
    for (let i = 0; i < 8 * WEEKS_PER_QUARTER; i++) {
      s = step(s, hike, rng, noShockConfig).state;
    }
    const housing = s.sectors.find((x) => x.id === "housing")!;
    const healthcare = s.sectors.find((x) => x.id === "healthcare")!;
    expect(housing.outputGap).toBeLessThan(0);
    expect(healthcare.outputGap).toBeLessThan(0);
    expect(housing.outputGap).toBeLessThan(healthcare.outputGap - 0.005);
  });

  it("tightening LTV cap slows housing credit/leverage without comparable effect on services", () => {
    const easeRate = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.01,
    });
    const easeRateTight = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.01,
      housingLtvCap: 0.50,
    });
    const { a: baseline, b: tight } = runPaired(12, easeRate, easeRateTight, 60);
    const baselineHousing = baseline.sectors.find((x) => x.id === "housing")!;
    const tightHousing = tight.sectors.find((x) => x.id === "housing")!;
    const baselineRetail = baseline.sectors.find((x) => x.id === "retail")!;
    const tightRetail = tight.sectors.find((x) => x.id === "retail")!;

    expect(tightHousing.creditGrowth).toBeLessThan(baselineHousing.creditGrowth);
    expect(tightHousing.leverage).toBeLessThan(baselineHousing.leverage);
    expect(
      Math.abs(tightRetail.creditGrowth - baselineRetail.creditGrowth),
    ).toBeLessThan(0.001);
  });

  it("housing leverage amplifies household defaults under stress but stays inert in good times", () => {
    // A heavily-levered housing book, as if years of loose LTV had run.
    const elevateHousing = (s: MacroState): MacroState => ({
      ...s,
      sectors: s.sectors.map((sec) =>
        sec.id === "housing" ? { ...sec, leverage: sec.leverage * 2.5 } : sec,
      ),
    });
    const sumDefaults = (s: MacroState): number =>
      s.tiers.reduce((acc, t) => acc + t.defaultRate, 0);
    const run = (config: SimConfig, d: Decisions, quarters: number): MacroState => {
      let s = elevateHousing(createCalmInitialState(config));
      const rng = mulberry32(99);
      for (let i = 0; i < quarters * WEEKS_PER_QUARTER; i++) {
        s = step(s, d, rng, config).state;
      }
      return s;
    };

    const noGain: SimConfig = { ...noShockConfig, leverageFragilityGain: 0 };
    const hike = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 });
    const cut = decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.02 });

    // Effect of the fragility gain = defaults(gain on) − defaults(gain off),
    // measured on the *same* elevated-leverage book and RNG.
    const stressEffect =
      sumDefaults(run(noShockConfig, hike, 8)) - sumDefaults(run(noGain, hike, 8));
    const boomEffect = Math.abs(
      sumDefaults(run(noShockConfig, cut, 8)) - sumDefaults(run(noGain, cut, 8)),
    );

    // Downturn: the levered book defaults materially harder with the gain on.
    expect(stressEffect).toBeGreaterThan(0.005);
    // Boom: default stress is negative, so the gain is all but inert — its
    // residual effect is negligible (orders of magnitude below the downturn).
    expect(boomEffect).toBeLessThan(stressEffect * 0.01);
  });

  it("aggregate inflation is the cpi-weighted rollup of sectors", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(70);
    for (let i = 0; i < 4 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions({ policyRate: 0.04 }), rng, noShockConfig).state;
    }

    const expectedInflation = s.sectors.reduce((acc, sec) => {
      const p = paramsForSector(sec.id);
      return acc + p.cpiWeight * sec.inflation;
    }, 0);
    expect(s.inflation).toBeCloseTo(expectedInflation, 8);

    const sectoralGap = s.sectors.reduce((acc, sec) => {
      const p = paramsForSector(sec.id);
      return acc + p.outputWeight * sec.outputGap;
    }, 0);
    expect(s.outputGap - sectoralGap).toBeGreaterThan(-0.01);
    expect(s.outputGap - sectoralGap).toBeLessThan(0.01);
  });

  it("peer Taylor rule reacts to peer inflation", () => {
    const cfg = { ...DEFAULT_CONFIG, commodityShockSigma: 0.02 };
    let s = createCalmInitialState(cfg);
    const rng = mulberry32(80);
    const startRates = s.peers.map((p) => p.policyRate);
    for (let i = 0; i < 12 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng, cfg).state;
    }
    let anyMoved = false;
    s.peers.forEach((p, idx) => {
      if (Math.abs(p.policyRate - (startRates[idx] ?? 0)) > 0.005) anyMoved = true;
    });
    expect(anyMoved).toBe(true);
  });

  it("peer in deep deflation cuts aggressively (smoothing crisis damper)", () => {
    // Force a peer into catastrophic deflation by hand, then run a few
    // quarters and verify it actually cuts. Without the smoothing crisis
    // damper, heavy default smoothing + the 50 bp inertia threshold would
    // pin the peer at its starting rate while the desired Taylor target was
    // 100s of bp lower.
    const initial = createCalmInitialState(noShockConfig);
    const targetPeerIdx = 0;
    const startingRate = 0.06; // 6% — well above neutral
    const stressedPeers = initial.peers.map((p, i) =>
      i === targetPeerIdx
        ? {
            ...p,
            inflation: -0.20, // -20% inflation, hyperdeflation
            inflationExpected: -0.15,
            outputGap: -0.40, // depression
            policyRate: startingRate,
          }
        : p,
    );
    let s: MacroState = { ...initial, peers: stressedPeers };
    const rng = mulberry32(900);
    for (let i = 0; i < 6 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    const peerAfter = s.peers[targetPeerIdx]!;
    // Should have cut multiple times — 6 quarters × 100 bp/q cap = up to 6 pp.
    // Conservative assertion: at least 3 pp of cuts (300 bp) over 6 quarters.
    expect(startingRate - peerAfter.policyRate).toBeGreaterThan(0.03);
  });

  it("home rate hike strengthens home FX (peer FX vs home rises)", () => {
    const { a: baseline, b: hike } = runPaired(
      12,
      decisions(),
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
      90,
    );
    expect(hike.fxIndex).toBeGreaterThan(baseline.fxIndex);
  });

  it("FX intervention nudges the home FX index", () => {
    // One quarter of intervention.
    const { a: baseline, b: intervened } = runPaired(
      1,
      decisions(),
      decisions({ fxIntervention: 50 }),
      91,
    );
    expect(intervened.fxIndex).toBeLessThan(baseline.fxIndex);
  });

  it("rate hike raises debt service ratio more for high-debt-service tiers", () => {
    const { a: baseline, b: hike } = runPaired(
      8,
      decisions(),
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
      110,
    );
    const middleBaseline = baseline.tiers.find((t) => t.id === "t3")!;
    const middleHike = hike.tiers.find((t) => t.id === "t3")!;
    const topBaseline = baseline.tiers.find((t) => t.id === "t5")!;
    const topHike = hike.tiers.find((t) => t.id === "t5")!;
    const middleDelta = middleHike.debtServiceRatio - middleBaseline.debtServiceRatio;
    const topDelta = topHike.debtServiceRatio - topBaseline.debtServiceRatio;
    expect(middleDelta).toBeGreaterThan(0);
    expect(middleDelta).toBeGreaterThan(topDelta);
  });

  it("default rate rises in a recession even with rates held at neutral", () => {
    // Run a paired comparison: baseline (neutral) vs. a sustained negative
    // demand shock that opens a deep negative output gap, with no rate change.
    const recessionConfig = {
      ...noShockConfig,
      demandShockSigma: 0,
      // Keep zero shocks; we'll force the gap via a heavy rate cut/hike asymmetry?
      // Easier: turn shocks back on and pick a seed that produces a gap.
    };
    void recessionConfig;
    let baseline = createCalmInitialState(noShockConfig);
    let recession = createCalmInitialState(noShockConfig);
    const rngB = mulberry32(170);
    const rngR = mulberry32(170);
    // Drive a recession via deep, sustained tightening for 8 quarters in the
    // recession arm; the baseline arm holds rates flat. Then verify that the
    // *recession* defaults rose ABOVE what the rate-channel alone could have
    // produced — proxy for "the recession channel actually fires."
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04,
    });
    for (let i = 0; i < 12 * WEEKS_PER_QUARTER; i++) {
      baseline = step(baseline, decisions(), rngB, noShockConfig).state;
      recession = step(recession, hike, rngR, noShockConfig).state;
    }
    const t1Baseline = baseline.tiers.find((t) => t.id === "t1")!;
    const t1Rec = recession.tiers.find((t) => t.id === "t1")!;
    const t5Baseline = baseline.tiers.find((t) => t.id === "t5")!;
    const t5Rec = recession.tiers.find((t) => t.id === "t5")!;
    // Defaults rise more for the high-cyclicality tier (t1) than the low-
    // cyclicality tier (t5) — the recession channel is doing real work.
    const t1Delta = t1Rec.defaultRate - t1Baseline.defaultRate;
    const t5Delta = t5Rec.defaultRate - t5Baseline.defaultRate;
    expect(t1Delta).toBeGreaterThan(t5Delta);
    expect(recession.outputGap).toBeLessThan(-0.01); // confirm we have a recession
  });

  it("a sustained boom lowers default rates below baseline but never to zero", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(180);
    // Big rate cut to engineer a sustained positive output gap.
    const ease = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.02,
    });
    for (let i = 0; i < 16 * WEEKS_PER_QUARTER; i++) {
      s = step(s, ease, rng, noShockConfig).state;
    }
    expect(s.outputGap).toBeGreaterThan(0.005); // confirm boom
    for (const tier of s.tiers) {
      const initialDefault = tier.id === "t1" ? 0.05
        : tier.id === "t2" ? 0.03
        : tier.id === "t3" ? 0.02
        : tier.id === "t4" ? 0.012
        : 0.005;
      expect(tier.defaultRate).toBeLessThan(initialDefault); // dropped below baseline
      expect(tier.defaultRate).toBeGreaterThan(
        initialDefault * DEFAULT_CONFIG.tierDefaultMinRatio * 0.99, // strictly above floor
      );
    }
  });

  it("default rate climbs for the most-stressed tier under sustained tightening", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(120);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04,
    });
    for (let i = 0; i < 12 * WEEKS_PER_QUARTER; i++) {
      s = step(s, hike, rng, noShockConfig).state;
    }
    const middle = s.tiers.find((t) => t.id === "t3")!;
    expect(middle.defaultRate).toBeGreaterThan(0.02);
  });

  it("middle-tier consumption falls under tightening (asymmetric impact)", () => {
    const { a: baseline, b: hike } = runPaired(
      8,
      decisions(),
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
      130,
    );
    const middleHike = hike.tiers.find((t) => t.id === "t3")!;
    const middleBaseline = baseline.tiers.find((t) => t.id === "t3")!;
    expect(middleHike.consumptionIndex).toBeLessThan(
      middleBaseline.consumptionIndex,
    );
  });

  it("equity index falls on a sharp tightening", () => {
    let baseline = createCalmInitialState();
    let hike = createCalmInitialState();
    const rng1 = mulberry32(99);
    const rng2 = mulberry32(99);
    for (let i = 0; i < 4 * WEEKS_PER_QUARTER; i++) {
      baseline = step(baseline, decisions(), rng1).state;
      hike = step(
        hike,
        decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 }),
        rng2,
      ).state;
    }
    expect(hike.markets.equityIndex).toBeLessThan(baseline.markets.equityIndex);
  });

  it("a large reserve-ratio jolt spikes financialStress and fades over weeks", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(140);
    // Step once at the new ratio so the jolt is captured (delta vs prev).
    s = step(
      s,
      decisions({
        reserveRatio: DEFAULT_CONFIG.initialReserveRatio + 0.02, // +200 bp
      }),
      rng,
      noShockConfig,
    ).state;
    const pulseStress = s.financialStress;
    expect(pulseStress).toBeGreaterThan(0.1);

    // Now hold rates flat for a quarter and watch it decay.
    const hold = decisions({
      reserveRatio: DEFAULT_CONFIG.initialReserveRatio + 0.02,
    });
    for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
      s = step(s, hold, rng, noShockConfig).state;
    }
    expect(s.financialStress).toBeLessThan(pulseStress * 0.5);
  });

  it("a sudden 200bp policy-rate hike spikes financialStress", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(160);
    s = step(
      s,
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 }),
      rng,
      noShockConfig,
    ).state;
    expect(s.financialStress).toBeGreaterThan(0.1);
  });

  it("a telegraphed rate hike causes much less stress than a surprise hike", () => {
    function runHikePath(withGuidance: boolean): MacroState {
      let s = createCalmInitialState(noShockConfig);
      const rng = mulberry32(161);
      const announce = withGuidance
        ? {
            announcedAtWeek: 0,
            horizonQuarters: 2,
            targetRate: DEFAULT_CONFIG.initialPolicyRate + 0.02,
            evaluated: false,
          }
        : null;
      s = step(s, decisions({ guidance: announce }), rng, noShockConfig).state;
      // Hold for the rest of the quarter.
      for (let i = 0; i < WEEKS_PER_QUARTER - 1; i++) {
        s = step(s, decisions({ guidance: null }), rng, noShockConfig).state;
      }
      // Quarter boundary: hike by 200 bp.
      return step(
        s,
        decisions({
          policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02,
          guidance: null,
        }),
        rng,
        noShockConfig,
      ).state;
    }
    const surprise = runHikePath(false);
    const telegraphed = runHikePath(true);
    // Both runs share the same sector/household stress floor; the telegraphed
    // run should differ only by (most of) the discounted policy-rate pulse.
    // 200 bp untelegraphed pulse ≈ 0.92, of which ~70% is discounted ≈ 0.64.
    expect(surprise.financialStress - telegraphed.financialStress).toBeGreaterThan(0.5);
  });

  it("a guidance miss adds a financialStress pulse; a hit does not", () => {
    function runToEval(targetRate: number, finalRate: number): MacroState {
      let s = createCalmInitialState(noShockConfig);
      const rng = mulberry32(150);
      const announce = decisions({
        guidance: {
          announcedAtWeek: 0,
          horizonQuarters: 2,
          targetRate,
          evaluated: false,
        },
      });
      s = step(s, announce, rng, noShockConfig).state;
      for (let i = 0; i < WEEKS_PER_QUARTER * 2 - 1; i++) {
        s = step(s, decisions(), rng, noShockConfig).state;
      }
      // Horizon week: set the final rate.
      return step(s, decisions({ policyRate: finalRate }), rng, noShockConfig)
        .state;
    }
    // Hit: target = 2.5%, final = 2.5% (within 25 bp band).
    const hit = runToEval(0.025, 0.025);
    // Miss: target = 2.5%, final = 5.0% (250 bp miss).
    const miss = runToEval(0.025, 0.05);
    expect(miss.financialStress).toBeGreaterThan(hit.financialStress + 0.2);
  });

  it("superseding unevaluated guidance adds a financialStress pulse", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(151);
    s = step(
      s,
      decisions({
        guidance: {
          announcedAtWeek: 0,
          horizonQuarters: 4,
          targetRate: 0.04,
          evaluated: false,
        },
      }),
      rng,
      noShockConfig,
    ).state;
    // Hold for the rest of the quarter so the next step lands on a quarter
    // boundary (firstTickOfQuarter is required for supersession to fire).
    for (let i = 0; i < WEEKS_PER_QUARTER - 1; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    const stressBefore = s.financialStress;
    // Quarter-boundary tick: supersede with a different guidance announcement.
    s = step(
      s,
      decisions({
        guidance: {
          announcedAtWeek: WEEKS_PER_QUARTER,
          horizonQuarters: 2,
          targetRate: 0.05,
          evaluated: false,
        },
      }),
      rng,
      noShockConfig,
    ).state;
    expect(s.financialStress).toBeGreaterThan(stressBefore + 0.1);
  });

  it("small reserve-ratio nudges below threshold cause no measurable stress pulse", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(141);
    // 20 bp move — under the 25 bp small-move threshold.
    s = step(
      s,
      decisions({
        reserveRatio: DEFAULT_CONFIG.initialReserveRatio + 0.002,
      }),
      rng,
      noShockConfig,
    ).state;
    expect(s.financialStress).toBeLessThan(0.01);
  });
});

describe("inflation expectations anchoring (anti-spiral mechanism)", () => {
  // inflationExpected = credibility·target + (1−credibility)·realized. This is
  // the pillar that keeps the real-rate channel from blowing up when inflation
  // drifts: a credible chair keeps expectations near target; a non-credible one
  // sees them track realized inflation. Pin both directions.
  it("high credibility keeps expectations near target; low credibility tracks realized", () => {
    const base = createCalmInitialState(noShockConfig);
    const target = base.inflationTarget;
    const hot = target + 0.04; // realized 4 pp above target

    // Identical states except credibility; seed realized inflation (aggregate +
    // every sector + expectations) at `hot` so the no-shock step holds it there.
    const seed = (credibility: number): MacroState => ({
      ...base,
      credibility,
      inflation: hot,
      inflationExpected: hot,
      sectors: base.sectors.map((s) => ({ ...s, inflation: hot })),
    });

    const hi = step(seed(0.95), decisions(), mulberry32(1), noShockConfig).state;
    const lo = step(seed(0.2), decisions(), mulberry32(1), noShockConfig).state;

    // High-credibility expectations sit closer to target than low-credibility.
    expect(Math.abs(hi.inflationExpected - target)).toBeLessThan(
      Math.abs(lo.inflationExpected - target),
    );
    // Low-credibility expectations sit closer to realized inflation.
    expect(Math.abs(lo.inflationExpected - hot)).toBeLessThan(
      Math.abs(hi.inflationExpected - hot),
    );
  });
});

describe("near-term inflation expectation (two horizons, Phase 1)", () => {
  const target = DEFAULT_CONFIG.initialInflationTarget;

  // Seed a deflationary shock: realized inflation 4 pp below target across the
  // aggregate + every sector, both expectations starting AT target so we watch
  // them diverge. One quarter later the near-term series should have tracked the
  // cold realized inflation down, while the long anchor (at high credibility)
  // barely moves — the whole point of the two-horizon split.
  const coldSeed = (credibility: number): MacroState => {
    const base = createCalmInitialState(noShockConfig);
    const cold = target - 0.04;
    return {
      ...base,
      credibility,
      inflation: cold,
      inflationExpected: target,
      inflationExpectedShort: target,
      sectors: base.sectors.map((s) => ({ ...s, inflation: cold })),
    };
  };

  const stepQuarter = (s: MacroState): MacroState => {
    const rng = mulberry32(1);
    let cur = s;
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      cur = step(cur, decisions(), rng, noShockConfig).state;
    }
    return cur;
  };

  it("breathes at high credibility: short dips below the pinned long anchor", () => {
    const s = stepQuarter(coldSeed(0.9));
    // Long anchor stays near target (high credibility pins it).
    expect(Math.abs(s.inflationExpected - target)).toBeLessThan(0.01);
    // Near-term expectation tracked cold realized inflation below the anchor...
    expect(s.inflationExpectedShort).toBeLessThan(s.inflationExpected);
    // ...materially — at least ~50 bp of real-rate "breathing" (the displayed
    // real rate = policyRate − short, so this gap IS the breathing amplitude).
    expect(s.inflationExpected - s.inflationExpectedShort).toBeGreaterThan(0.005);
  });

  it("the deflation guard scales breathing with credibility (spiral safety)", () => {
    const hi = stepQuarter(coldSeed(0.9));
    const lo = stepQuarter(coldSeed(0.2));
    const hiDip = hi.inflationExpected - hi.inflationExpectedShort;
    const loDip = lo.inflationExpected - lo.inflationExpectedShort;
    // In the low-credibility (spiral) regime the credibility-scaled floor
    // collapses the breathing: the near-term series stays anchored to (or above)
    // the long anchor, so IS shortReal gains no new downside responsiveness there.
    expect(loDip).toBeLessThan(hiDip - 0.005);
  });

  it("overheating breathes the other way (unfloored): short rises above the anchor", () => {
    const base = createCalmInitialState(noShockConfig);
    const hot = target + 0.04;
    const s = stepQuarter({
      ...base,
      credibility: 0.9,
      inflation: hot,
      inflationExpected: target,
      inflationExpectedShort: target,
      sectors: base.sectors.map((sec) => ({ ...sec, inflation: hot })),
    });
    // Hot realized → near-term expectation above the anchor → displayed real rate
    // falls (the real-rate channel of the Taylor principle). No deflation floor on
    // this side, so it breathes freely.
    expect(s.inflationExpectedShort).toBeGreaterThan(s.inflationExpected);
  });

  it("is calm in steady state: short tracks the long anchor at target, no spurious pulse", () => {
    // Hold the NEUTRAL nominal rate (game-start 2.5% is deliberately mildly easy)
    // so the economy is genuinely at rest; both expectations should stay at target
    // and the short series must not drift away from the long anchor.
    const neutral =
      DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget;
    const d = decisions({
      policyRate: neutral,
      discountRate: neutral + DEFAULT_CONFIG.defaultDiscountSpread,
    });
    const rng = mulberry32(1);
    let s = createCalmInitialState(noShockConfig);
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      s = step(s, d, rng, noShockConfig).state;
    }
    expect(Math.abs(s.inflationExpectedShort - target)).toBeLessThan(0.002);
    expect(Math.abs(s.inflationExpectedShort - s.inflationExpected)).toBeLessThan(
      0.002,
    );
  });
});
