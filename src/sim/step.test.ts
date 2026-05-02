import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { paramsForSector } from "./sectors";
import { step } from "./step";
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
  for (let i = 0; i < quarters; i++) {
    s = step(s, d, rng, config).state;
  }
  return s;
}

describe("step (closed-economy macro core)", () => {
  it("steady state stays near neutral at neutral with no shocks", () => {
    // With peers at different equilibria, home has small open-economy drift
    // even in a no-shock world. Allow ~100 bp tolerance.
    const s = runFor(40, decisions(), 1);
    expect(Math.abs(s.outputGap)).toBeLessThan(0.01);
    expect(Math.abs(s.inflation - s.inflationTarget)).toBeLessThan(0.005);
    expect(Math.abs(s.unemployment - s.naturalUnemployment)).toBeLessThan(0.005);
  });

  it("output gap reacts negatively to a sustained rate hike with a transmission lag", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(1);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.01,
    });
    const gaps: number[] = [];
    for (let i = 0; i < 10; i++) {
      s = step(s, hike, rng, noShockConfig).state;
      gaps.push(s.outputGap);
    }
    const g0 = gaps[0]!;
    const g3 = gaps[3]!;
    const g6 = gaps[6]!;
    const g9 = gaps[9]!;

    expect(g0).toBeGreaterThan(-0.002);
    expect(g3).toBeLessThan(0);
    expect(g6).toBeLessThan(g3);
    expect(g9).toBeGreaterThan(-0.05);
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
    for (let i = 0; i < 30; i++) {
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
    const s = runFor(
      30,
      decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.04 }),
      11,
    );
    expect(s.credibility).toBeLessThan(DEFAULT_CONFIG.initialCredibility);
  });
});

