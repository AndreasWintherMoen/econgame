import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { type ActiveEvent, NEUTRAL_HOME } from "./events";
import { founderTaylorDecisions } from "./founder";
import { giniFromShares, paramsForTier, stepTiers } from "./households";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { paramsForSector } from "./sectors";
import { crisisVulnerability, shockForgiveness, step, warrantedRate } from "./step";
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
  commodityCycleSigma: 0,
  commodityWorldDemandGain: 0,
  peerInitGapSigma: 0,
  peerInitInflationSigma: 0,
  peerInitFxSigma: 0,
  peerInitSizeSigma: 0,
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
      // The discount spread stays at its neutral default (the decisions() helper),
      // so only the policy-rate channel is under test.
      decisions({ policyRate: neutralNominal }),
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

  it("a country's randomness is independent of the peer set (Phase 1b sub-streams)", () => {
    // The per-country RNG sub-streams (salted by country id) make home's
    // randomness independent of how many peers exist, their order, or how much
    // they draw — the guarantee the foreign-nations rework relies on. With the
    // event channel, trade coupling, and commodity-demand coupling switched off (the
    // home↔peer economic links), scrambling the peer set must leave home byte-identical.
    // (fxIndex/peers/worldDemandGap are the peer-derived fields, so they're excluded.)
    const decoupled: SimConfig = {
      ...DEFAULT_CONFIG,
      eventTriggerMultiplier: 0,
      tradePeerGapElasticity: 0,
      tradeFxElasticity: 0,
      commodityWorldDemandGain: 0, // the commodity demand coupling is a home↔peer link too
    };
    const runHome = (
      mutate: (p: MacroState["peers"]) => MacroState["peers"],
    ): MacroState => {
      const base = createCalmInitialState(decoupled, mulberry32(4242));
      let s: MacroState = { ...base, peers: mutate([...base.peers]) };
      const rng = mulberry32(4242 * 1_000_003);
      for (let i = 0; i < 24 * WEEKS_PER_QUARTER; i++) {
        s = step(s, decisions(), rng, decoupled).state;
      }
      return s;
    };
    const homeCore = (s: MacroState) => {
      const { fxIndex: _f, peers: _p, worldDemandGap: _w, ...rest } = s;
      return rest;
    };
    const normal = runHome((p) => p);
    expect(homeCore(runHome((p) => [...p].reverse()))).toEqual(homeCore(normal));
    expect(homeCore(runHome((p) => p.slice(0, 2)))).toEqual(homeCore(normal));
    expect(homeCore(runHome(() => []))).toEqual(homeCore(normal));
  });

  it("peer governor rotation does not leak into home's economy (RNG isolation)", () => {
    // Governor draws ride a sub-stream off the single per-tick entropy (the master
    // advances one draw per tick regardless of governor activity), so however much
    // the peers' governors churn — and however differently they then behave — home
    // is untouched. With the home↔peer channels (events/trade/FX) switched off, home
    // must be byte-identical whether peers rotate or not. (fxIndex/peers/
    // worldDemandGap are the peer-derived home fields, so they're excluded.)
    const decoupled: SimConfig = {
      ...DEFAULT_CONFIG,
      eventTriggerMultiplier: 0,
      tradePeerGapElasticity: 0,
      tradeFxElasticity: 0,
      commodityWorldDemandGain: 0, // the commodity demand coupling is a home↔peer link too
    };
    const runWorld = (termLengthQuarters: number): MacroState => {
      const cfg: SimConfig = { ...decoupled, termLengthQuarters };
      let s = createCalmInitialState(cfg, mulberry32(909));
      const rng = mulberry32(909 * 1_000_003);
      for (let i = 0; i < 30 * WEEKS_PER_QUARTER; i++) {
        s = step(s, decisions(), rng, cfg).state;
      }
      return s;
    };
    const homeCore = (s: MacroState) => {
      const { fxIndex: _f, peers: _p, worldDemandGap: _w, ...rest } = s;
      return rest;
    };
    const rotating = runWorld(20); // peers' governors rotate (terms end at q20)
    const frozen = runWorld(100_000); // peers' governors never rotate
    expect(homeCore(rotating)).toEqual(homeCore(frozen));
    // Sanity: governors DID rotate in one world and NOT the other.
    expect(
      rotating.peers.some(
        (p) => p.governors.length > 1 || p.governors[0]!.termsServed > 1,
      ),
    ).toBe(true);
    expect(
      frozen.peers.every(
        (p) => p.governors.length === 1 && p.governors[0]!.termsServed === 1,
      ),
    ).toBe(true);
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
    // A clean, deep tightening. The discount spread floats with the policy rate now,
    // so a bare policy hike keeps the corridor neutral on its own — no paired discount
    // move needed. (With the Fix-2 cushioning the economy is more resilient, so the
    // tightening must be a genuine one to clearly disinflate.)
    const hikedRate = DEFAULT_CONFIG.initialPolicyRate + 0.06;
    const s = runFor(40, decisions({ policyRate: hikedRate }), 11);
    expect(s.credibility).toBeLessThan(DEFAULT_CONFIG.initialCredibility);
  });
});