describe("Phase 3 monetary tools", () => {
  it("a discount-rate hike (above default spread) tightens output", () => {
    const baseline = runFor(12, decisions(), 100);
    const tighter = runFor(
      12,
      decisions({ discountRate: DEFAULT_CONFIG.initialDiscountRate + 0.02 }),
      100,
    );
    expect(tighter.outputGap).toBeLessThan(baseline.outputGap);
  });

  it("a reserve-ratio hike tightens output", () => {
    const baseline = runFor(12, decisions(), 100);
    const tighter = runFor(
      12,
      decisions({ reserveRatio: DEFAULT_CONFIG.initialReserveRatio + 0.05 }),
      100,
    );
    expect(tighter.outputGap).toBeLessThan(baseline.outputGap);
  });

  it("QE compresses the term premium and lowers long yields", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let qe = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(50);
    const rng2 = mulberry32(50);
    for (let i = 0; i < 8; i++) {
      baseline = step(baseline, decisions(), rng1, noShockConfig).state;
      qe = step(qe, decisions({ qeQuarterly: 10 }), rng2, noShockConfig).state;
    }
    expect(qe.markets.termPremium).toBeLessThan(baseline.markets.termPremium);
    const baseLong = baseline.markets.yieldCurve.find((p) => p.months === 120)!;
    const qeLong = qe.markets.yieldCurve.find((p) => p.months === 120)!;
    expect(qeLong.rate).toBeLessThan(baseLong.rate);
  });

  it("QE eases output (lower long real rate stimulates)", () => {
    const baseline = runFor(12, decisions(), 200);
    const qeRun = runFor(12, decisions({ qeQuarterly: 10 }), 200);
    expect(qeRun.outputGap).toBeGreaterThan(baseline.outputGap);
  });

  it("forward guidance hit raises credibility", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(7);
    // Announce: in 2 quarters, rate will be 3.0%.
    const announce = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate,
      guidance: {
        announcedAt: 0,
        horizonQuarters: 2,
        targetRate: 0.03,
        evaluated: false,
      },
    });
    s = step(s, announce, rng, noShockConfig).state;
    const credAfterAnnounce = s.credibility;
    // Hold one more quarter at neutral.
    s = step(s, decisions(), rng, noShockConfig).state;
    // Hit the target on the horizon quarter.
    s = step(s, decisions({ policyRate: 0.03 }), rng, noShockConfig).state;
    expect(s.credibility).toBeGreaterThan(credAfterAnnounce);
    expect(s.guidance?.evaluated).toBe(true);
  });

  it("forward guidance miss drops credibility", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(8);
    const announce = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate,
      guidance: {
        announcedAt: 0,
        horizonQuarters: 2,
        targetRate: 0.03,
        evaluated: false,
      },
    });
    s = step(s, announce, rng, noShockConfig).state;
    const credAfterAnnounce = s.credibility;
    s = step(s, decisions(), rng, noShockConfig).state;
    // Miss by 200 bp.
    s = step(s, decisions({ policyRate: 0.05 }), rng, noShockConfig).state;
    expect(s.credibility).toBeLessThan(credAfterAnnounce);
    expect(s.guidance?.evaluated).toBe(true);
  });

  it("yield curve fluctuates quarter-to-quarter under constant decisions", () => {
    let s = createCalmInitialState();
    const rng = mulberry32(31);
    const long10y: number[] = [];
    for (let i = 0; i < 20; i++) {
      s = step(s, decisions(), rng).state;
      const p = s.markets.yieldCurve.find((q) => q.months === 120)!;
      long10y.push(p.rate);
    }
    const mean = long10y.reduce((a, b) => a + b, 0) / long10y.length;
    const variance =
      long10y.reduce((a, b) => a + (b - mean) ** 2, 0) / long10y.length;
    const sd = Math.sqrt(variance);
    expect(sd).toBeGreaterThan(0.0005); // visible movement
    expect(sd).toBeLessThan(0.01); // not absurd
  });

  it("3m yield jiggles a little but stays close to the policy rate", () => {
    let s = createCalmInitialState();
    const rng = mulberry32(32);
    const short3m: number[] = [];
    for (let i = 0; i < 40; i++) {
      s = step(s, decisions(), rng).state;
      const p = s.markets.yieldCurve.find((q) => q.months === 3)!;
      short3m.push(p.rate);
    }
    const mean = short3m.reduce((a, b) => a + b, 0) / short3m.length;
    const variance =
      short3m.reduce((a, b) => a + (b - mean) ** 2, 0) / short3m.length;
    const sd = Math.sqrt(variance);
    // Visible jiggle from the level shock.
    expect(sd).toBeGreaterThan(0.0001);
    // But within a few-bp band of policy.
    const maxDev = Math.max(
      ...short3m.map((y) => Math.abs(y - DEFAULT_CONFIG.initialPolicyRate)),
    );
    expect(maxDev).toBeLessThan(0.005); // < 50 bp from policy
  });

  it("rate hike hits housing harder than healthcare", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(50);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02,
    });
    for (let i = 0; i < 8; i++) {
      s = step(s, hike, rng, noShockConfig).state;
    }
    const housing = s.sectors.find((x) => x.id === "housing")!;
    const healthcare = s.sectors.find((x) => x.id === "healthcare")!;
    expect(housing.outputGap).toBeLessThan(0);
    expect(healthcare.outputGap).toBeLessThan(0);
    // Housing should fall by a much bigger margin than healthcare.
    expect(housing.outputGap).toBeLessThan(healthcare.outputGap - 0.005);
  });

  it("tightening LTV cap slows housing credit/leverage without comparable effect on services", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let tight = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(60);
    const rng2 = mulberry32(60);
    const easeRate = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.01,
    });
    const easeRateTight = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate - 0.01,
      housingLtvCap: 0.50, // sharply tightened from 0.80
    });
    for (let i = 0; i < 12; i++) {
      baseline = step(baseline, easeRate, rng1, noShockConfig).state;
      tight = step(tight, easeRateTight, rng2, noShockConfig).state;
    }
    const baselineHousing = baseline.sectors.find((x) => x.id === "housing")!;
    const tightHousing = tight.sectors.find((x) => x.id === "housing")!;
    const baselineRetail = baseline.sectors.find((x) => x.id === "retail")!;
    const tightRetail = tight.sectors.find((x) => x.id === "retail")!;

    // Housing: tight LTV → less credit growth and less leverage build-up.
    expect(tightHousing.creditGrowth).toBeLessThan(baselineHousing.creditGrowth);
    expect(tightHousing.leverage).toBeLessThan(baselineHousing.leverage);
    // Retail: largely unaffected by housing-targeted LTV.
    expect(
      Math.abs(tightRetail.creditGrowth - baselineRetail.creditGrowth),
    ).toBeLessThan(0.001);
  });

  it("aggregate inflation is the cpi-weighted rollup of sectors", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(70);
    s = step(s, decisions({ policyRate: 0.04 }), rng, noShockConfig).state;
    s = step(s, decisions({ policyRate: 0.04 }), rng, noShockConfig).state;
    s = step(s, decisions({ policyRate: 0.04 }), rng, noShockConfig).state;
    s = step(s, decisions({ policyRate: 0.04 }), rng, noShockConfig).state;

    const expectedInflation = s.sectors.reduce((acc, sec) => {
      const p = paramsForSector(sec.id);
      return acc + p.cpiWeight * sec.inflation;
    }, 0);
    expect(s.inflation).toBeCloseTo(expectedInflation, 8);

    // Aggregate output gap = sectoral rollup + trade contribution from peers.
    const sectoralGap = s.sectors.reduce((acc, sec) => {
      const p = paramsForSector(sec.id);
      return acc + p.outputWeight * sec.outputGap;
    }, 0);
    expect(s.outputGap - sectoralGap).toBeGreaterThan(-0.01);
    expect(s.outputGap - sectoralGap).toBeLessThan(0.01);
  });

  it("peer Taylor rule reacts to peer inflation", () => {
    // Push commodity shocks high so peers see supply pressure & inflation rises;
    // Taylor rule should hike peer rates above their starting levels.
    const cfg = { ...DEFAULT_CONFIG, commodityShockSigma: 0.02 };
    let s = createCalmInitialState(cfg);
    const rng = mulberry32(80);
    const startRates = s.peers.map((p) => p.policyRate);
    for (let i = 0; i < 12; i++) {
      s = step(s, decisions(), rng, cfg).state;
    }
    // At least one peer should have moved its rate meaningfully.
    let anyMoved = false;
    s.peers.forEach((p, idx) => {
      if (Math.abs(p.policyRate - (startRates[idx] ?? 0)) > 0.005) anyMoved = true;
    });
    expect(anyMoved).toBe(true);
  });

  it("home rate hike strengthens home FX (peer FX vs home rises)", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let hike = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(90);
    const rng2 = mulberry32(90);
    for (let i = 0; i < 12; i++) {
      baseline = step(baseline, decisions(), rng1, noShockConfig).state;
      hike = step(
        hike,
        decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
        rng2,
        noShockConfig,
      ).state;
    }
    // Trade-weighted FX index should have risen (home stronger).
    expect(hike.fxIndex).toBeGreaterThan(baseline.fxIndex);
  });

  it("FX intervention nudges the home FX index", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let intervened = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(91);
    const rng2 = mulberry32(91);
    // Sell home aggressively for 1 quarter
    baseline = step(baseline, decisions(), rng1, noShockConfig).state;
    intervened = step(
      intervened,
      decisions({ fxIntervention: 50 }),
      rng2,
      noShockConfig,
    ).state;
    // Selling home should depreciate the home FX index.
    expect(intervened.fxIndex).toBeLessThan(baseline.fxIndex);
  });

  it("rate hike raises debt service ratio more for high-debt-service tiers", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let hike = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(110);
    const rng2 = mulberry32(110);
    for (let i = 0; i < 8; i++) {
      baseline = step(baseline, decisions(), rng1, noShockConfig).state;
      hike = step(
        hike,
        decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
        rng2,
        noShockConfig,
      ).state;
    }
    // Middle tier (highest variable-rate exposure) should see DS rise more
    // than top tier (which is mostly a saver).
    const middleBaseline = baseline.tiers.find((t) => t.id === "t3")!;
    const middleHike = hike.tiers.find((t) => t.id === "t3")!;
    const topBaseline = baseline.tiers.find((t) => t.id === "t5")!;
    const topHike = hike.tiers.find((t) => t.id === "t5")!;
    const middleDelta = middleHike.debtServiceRatio - middleBaseline.debtServiceRatio;
    const topDelta = topHike.debtServiceRatio - topBaseline.debtServiceRatio;
    expect(middleDelta).toBeGreaterThan(0);
    expect(middleDelta).toBeGreaterThan(topDelta);
  });

  it("default rate climbs for the most-stressed tier under sustained tightening", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(120);
    const hike = decisions({
      policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.04,
    });
    for (let i = 0; i < 12; i++) {
      s = step(s, hike, rng, noShockConfig).state;
    }
    const middle = s.tiers.find((t) => t.id === "t3")!;
    expect(middle.defaultRate).toBeGreaterThan(0.02);
  });

  it("middle-tier consumption falls under tightening (asymmetric impact)", () => {
    let baseline = createCalmInitialState(noShockConfig);
    let hike = createCalmInitialState(noShockConfig);
    const rng1 = mulberry32(130);
    const rng2 = mulberry32(130);
    for (let i = 0; i < 8; i++) {
      baseline = step(baseline, decisions(), rng1, noShockConfig).state;
      hike = step(
        hike,
        decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.03 }),
        rng2,
        noShockConfig,
      ).state;
    }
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
    for (let i = 0; i < 4; i++) {
      baseline = step(baseline, decisions(), rng1).state;
      hike = step(
        hike,
        decisions({ policyRate: DEFAULT_CONFIG.initialPolicyRate + 0.02 }),
        rng2,
      ).state;
    }
    expect(hike.markets.equityIndex).toBeLessThan(baseline.markets.equityIndex);
  });
});