describe("Phase 3 monetary tools", () => {
  it("a wider discount spread (above the default) tightens output", () => {
    const { a: baseline, b: tighter } = runPaired(
      12,
      decisions(),
      decisions({ discountSpread: DEFAULT_CONFIG.defaultDiscountSpread + 0.02 }),
      100,
    );
    expect(tighter.outputGap).toBeLessThan(baseline.outputGap);
  });

  it("a reserve-ratio hike tightens output", () => {
    const { a: baseline, b: tighter } = runPaired(
      12,
      decisions(),
      decisions({ reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices + 0.05 }),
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

  // (Removed) The old forward-guidance hit/miss credibility tests are gone with the
  // redesign — guidance is now a rate path scored by surprise, not a one-tick target
  // check (see docs/ARCHITECTURE.md, Forward-guidance bullet; surprise→stress in MVP Stage 3).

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
    // Healthcare is rate-insensitive, so its gap barely moves off zero — its sign
    // is noise-dependent (the weak peer→trade→fiscal coupling can tip it a hair
    // either way). The real signal is that it stays near-flat while housing
    // contracts far below it.
    expect(Math.abs(healthcare.outputGap)).toBeLessThan(0.005);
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

  it("a banking-crisis event drives finance/housing credit into contraction, sparing unrelated sectors", () => {
    // Inject a live systemic banking crisis (bankFailure tier 3) into the
    // active set, then step once. Events are otherwise disabled (noShockConfig),
    // so the only difference vs baseline is this one event's per-sector credit
    // shock — a clean read on the new additive channel. startWeek is in the past
    // so the crisis is at FULL plateau intensity (past its Phase-4 phase-in ramp),
    // not still ramping up on its first tick — we want the full-strength channel.
    const base = createCalmInitialState(noShockConfig);
    const crisis: ActiveEvent = {
      templateId: "bankFailure",
      tier: 3,
      startWeek: -200,
      durationWeeks: 1000,
      flavorText: "",
      targets: [],
      ownerId: "home",
      scope: "domestic",
      severity: 1,
    };
    const withCrisis: MacroState = { ...base, activeEvents: [crisis] };
    const d = decisions();
    const baseNext = step(base, d, mulberry32(7), noShockConfig).state;
    const crisisNext = step(withCrisis, d, mulberry32(7), noShockConfig).state;

    const cg = (s: MacroState, id: string) =>
      s.sectors.find((x) => x.id === id)!.creditGrowth;

    // Finance and housing credit collapse vs baseline and — the point of the
    // additive channel over a mere multiplier — turn outright negative.
    expect(cg(crisisNext, "finance")).toBeLessThan(cg(baseNext, "finance"));
    expect(cg(crisisNext, "housing")).toBeLessThan(cg(baseNext, "housing"));
    expect(cg(crisisNext, "finance")).toBeLessThan(0);
    expect(cg(crisisNext, "housing")).toBeLessThan(0);

    // Healthcare feels only the broad multiplier, never the per-sector shock,
    // so finance's hit dwarfs it.
    const finHit = Math.abs(cg(crisisNext, "finance") - cg(baseNext, "finance"));
    const heaHit = Math.abs(
      cg(crisisNext, "healthcare") - cg(baseNext, "healthcare"),
    );
    expect(finHit).toBeGreaterThan(heaHit * 3);
  });

  it("Phase 6: a forced boom→bust cascade chains on expiry, stays depth-capped at 2, and the anchor bounds it", () => {
    // Force every chain (scale 50 → effProb > 1) and silence all OTHER events (noShockConfig
    // has eventTriggerMultiplier 0 → no background rolls), so the ONLY events are the injected
    // seed and its cascade. Inject a severe, short-lived home asset-bubble pop; on expiry the
    // pre-pass must chain bubblePop → bankFailure (depth 1) → sovereignCrisis (depth 2), then
    // STOP (depth cap + sovereignCrisis is terminal). The deepest possible domestic cascade.
    const cfg = { ...noShockConfig, chainProbabilityScale: 50 };
    const base = createCalmInitialState(cfg);
    const seed: ActiveEvent = {
      templateId: "bubblePop",
      tier: 3,
      startWeek: base.week,
      durationWeeks: 13, // short, so it expires fast and the cascade gets going
      flavorText: "",
      targets: [],
      ownerId: "home",
      scope: "domestic",
      severity: 1.25,
    };
    let s: MacroState = { ...base, activeEvents: [seed] };
    const rng = mulberry32(99);
    let maxDepth = 0;
    let minGap = 0;
    let sawBankFromBubble = false;
    let sawSovFromBank = false;
    for (let w = 0; w < 440; w++) {
      s = step(s, decisions(), rng, cfg).state;
      for (const e of s.activeEvents) {
        maxDepth = Math.max(maxDepth, e.chainDepth ?? 0);
        if (e.templateId === "bankFailure" && e.parentTemplateId === "bubblePop")
          sawBankFromBubble = true;
        if (e.templateId === "sovereignCrisis" && e.parentTemplateId === "bankFailure")
          sawSovFromBank = true;
      }
      minGap = Math.min(minGap, s.outputGap);
    }
    expect(sawBankFromBubble).toBe(true); // depth-1 chain fired (bubblePop → bankFailure)
    expect(sawSovFromBank).toBe(true); // depth-2 chain fired (bankFailure → sovereignCrisis)
    expect(maxDepth).toBe(2); // the depth cap held — never a depth-3 event
    expect(minGap).toBeGreaterThan(-0.5); // anchor bounds the cascade — no runaway
    expect(s.outputGap).toBeGreaterThan(minGap + 0.03); // and it recovers off the trough
  });

  it("a sector running hot attracts more credit than a slumping one (procyclical credit)", () => {
    // Same calm state, same RNG, no shocks/events — the only difference is the
    // sector's own (prev) output gap, which the procyclical term keys off.
    const base = createCalmInitialState(noShockConfig);
    const setGap = (s: MacroState, id: string, g: number): MacroState => ({
      ...s,
      sectors: s.sectors.map((sec) =>
        sec.id === id ? { ...sec, outputGap: g } : sec,
      ),
    });
    const d = decisions();
    const hot = step(setGap(base, "housing", 0.04), d, mulberry32(1), noShockConfig).state;
    const cold = step(setGap(base, "housing", -0.04), d, mulberry32(1), noShockConfig).state;
    const hcg = (s: MacroState) =>
      s.sectors.find((x) => x.id === "housing")!.creditGrowth;

    // A booming sector pulls in credit (above trend); a slumping one sheds it.
    expect(hcg(hot)).toBeGreaterThan(hcg(cold));
    expect(hcg(hot)).toBeGreaterThan(0);
    expect(hcg(cold)).toBeLessThan(0);

    // The pull scales with the sector's credit-elasticity: low-elasticity
    // healthcare barely responds to the same gap swing.
    const heaHot = step(setGap(base, "healthcare", 0.04), d, mulberry32(1), noShockConfig).state;
    const heaCold = step(setGap(base, "healthcare", -0.04), d, mulberry32(1), noShockConfig).state;
    const cg = (s: MacroState, id: string) =>
      s.sectors.find((x) => x.id === id)!.creditGrowth;
    const housingSwing = hcg(hot) - hcg(cold);
    const healthcareSwing =
      cg(heaHot, "healthcare") - cg(heaCold, "healthcare");
    expect(housingSwing).toBeGreaterThan(healthcareSwing * 3);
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

  it("a peer running hot hikes its policy rate (shared CB brain, per peer)", () => {
    // Each peer is now a full economy whose central bank runs the shared
    // centralBankPolicy on the peer's own state. Force one peer well above its
    // inflation target (aggregate + every sector), run a few quarters, and verify
    // its CB hikes in response — the Taylor leg of the shared brain, per nation.
    const initial = createCalmInitialState(noShockConfig);
    const idx = 0;
    const startRate = initial.peers[idx]!.policyRate;
    const hot = initial.peers[idx]!.inflationTarget + 0.05; // 5 pp above target
    const hotPeers = initial.peers.map((p, i) =>
      i === idx
        ? {
            ...p,
            inflation: hot,
            inflationExpected: hot,
            sectors: p.sectors.map((s) => ({ ...s, inflation: hot })),
          }
        : p,
    );
    let s: MacroState = { ...initial, peers: hotPeers };
    const rng = mulberry32(80);
    for (let i = 0; i < 6 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    // The overheating peer hiked; the other (calm) peers barely moved — the brain
    // reacts to each nation's own conditions.
    expect(s.peers[idx]!.policyRate).toBeGreaterThan(startRate + 0.005);
    expect(Math.abs(s.peers[1]!.policyRate - initial.peers[1]!.policyRate)).toBeLessThan(0.01);
  });

  it("a peer in deep deflation eases toward the floor", () => {
    // Force a peer into a deflationary depression by hand, then run several
    // quarters and verify its central bank eases (gradually — the shared brain
    // has no crisis damper; that aggressiveness is a Phase 6 personality knob).
    const initial = createCalmInitialState(noShockConfig);
    const idx = 0;
    const startingRate = 0.06; // 6% — well above neutral
    const stressedPeers = initial.peers.map((p, i) =>
      i === idx
        ? {
            ...p,
            inflation: -0.05,
            inflationExpected: -0.03,
            outputGap: -0.08,
            policyRate: startingRate,
            discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
            sectors: p.sectors.map((s) => ({ ...s, inflation: -0.05 })),
          }
        : p,
    );
    let s: MacroState = { ...initial, peers: stressedPeers };
    const rng = mulberry32(900);
    for (let i = 0; i < 6 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions(), rng, noShockConfig).state;
    }
    const peerAfter = s.peers[idx]!;
    // Eased materially toward neutral/the floor (gradual, smoothed).
    expect(startingRate - peerAfter.policyRate).toBeGreaterThan(0.01);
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

  it("FX index stays bounded over decades — the PPP anchor prevents unbounded drift", () => {
    // A persistent home-vs-peer real-rate gap (peers run structurally tighter)
    // compounds multiplicatively through the UIP carry term. Without the PPP
    // mean-reversion this slides the index toward the [0.2, 5.0] clamp over a few
    // decades (observed ~0.30 at 40y); the anchor parks it at a bounded deviation
    // from fair value. Run the realistic config (shocks + live peers) for 40 years
    // UNDER THE FOUNDER BRAIN: with a frozen policy rate this scenario is a 40-year
    // sustained policy error, and post-difficulty-rebalance the economy correctly
    // runs away (30% inflation or a deflationary collapse) — and FX correctly
    // collapses/soars with the price level. The PPP-anchor claim being gated here
    // is about a SANELY-GOVERNED economy, so govern it sanely.
    for (const seed of [1, 7, 42]) {
      const rng = mulberry32(seed);
      let s = createCalmInitialState(DEFAULT_CONFIG, rng);
      for (let q = 0; q < 40 * 4; q++) {
        const d = founderTaylorDecisions(s, DEFAULT_CONFIG);
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, d, rng, DEFAULT_CONFIG).state;
        }
      }
      expect(s.fxIndex).toBeGreaterThan(0.6);
      expect(s.fxIndex).toBeLessThan(1.6);
    }
  });

  it("FX intervention is a standing order — its pressure persists across quarters", () => {
    // A sell-home order held for many quarters keeps the FX index depressed the
    // whole time (vs. the old one-quarter-then-reset behavior), and the stance is
    // carried on state so the UI can restore it like the QE flow.
    const { a: baseline, b: intervened } = runPaired(
      8,
      decisions(),
      decisions({ fxIntervention: 10 }),
      7,
    );
    expect(intervened.fxIndex).toBeLessThan(baseline.fxIndex);
    expect(intervened.fxFlowQuarterly).toBe(10);
  });

  it("selling home accumulates reserves; buying home spends them", () => {
    const sell = runFor(4, decisions({ fxIntervention: 10 }), 3);
    const buy = runFor(4, decisions({ fxIntervention: -10 }), 3);
    expect(sell.fxReserves).toBeGreaterThan(DEFAULT_CONFIG.initialFxReserves);
    expect(buy.fxReserves).toBeLessThan(DEFAULT_CONFIG.initialFxReserves);
    expect(buy.fxReserves).toBeGreaterThan(0); // 40 spent < 100 on hand
  });

  it("FX reserves are finite — a large sustained defense runs dry, then the prop fades as the pushed rate mean-reverts", () => {
    // Buy home aggressively enough to burn the starting reserves within one quarter.
    // Reserves floor at 0 and a crisis event fires. Under the multilateral routing
    // (Phase 1) the defense moves the STORED bilateral rates, so it PERSISTENTLY
    // props home up (unlike the old flow-only model where the index snapped back the
    // instant you stopped). Once the ammunition is gone the prop is no longer
    // reinforced and MEAN-REVERTS back toward fair value over the following years —
    // a currency sliding back, which is the more realistic currency-crisis dynamic.
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(5);
    let exhaustedEvent = false;
    for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
      const r = step(s, decisions({ fxIntervention: -200 }), rng, noShockConfig);
      s = r.state;
      if (r.events.some((e) => e.text.includes("reserves exhausted"))) {
        exhaustedEvent = true;
      }
    }
    expect(s.fxReserves).toBe(0);
    expect(exhaustedEvent).toBe(true);
    // Home was propped artificially STRONG while the defense lasted (buying home).
    const propStrength = s.fxIndex - runFor(1, decisions(), 5).fxIndex;
    expect(propStrength).toBeGreaterThan(0.01);
    // With reserves gone, keep ordering the (now unfunded) defense: no new push
    // lands, and PPP reversion fades the prop back toward where no intervention
    // would have left it.
    for (let q = 0; q < 60; q++) {
      for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
        s = step(s, decisions({ fxIntervention: -200 }), rng, noShockConfig).state;
      }
    }
    expect(Math.abs(s.fxIndex - runFor(61, decisions(), 5).fxIndex)).toBeLessThan(
      propStrength * 0.5,
    );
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

  // Neutral nominal rate: holding here leaves the housing credit cycle (and so
  // the household DTI cycle) at rest, since the real rate sits at r*.
  const NEUTRAL_RATE =
    DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget;

  it("household DTI builds under sustained easing and deleverages under tightening", () => {
    const { a: ease, b: tighten } = runPaired(
      40,
      decisions({ policyRate: NEUTRAL_RATE - 0.03 }),
      decisions({ policyRate: NEUTRAL_RATE + 0.03 }),
      5,
    );
    const anchor = 1.6; // t3 initialDebtToIncome
    const t3Ease = ease.tiers.find((t) => t.id === "t3")!;
    const t3Tighten = tighten.tiers.find((t) => t.id === "t3")!;
    // Builds in a low-rate housing boom, deleverages under tightening.
    expect(t3Ease.debtToIncome).toBeGreaterThan(anchor + 0.05);
    expect(t3Tighten.debtToIncome).toBeLessThan(anchor - 0.05);
    // …but stays inside the soft band (no runaway).
    expect(t3Ease.debtToIncome).toBeLessThan(anchor * 1.5);
    expect(t3Tighten.debtToIncome).toBeGreaterThan(anchor * 0.5);
  });

  it("a DTI-levered economy is more fragile when hiked (the channel feeds the macro)", () => {
    // Two arms identical except the DTI credit cycle: ON (default) vs OFF
    // (gain 0 ⇒ DTI frozen at anchor). With no shocks, ANY divergence is the DTI
    // channel. Easing first builds leverage in the ON arm; the subsequent hike
    // then bites harder there — higher debt service ⇒ higher defaults/stress.
    const offConfig: SimConfig = { ...noShockConfig, householdDtiCreditGain: 0 };
    let on = createCalmInitialState(noShockConfig);
    let off = createCalmInitialState(offConfig);
    const rOn = mulberry32(11);
    const rOff = mulberry32(11);
    const easeRate = NEUTRAL_RATE - 0.015; // above ZLB so leverage builds with cost
    const hikeRate = NEUTRAL_RATE + 0.03;
    for (let i = 0; i < 24 * WEEKS_PER_QUARTER; i++) {
      on = step(on, decisions({ policyRate: easeRate }), rOn, noShockConfig).state;
      off = step(off, decisions({ policyRate: easeRate }), rOff, offConfig).state;
    }
    const t3OnLevered = on.tiers.find((t) => t.id === "t3")!;
    const t3OffFlat = off.tiers.find((t) => t.id === "t3")!;
    // The ON arm actually built leverage above the OFF (frozen) arm.
    expect(t3OnLevered.debtToIncome).toBeGreaterThan(t3OffFlat.debtToIncome + 0.1);
    // Now hike both for a few years and let the leverage bite.
    for (let i = 0; i < 8 * WEEKS_PER_QUARTER; i++) {
      on = step(on, decisions({ policyRate: hikeRate }), rOn, noShockConfig).state;
      off = step(off, decisions({ policyRate: hikeRate }), rOff, offConfig).state;
    }
    const t3OnHiked = on.tiers.find((t) => t.id === "t3")!;
    const t3OffHiked = off.tiers.find((t) => t.id === "t3")!;
    // Higher leverage entering the hike ⇒ higher debt service, defaults, stress.
    expect(t3OnHiked.debtServiceRatio).toBeGreaterThan(t3OffHiked.debtServiceRatio);
    expect(t3OnHiked.defaultRate).toBeGreaterThan(t3OffHiked.defaultRate);
    expect(t3OnHiked.stress).toBeGreaterThan(t3OffHiked.stress);
  });

  it("a tight household DTI cap restrains boom leverage and cushions the later hike", () => {
    // Same DTI credit cycle ON in both arms; the ONLY difference is the macpropru
    // DTI cap — capped at the median tier's anchor (1.6×) vs the default (3.0×,
    // non-binding). The cap should throttle the boom-time build-up, so the capped
    // arm enters the subsequent hike less levered and takes less debt-service /
    // stress damage. Proves the lever transmits through the household channel.
    let capped = createCalmInitialState(noShockConfig);
    let uncapped = createCalmInitialState(noShockConfig);
    const rCap = mulberry32(11);
    const rUncap = mulberry32(11);
    const easeRate = NEUTRAL_RATE - 0.015;
    const hikeRate = NEUTRAL_RATE + 0.03;
    const tightCap = decisions({ policyRate: easeRate, householdDtiCap: 1.6 });
    const looseCap = decisions({ policyRate: easeRate }); // default 3.0 = inert
    for (let i = 0; i < 24 * WEEKS_PER_QUARTER; i++) {
      capped = step(capped, tightCap, rCap, noShockConfig).state;
      uncapped = step(uncapped, looseCap, rUncap, noShockConfig).state;
    }
    const t3Capped = capped.tiers.find((t) => t.id === "t3")!;
    const t3Uncapped = uncapped.tiers.find((t) => t.id === "t3")!;
    // The cap held the median tier's boom leverage well below the uncapped arm.
    expect(t3Capped.debtToIncome).toBeLessThan(t3Uncapped.debtToIncome - 0.05);
    // …while a low-leverage tier with ample headroom (t1, anchor 0.4) is untouched.
    const t1Capped = capped.tiers.find((t) => t.id === "t1")!;
    const t1Uncapped = uncapped.tiers.find((t) => t.id === "t1")!;
    expect(Math.abs(t1Capped.debtToIncome - t1Uncapped.debtToIncome)).toBeLessThan(0.01);
    // Now hike both: the less-levered capped arm takes less debt-service / stress.
    for (let i = 0; i < 8 * WEEKS_PER_QUARTER; i++) {
      capped = step(capped, decisions({ policyRate: hikeRate, householdDtiCap: 1.6 }), rCap, noShockConfig).state;
      uncapped = step(uncapped, decisions({ policyRate: hikeRate }), rUncap, noShockConfig).state;
    }
    const t3CapHiked = capped.tiers.find((t) => t.id === "t3")!;
    const t3UncapHiked = uncapped.tiers.find((t) => t.id === "t3")!;
    expect(t3CapHiked.debtServiceRatio).toBeLessThan(t3UncapHiked.debtServiceRatio);
    expect(t3CapHiked.stress).toBeLessThan(t3UncapHiked.stress);
  });

  it("the household DTI cap is inert at its default (no baseline drift)", () => {
    // At the default 3.0× cap the gate is fully open for every tier in every normal
    // scenario, so an explicit default cap must reproduce the no-cap trajectory bit
    // for bit — guarding against the lever silently shifting the calibrated baseline.
    const easeRate = NEUTRAL_RATE - 0.02;
    const { a: implicit, b: explicitDefault } = runPaired(
      40,
      decisions({ policyRate: easeRate }),
      decisions({ policyRate: easeRate, householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap }),
      7,
    );
    for (const id of ["t1", "t2", "t3", "t4", "t5"] as const) {
      const a = implicit.tiers.find((t) => t.id === id)!;
      const b = explicitDefault.tiers.find((t) => t.id === id)!;
      expect(b.debtToIncome).toBeCloseTo(a.debtToIncome, 10);
    }
  });

  it("a built capital buffer cushions a downturn (countercyclical resilience)", () => {
    // Two arms identical EXCEPT the capital-buffer cushion: ON (default gain) vs OFF
    // (gain 0). BOTH hold the same HIGH capital ratio, so the credit-flow cost is
    // identical — the only difference is whether the accumulated buffer damps the
    // stress→real-rate spread. Build the buffer for ~3y, then take an identical deep-
    // hike slump; the cushioned arm's trough is shallower.
    const offConfig: SimConfig = { ...noShockConfig, capitalBufferCushionGain: 0 };
    let on = createCalmInitialState(noShockConfig);
    let off = createCalmInitialState(offConfig);
    const rOn = mulberry32(7);
    const rOff = mulberry32(7);
    const highCapital = 0.18; // +8 pp above the 10% reference → builds a real buffer
    for (let i = 0; i < 12 * WEEKS_PER_QUARTER; i++) {
      const d = decisions({ capitalRatioMin: highCapital });
      on = step(on, d, rOn, noShockConfig).state;
      off = step(off, d, rOff, offConfig).state;
    }
    let onTrough = 0;
    let offTrough = 0;
    const slumpRate = NEUTRAL_RATE + 0.06;
    for (let i = 0; i < 16 * WEEKS_PER_QUARTER; i++) {
      const d = decisions({ policyRate: slumpRate, capitalRatioMin: highCapital });
      on = step(on, d, rOn, noShockConfig).state;
      off = step(off, d, rOff, offConfig).state;
      if (on.outputGap < onTrough) onTrough = on.outputGap;
      if (off.outputGap < offTrough) offTrough = off.outputGap;
    }
    // The cushioned arm bottoms out higher (shallower trough), by a real margin.
    expect(onTrough).toBeGreaterThan(offTrough);
    expect(onTrough - offTrough).toBeGreaterThan(0.002);
  });

  it("the capital buffer is inert at the default capital ratio", () => {
    // At capitalRatioMin = the reference, the buffer never rises above it, so the
    // cushion factor is 1 regardless of gain — a default-capital run is identical with
    // the cushion ON (gain 3) or OFF (gain 0), even through a stressed slump. Guards the
    // baseline + spiral floor against drift.
    const offConfig: SimConfig = { ...noShockConfig, capitalBufferCushionGain: 0 };
    let on = createCalmInitialState(noShockConfig);
    let off = createCalmInitialState(offConfig);
    const rOn = mulberry32(9);
    const rOff = mulberry32(9);
    const slump = decisions({ policyRate: NEUTRAL_RATE + 0.05 });
    for (let i = 0; i < 40 * WEEKS_PER_QUARTER; i++) {
      on = step(on, slump, rOn, noShockConfig).state;
      off = step(off, slump, rOff, offConfig).state;
    }
    expect(on.outputGap).toBeCloseTo(off.outputGap, 10);
    expect(on.financialStress).toBeCloseTo(off.financialStress, 10);
  });

  it("precautionary saving rises in a recession and deepens the gap (paradox of thrift)", () => {
    // Two arms, identical sustained tightening: ON (default) vs OFF (the
    // saving→gap drag disabled). The tightening opens a negative gap; saving rises
    // in both, but only the ON arm feeds that back into a deeper gap.
    const offConfig: SimConfig = { ...noShockConfig, precautionarySavingGapElasticity: 0 };
    let on = createCalmInitialState(noShockConfig);
    let off = createCalmInitialState(offConfig);
    const rOn = mulberry32(5);
    const rOff = mulberry32(5);
    const hike = decisions({ policyRate: NEUTRAL_RATE + 0.045 });
    for (let i = 0; i < 16 * WEEKS_PER_QUARTER; i++) {
      on = step(on, hike, rOn, noShockConfig).state;
      off = step(off, hike, rOff, offConfig).state;
    }
    const t3on = on.tiers.find((t) => t.id === "t3")!;
    // Precautionary motive fired: middle-tier saving is up off its baseline.
    expect(t3on.savingRate).toBeGreaterThan(paramsForTier("t3").savingsRate + 0.005);
    // It's a recession, and the paradox-of-thrift drag makes the ON arm's gap
    // strictly deeper than the otherwise-identical OFF arm.
    expect(on.outputGap).toBeLessThan(0);
    expect(on.outputGap).toBeLessThan(off.outputGap);
  });

  it("precautionary saving reverts to baseline once the gap closes", () => {
    // Open a gap with a MODERATE (in-tolerance) tightening, then hold at neutral long
    // enough for the gap to close — saving should mean-revert back toward baseline. The
    // tightening is deliberately moderate (+2.5pp): a bigger/longer one would now be a
    // sustained policy error that craters credibility (the difficulty rework) and the
    // economy couldn't cleanly recover — a different dynamic than this no-ratchet test.
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(5);
    const hikeRate = NEUTRAL_RATE + 0.025;
    for (let i = 0; i < 8 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions({ policyRate: hikeRate }), rng, noShockConfig).state;
    }
    const savingInSlump = s.tiers.find((t) => t.id === "t3")!.savingRate;
    expect(savingInSlump).toBeGreaterThan(paramsForTier("t3").savingsRate + 0.005);
    for (let i = 0; i < 30 * WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions({ policyRate: NEUTRAL_RATE }), rng, noShockConfig).state;
    }
    // Back near baseline once the economy has recovered (no ratchet).
    const t3 = s.tiers.find((t) => t.id === "t3")!;
    expect(Math.abs(t3.savingRate - paramsForTier("t3").savingsRate)).toBeLessThan(0.01);
  });

  it("debt-service ratio is realistic, rises on hikes for the middle tier, flat for the net-saver top tier", () => {
    const calm = runFor(
      20,
      decisions({ policyRate: NEUTRAL_RATE }),
      3,
    );
    const t3calm = calm.tiers.find((t) => t.id === "t3")!;
    // Middle tier sits in the realistic ~8–15% BIS band, not the old ~1% proxy.
    expect(t3calm.debtServiceRatio).toBeGreaterThan(0.08);
    expect(t3calm.debtServiceRatio).toBeLessThan(0.18);

    // Short horizon: the rate pass-through dominates before deleveraging kicks in.
    // (Over a MUCH longer hike, DTI deleverages and — because the realistic DSR is
    // leverage-dominated via amortization — debt service can fall back below
    // baseline, the GFC "debt shrank faster than rates rose" pattern. That's
    // intended; here we test the near-term pass-through.)
    const { a: hold, b: hike } = runPaired(
      3,
      decisions({ policyRate: NEUTRAL_RATE }),
      decisions({ policyRate: NEUTRAL_RATE + 0.03 }),
      4,
    );
    const t3 = (s: typeof hold) => s.tiers.find((t) => t.id === "t3")!.debtServiceRatio;
    const t5 = (s: typeof hold) => s.tiers.find((t) => t.id === "t5")!.debtServiceRatio;
    // A hike raises the leveraged middle tier's debt service in the near term…
    expect(t3(hike)).toBeGreaterThan(t3(hold) + 0.003);
    // …but the net-saver top tier's is ~flat-to-down (savings income offsets it),
    // so it never becomes a new source of hike stress.
    expect(t5(hike)).toBeLessThanOrEqual(t5(hold) + 0.003);
  });

  it("effective debt rate lags a policy hike (fixed-rate lock-in)", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(7);
    const hikeRate = NEUTRAL_RATE + 0.04;
    for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
      s = step(s, decisions({ policyRate: hikeRate }), rng, noShockConfig).state;
    }
    // After one quarter the middle tier's effective debt rate has started moving
    // toward the policy rate but is nowhere near fully repriced — the lock-in lag.
    const t3 = s.tiers.find((t) => t.id === "t3")!;
    expect(t3.effectiveRate).toBeGreaterThan(DEFAULT_CONFIG.initialPolicyRate + 0.005);
    expect(t3.effectiveRate).toBeLessThan(hikeRate - 0.005);
  });

  it("income shares stay near their anchors (and sum to 1) in calm", () => {
    const s = runFor(
      40,
      decisions({ policyRate: NEUTRAL_RATE }),
      3,
    );
    expect(Math.abs(s.tiers.reduce((a, t) => a + t.incomeShare, 0) - 1)).toBeLessThan(1e-9);
    for (const t of s.tiers) {
      expect(Math.abs(t.incomeShare - paramsForTier(t.id).incomeShare)).toBeLessThan(0.01);
    }
  });

  it("a sustained equity boom shifts income share to the top (asset/inequality channel)", () => {
    // Drive stepTiers directly with a fixed equity-gap signal (boom vs crash).
    const base = createCalmInitialState(noShockConfig).tiers;
    const ctx = (equityGap: number) => ({
      policyRate: NEUTRAL_RATE,
      aggregateOutputGap: 0,
      trendWeeklyGrowth: DEFAULT_CONFIG.potentialGrowthAnnual / 4 / WEEKS_PER_QUARTER,
      initialPolicyRate: DEFAULT_CONFIG.initialPolicyRate,
      housingLeverageDeviation: 0,
      housingCreditNet: 0,
      equityGap,
      dtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
    });
    let boom = base;
    let crash = base;
    for (let i = 0; i < 40 * WEEKS_PER_QUARTER; i++) {
      boom = stepTiers(boom, ctx(0.3), noShockConfig);
      crash = stepTiers(crash, ctx(-0.3), noShockConfig);
    }
    const top = (ts: readonly { id: string; incomeShare: number }[]) =>
      ts.find((t) => t.id === "t5")!.incomeShare;
    const gini = (ts: readonly { incomeShare: number }[]) =>
      giniFromShares(ts.map((t) => t.incomeShare));
    // An asset boom shifts income share to the equity-owning top and widens the Gini.
    expect(top(boom)).toBeGreaterThan(top(crash) + 0.01);
    expect(gini(boom)).toBeGreaterThan(gini(crash));
    // Still a valid distribution.
    for (const ts of [boom, crash]) {
      expect(Math.abs(ts.reduce((a, t) => a + t.incomeShare, 0) - 1)).toBeLessThan(1e-9);
    }
  });

  it("all household mechanisms compose: invariants hold over long events-ON runs", () => {
    // Integration guard: run the full stack (DTI cycle, precautionary saving,
    // unified DSR, evolving shares) together under a Taylor lean with events on,
    // and assert nothing breaks an invariant or produces a cartoon value.
    for (let seed = 0; seed < 12; seed++) {
      const rng = mulberry32(seed);
      let s = createCalmInitialState();
      for (let q = 0; q < 30 * 4; q++) {
        const rate = Math.max(
          0,
          NEUTRAL_RATE +
            1.3 * (s.inflation - DEFAULT_CONFIG.initialInflationTarget) +
            0.4 * s.outputGap,
        );
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, decisions({ policyRate: rate }), rng, DEFAULT_CONFIG).state;
        }
        // Income shares are always a valid distribution.
        expect(Math.abs(s.tiers.reduce((a, t) => a + t.incomeShare, 0) - 1)).toBeLessThan(1e-6);
        for (const t of s.tiers) {
          const p = paramsForTier(t.id);
          for (const v of [t.debtToIncome, t.debtServiceRatio, t.defaultRate, t.savingRate, t.incomeIndex, t.consumptionIndex, t.effectiveRate, t.incomeShare, t.stress]) {
            expect(Number.isFinite(v)).toBe(true);
          }
          // DTI stays inside its soft band; DSR realistic; default capped; saving
          // one-sided above baseline.
          expect(t.debtToIncome).toBeGreaterThan(0.4 * p.initialDebtToIncome);
          expect(t.debtToIncome).toBeLessThan(1.6 * p.initialDebtToIncome);
          expect(t.debtServiceRatio).toBeLessThan(0.4);
          expect(t.defaultRate).toBeLessThanOrEqual(0.5 + 1e-9);
          expect(t.savingRate).toBeGreaterThanOrEqual(p.savingsRate - 1e-6);
        }
      }
    }
  });

  it("household DTI holds near its anchor at neutral with no shocks", () => {
    const s = runFor(
      40,
      decisions({ policyRate: NEUTRAL_RATE }),
      3,
    );
    // Each tier's DTI should sit within a few % of its frozen anchor — the credit
    // cycle is at rest in steady state (no spurious drift).
    for (const t of s.tiers) {
      const anchor = paramsForTier(t.id).initialDebtToIncome;
      expect(Math.abs(t.debtToIncome - anchor)).toBeLessThan(0.03 * anchor + 0.01);
    }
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
        reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices + 0.02, // +200 bp
      }),
      rng,
      noShockConfig,
    ).state;
    const pulseStress = s.financialStress;
    expect(pulseStress).toBeGreaterThan(0.1);

    // Now hold rates flat for a quarter and watch it decay.
    const hold = decisions({
      reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices + 0.02,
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

  // (Removed) The telegraphed-discount, guidance-miss-pulse, and supersede-pulse
  // stress tests are gone with the redesign (single-announcement guidance removed).
  // The surprise→stress mechanic that replaces them lands in MVP Stage 3.

  it("small reserve-ratio nudges below threshold cause no measurable stress pulse", () => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(141);
    // 20 bp move — under the 25 bp small-move threshold.
    s = step(
      s,
      decisions({
        reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices + 0.002,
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
    const d = decisions({ policyRate: neutral });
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

describe("surprise → stress / credibility (forward-guidance MVP Stage 3)", () => {
  const cur0 = DEFAULT_CONFIG.initialPolicyRate;

  // From calm (week 0 = Q1): optionally publish a schedule telegraphing a move next
  // quarter, hold the rate through Q1, then hike `hikeBp` at the Q2 boundary.
  function hikeRun(
    telegraphBp: number | null,
    hikeBp: number,
    seed: number,
  ): MacroState {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(seed);
    s = step(
      s,
      decisions({
        guidance:
          telegraphBp !== null
            ? { adjustments: [{ atQuarter: 1, delta: telegraphBp / 10000 }] }
            : null,
      }),
      rng,
      noShockConfig,
    ).state;
    for (let i = 0; i < WEEKS_PER_QUARTER - 1; i++) {
      s = step(s, decisions({ guidance: null }), rng, noShockConfig).state;
    }
    const r = cur0 + hikeBp / 10000;
    return step(
      s,
      decisions({
        policyRate: r,
        guidance: null,
      }),
      rng,
      noShockConfig,
    ).state;
  }

  it("an un-telegraphed hike spikes stress; a telegraphed one barely does", () => {
    const untelegraphed = hikeRun(null, 100, 5);
    const telegraphed = hikeRun(100, 100, 5); // scheduled +100bp next quarter
    expect(untelegraphed.financialStress).toBeGreaterThan(
      telegraphed.financialStress + 0.1,
    );
  });

  it("surprise can't be fully zeroed — a telegraphed move still leaves residual stress", () => {
    const telBig = hikeRun(400, 400, 6); // perfectly telegraph a 400bp move
    const unBig = hikeRun(null, 400, 6);
    expect(telBig.financialStress).toBeGreaterThan(0); // floor: never free
    expect(telBig.financialStress).toBeLessThan(unBig.financialStress);
  });

  it("an un-telegraphed move costs more credibility than a telegraphed one", () => {
    const untelegraphed = hikeRun(null, 200, 7);
    const telegraphed = hikeRun(200, 200, 7);
    expect(untelegraphed.credibility).toBeLessThan(telegraphed.credibility);
  });

  it("re-timing a scheduled move is NOT double-counted (A1: surprise vs absolute level)", () => {
    // Publish at Q1 a single +100bp move scheduled for Q3 (atQuarter 2), then deliver it
    // a quarter EARLY (Q2) and HOLD through Q3. The old delta-anchored surprise dinged
    // TWICE — once for the early move, then again at Q3 because the still-pending delta
    // re-anchored to the now-higher rate and "demanded" the move a second time. Scored
    // against the ABSOLUTE announced level, Q3 finds the rate exactly where the path
    // promised, so there is no phantom second ding.
    const move = 0.01; // +100bp, clears the 25bp dead-band
    const rng = mulberry32(3);
    const runQuarter = (s: MacroState, d: Decisions): MacroState => {
      let c = s;
      for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
        c = step(c, d, rng, noShockConfig).state;
      }
      return c;
    };

    let s = createCalmInitialState(noShockConfig); // week 0 = Q1
    // Q1: publish the schedule (move at atQuarter 2 = Q3); rate held at cur0.
    s = runQuarter(
      s,
      decisions({ guidance: { adjustments: [{ atQuarter: 2, delta: move }] } }),
    );
    const credAfterQ1 = s.credibility;
    // Q2: deliver the move a quarter EARLY — a genuine surprise.
    s = runQuarter(s, decisions({ policyRate: cur0 + move }));
    const credAfterQ2 = s.credibility;
    // Q3 (the originally-scheduled quarter): hold at the delivered level = the announced
    // level for Q3. No further surprise → in calm, credibility drifts back UP, not down.
    s = runQuarter(s, decisions({ policyRate: cur0 + move }));
    const credAfterQ3 = s.credibility;

    const earlyDing = credAfterQ1 - credAfterQ2; // the one real surprise (early move)
    const q3Change = credAfterQ2 - credAfterQ3; // must NOT be a comparable second ding
    expect(earlyDing).toBeGreaterThan(0); // the early move cost credibility
    expect(q3Change).toBeLessThan(earlyDing * 0.25); // no phantom ding at Q3
  });

  it("a 25bp surprise registers, sub-linearly (A2: convex, dead-band-light cred nick)", () => {
    // hikeRun(null, …) publishes no path ⇒ the hike is a raw un-telegraphed surprise.
    const c0 = hikeRun(null, 0, 9).credibility; // no move — drift-only baseline
    const loss25 = c0 - hikeRun(null, 25, 9).credibility;
    const loss50 = c0 - hikeRun(null, 50, 9).credibility;
    // A 25bp surprise now costs SOME credibility (under the old 25bp dead-band it was free).
    expect(loss25).toBeGreaterThan(0);
    // …but the response is CONVEX: a 50bp surprise costs disproportionately more than 2×
    // (quadratic ⇒ ~4×) — i.e. a 25bp is well under half the cost of a 50bp.
    expect(loss50).toBeGreaterThan(loss25 * 2.5);
  });
});

describe("A3 shock-forgiveness (extreme-event-gated, partial)", () => {
  // evHome's shocks are weekly; a tier-3 pandemic's per-quarter hit is demand −2.2% /
  // supply +0.8%, arriving as catalogValue/13 each week. shockForgiveness rescales ×13.
  const weekly = (perQuarter: number) => perQuarter / WEEKS_PER_QUARTER;
  const evWith = (demandPerQ: number, supplyPerQ: number) => ({
    ...NEUTRAL_HOME,
    demandShock: weekly(demandPerQ),
    supplyShock: weekly(supplyPerQ),
  });

  it("forgives part of the nick under a systemic (pandemic-class) shock", () => {
    const f = shockForgiveness(evWith(-0.022, 0.008), DEFAULT_CONFIG); // tier-3 pandemic
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(1); // partial — a forced deviation still stings
  });

  it("forgives NOTHING for a moderate adverse event (extreme-only)", () => {
    // tier-2-scale hit (≈0.011 < the 0.015 systemic threshold)
    expect(shockForgiveness(evWith(-0.008, 0.003), DEFAULT_CONFIG)).toBe(0);
  });

  it("forgives NOTHING for a boom (demand+, supply− — the opposite signs)", () => {
    expect(shockForgiveness(evWith(0.005, -0.005), DEFAULT_CONFIG)).toBe(0);
  });

  it("forgives NOTHING in calm conditions", () => {
    expect(shockForgiveness(NEUTRAL_HOME, DEFAULT_CONFIG)).toBe(0);
  });
});

describe("annual rate-path assessment cadence (Q1-aligned)", () => {
  it("path is revisable only in Q1 (off-cycle revisions ignored)", () => {
    const rng = mulberry32(11);
    const rq = (s: MacroState, d: Decisions): MacroState => {
      let c = s;
      for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
        c = step(c, d, rng, noShockConfig).state;
      }
      return c;
    };
    const revise = (delta: number): Decisions =>
      decisions({ guidance: { adjustments: [{ atQuarter: 2, delta }] } });

    let s = createCalmInitialState(noShockConfig); // week 0 = Q1
    // Q1 → honored.
    s = rq(s, revise(0.01));
    expect(s.guidance.adjustments[0]?.delta).toBeCloseTo(0.01);
    expect(s.guidance.revisionCount).toBe(1);
    // Q2 → ignored (locked between assessments).
    s = rq(s, revise(0.02));
    expect(s.guidance.adjustments[0]?.delta).toBeCloseTo(0.01); // unchanged
    expect(s.guidance.revisionCount).toBe(1);
    // Q3, Q4 hold, then the next Q1 → honored again.
    s = rq(s, decisions());
    s = rq(s, decisions());
    s = rq(s, revise(0.02));
    expect(s.guidance.adjustments[0]?.delta).toBeCloseTo(0.02);
    expect(s.guidance.revisionCount).toBe(2);
  });
});

describe("crisis vulnerability gate (state → multiplier)", () => {
  it("rises with fragility, is floored + capped, and is the SAME function for any nation", () => {
    const base = createCalmInitialState(DEFAULT_CONFIG);
    const healthy = <T extends { credibility: number; sectors: readonly { leverage: number }[] }>(n: T) =>
      ({ ...n, credibility: 0.95, sectors: n.sectors.map((s) => ({ ...s, leverage: s.leverage * 0.9 })) }) as T;
    const fragile = <T extends { credibility: number; sectors: readonly { leverage: number }[] }>(n: T) =>
      ({ ...n, credibility: 0.5, sectors: n.sectors.map((s) => ({ ...s, leverage: s.leverage * 1.7 })) }) as T;

    // Home: fragility raises the multiplier substantially.
    const vHealthy = crisisVulnerability(healthy(base), DEFAULT_CONFIG);
    const vFragile = crisisVulnerability(fragile(base), DEFAULT_CONFIG);
    expect(vFragile).toBeGreaterThan(vHealthy + 1);
    expect(vHealthy).toBeGreaterThanOrEqual(DEFAULT_CONFIG.crisisVulnFloor);
    expect(vFragile).toBeLessThanOrEqual(DEFAULT_CONFIG.crisisVulnCap);

    // The identical function applied to a peer (no home special-case) is monotonic too.
    const peer = base.peers[0]!;
    expect(crisisVulnerability(fragile(peer), DEFAULT_CONFIG)).toBeGreaterThan(
      crisisVulnerability(healthy(peer), DEFAULT_CONFIG),
    );
  });
});

describe("warranted rate (Taylor benchmark for policy-error erosion)", () => {
  const cfg = DEFAULT_CONFIG;
  const T = cfg.initialInflationTarget;
  it("equals neutral nominal at target & zero gap", () => {
    expect(warrantedRate(T, 0, T, cfg)).toBeCloseTo(cfg.neutralRealRate + T, 6);
  });
  it("rises with hot inflation + a positive gap (standard Taylor)", () => {
    expect(warrantedRate(0.05, 0.02, T, cfg)).toBeGreaterThan(cfg.neutralRealRate + T);
  });
  it("is clamped at the nominal floor in a deep deflationary slump (ZLB ≠ error)", () => {
    expect(warrantedRate(-0.05, -0.1, T, cfg)).toBe(cfg.nominalRateFloor);
  });
});

describe("policy-error credibility erosion (difficulty rebalance, step 1)", () => {
  const runHold = (rate: number, quarters: number): number => {
    let s = createCalmInitialState(noShockConfig);
    const rng = mulberry32(3);
    for (let q = 0; q < quarters; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(
          s,
          decisions({ policyRate: rate, guidance: { adjustments: [] } }),
          rng,
          noShockConfig,
        ).state;
      }
    }
    return s.credibility;
  };

  it("a wildly-off stance craters credibility; a sensible one keeps it", () => {
    const sensible = runHold(DEFAULT_CONFIG.initialPolicyRate, 16); // ≈ warranted in calm
    const reckless = runHold(0, 16); // 0% into a calm/hot economy — a huge sustained error
    expect(sensible).toBeGreaterThan(0.7); // sensible play stays credible (no erosion)
    expect(reckless).toBeLessThan(sensible - 0.3); // recklessness costs ≥30pp of credibility
  });
});
