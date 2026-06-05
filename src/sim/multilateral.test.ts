import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { createCalmInitialState } from "./init";
import { computeNationTrade } from "./peerStep";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { CountryEconomy, Decisions, MacroState } from "./types";

// Tests for the multilateral-FX / trade rework, grown phase by phase.

const NEUTRAL =
  DEFAULT_CONFIG.neutralRealRate + DEFAULT_CONFIG.initialInflationTarget;

function decisions(fxIntervention: number): Decisions {
  return {
    policyRate: NEUTRAL,
    discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
    reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
    householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
    fxIntervention,
  };
}

function run(fxIntervention: number, quarters: number): MacroState {
  let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(31));
  const rng = mulberry32(31 * 1_000_003);
  const d = decisions(fxIntervention);
  for (let q = 0; q < quarters; q++) {
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      s = step(s, d, rng, DEFAULT_CONFIG, NEUTRAL_MODIFIERS).state;
    }
  }
  return s;
}

describe("Phase 1 — home FX intervention routes through bilateral cross-rates", () => {
  it("selling home moves the peer cross-rates (were frozen before) and weakens home's index", () => {
    const none = run(0, 8);
    const selling = run(40, 8); // sustained sell-home intervention

    // The cross-rates actually MOVE now (the old disconnect: intervening cratered
    // home's index but left every fxVsHome line frozen).
    const moved = selling.peers.some(
      (p, i) => Math.abs(p.fxVsHome - none.peers[i]!.fxVsHome) > 1e-6,
    );
    expect(moved).toBe(true);

    // Selling home weakens it, so on net peers are STRONGER vs home (higher
    // fxVsHome) and home's own effective index is LOWER.
    const avgPeerFx = (s: MacroState) =>
      s.peers.reduce((a, p) => a + p.fxVsHome, 0) / s.peers.length;
    expect(avgPeerFx(selling)).toBeGreaterThan(avgPeerFx(none));
    expect(selling.fxIndex).toBeLessThan(none.fxIndex);
  });

  it("buying home strengthens its index and pushes peers weaker vs home", () => {
    const none = run(0, 8);
    const buying = run(-40, 8); // sustained buy-home defense (spends reserves)
    const avgPeerFx = (s: MacroState) =>
      s.peers.reduce((a, p) => a + p.fxVsHome, 0) / s.peers.length;
    // Buying home strengthens it: peers weaker vs home, home index higher.
    expect(avgPeerFx(buying)).toBeLessThan(avgPeerFx(none));
    expect(buying.fxIndex).toBeGreaterThan(none.fxIndex);
  });
});

// Minimal nation stub carrying only the fields computeNationTrade reads.
function nation(
  fxVsHome: number,
  outputGap: number,
  gdpShareVsHome: number,
  openness: number,
): CountryEconomy {
  return {
    fxVsHome,
    outputGap,
    profile: { gdpShareVsHome, openness },
  } as unknown as CountryEconomy;
}
const HOME = (gap = 0) => nation(1.0, gap, 1.0, 0.15);

describe("Phase 2 — peer FX feeds its own output (computeNationTrade)", () => {
  it("a strong own currency DRAGS net exports; a weak one boosts them", () => {
    const strong = computeNationTrade(nation(1.5, 0, 0.4, 0.1), [HOME()], DEFAULT_CONFIG);
    const weak = computeNationTrade(nation(0.7, 0, 0.4, 0.1), [HOME()], DEFAULT_CONFIG);
    // effIndex > 1 = stronger than partners (matches home's orientation).
    expect(strong.effIndex).toBeGreaterThan(1);
    expect(weak.effIndex).toBeLessThan(1);
    // Sign parity with computeHomeTrade: a stronger own currency drags net exports.
    expect(strong.netExportsContribution).toBeLessThan(0);
    expect(weak.netExportsContribution).toBeGreaterThan(0);
  });

  it("a booming trading partner pulls a nation's net exports up", () => {
    const flat = computeNationTrade(nation(1.0, 0, 0.4, 0.1), [HOME(0)], DEFAULT_CONFIG);
    const boom = computeNationTrade(nation(1.0, 0, 0.4, 0.1), [HOME(0.05)], DEFAULT_CONFIG);
    expect(boom.netExportsContribution).toBeGreaterThan(flat.netExportsContribution);
  });

  it("peer↔peer contagion (Phase 3): a booming FOREIGN partner (not home) pulls exports", () => {
    const calm = computeNationTrade(
      nation(1.0, 0, 0.4, 0.1),
      [HOME(0), nation(1.0, 0, 0.5, 0.18)],
      DEFAULT_CONFIG,
    );
    const partnerBoom = computeNationTrade(
      nation(1.0, 0, 0.4, 0.1),
      [HOME(0), nation(1.0, 0.05, 0.5, 0.18)], // the other peer booms
      DEFAULT_CONFIG,
    );
    expect(partnerBoom.netExportsContribution).toBeGreaterThan(
      calm.netExportsContribution,
    );
  });

  it("the channel is live: turning the trade elasticities off changes peer gaps", () => {
    const runCfg = (cfg: SimConfig): MacroState => {
      let s = createCalmInitialState(cfg, mulberry32(77));
      const rng = mulberry32(77 * 1_000_003);
      const d = decisions(0);
      for (let q = 0; q < 20; q++) {
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, d, rng, cfg, NEUTRAL_MODIFIERS).state;
        }
      }
      return s;
    };
    const on = runCfg(DEFAULT_CONFIG);
    const off = runCfg({
      ...DEFAULT_CONFIG,
      tradePeerGapElasticity: 0,
      tradeFxElasticity: 0,
    });
    const moved = on.peers.some(
      (p, i) => Math.abs(p.outputGap - off.peers[i]!.outputGap) > 1e-6,
    );
    expect(moved).toBe(true);
  });
});

describe("events ON: the two-layer roll is peer-order-independent", () => {
  // The events-overhaul ACCEPTANCE GATE. This test used to run with events OFF because
  // the old peerTargetCount `splice` over an unsorted peer array was order-dependent —
  // reversing the peers changed which peer a war/coup hit. The overhaul fixed it: domestic
  // events roll per nation on id-salted sub-streams, and international counterparties are
  // drawn from an id-SORTED pool. So with events ON, reversing the peer array must now
  // leave every nation's trajectory identical. (Tiny diffs are float sum-reorder noise.)
  const EVENTS_ON: SimConfig = DEFAULT_CONFIG;
  it("each peer by id + worldDemandGap are invariant under peer reversal (events ON)", () => {
    const stepWorld = (reverse: boolean): MacroState => {
      const base = createCalmInitialState(EVENTS_ON, mulberry32(55));
      let s: MacroState = reverse ? { ...base, peers: [...base.peers].reverse() } : base;
      const rng = mulberry32(55 * 1_000_003);
      for (let q = 0; q < 12; q++) {
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, decisions(0), rng, EVENTS_ON, NEUTRAL_MODIFIERS).state;
        }
      }
      return s;
    };
    const normal = stepWorld(false);
    const reversed = stepWorld(true);
    expect(reversed.worldDemandGap).toBeCloseTo(normal.worldDemandGap, 9);
    expect(reversed.outputGap).toBeCloseTo(normal.outputGap, 9); // home too
    for (const p of normal.peers) {
      const r = reversed.peers.find((q) => q.id === p.id)!;
      expect(r.fxIndex).toBeCloseTo(p.fxIndex, 9);
      expect(r.fxVsHome).toBeCloseTo(p.fxVsHome, 9);
      expect(r.outputGap).toBeCloseTo(p.outputGap, 9);
      expect(r.inflation).toBeCloseTo(p.inflation, 9);
    }
  });

  it("amplified CHAINING stays peer-order-invariant, incl. multi-same-owner expiry ticks (Phase 6)", () => {
    // The default gate above runs short at default rates and may never hit a tick where TWO
    // of the same owner's events expire together — the exact case exercising the shared
    // per-owner chain stream across multiple parents. Crank event throughput, chain odds, and
    // depth so cascades + simultaneous same-owner expiries are common, run long, and assert
    // reversing the peer array still leaves every nation byte-identical.
    const AMPLIFIED: SimConfig = {
      ...DEFAULT_CONFIG,
      eventTriggerMultiplier: 6,
      domesticEventBudgetPerQuarter: DEFAULT_CONFIG.domesticEventBudgetPerQuarter * 4,
      chainProbabilityScale: 50, // FORCE every eligible chain → max-stress the chain code path
      maxChainDepth: 3,
    };
    const stepWorld = (reverse: boolean): { s: MacroState; maxDepthSeen: number } => {
      const base = createCalmInitialState(AMPLIFIED, mulberry32(73));
      let s: MacroState = reverse ? { ...base, peers: [...base.peers].reverse() } : base;
      const rng = mulberry32(73 * 1_000_003);
      let maxDepthSeen = 0;
      for (let q = 0; q < 30; q++) {
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, decisions(0), rng, AMPLIFIED, NEUTRAL_MODIFIERS).state;
          for (const e of s.activeEvents)
            maxDepthSeen = Math.max(maxDepthSeen, e.chainDepth ?? 0);
        }
      }
      return { s, maxDepthSeen };
    };
    const normal = stepWorld(false);
    const reversed = stepWorld(true);
    // Non-vacuous: the amplified config actually produced chained (depth ≥ 1) events.
    expect(normal.maxDepthSeen).toBeGreaterThanOrEqual(1);
    expect(reversed.s.outputGap).toBeCloseTo(normal.s.outputGap, 9);
    expect(reversed.s.inflation).toBeCloseTo(normal.s.inflation, 9);
    expect(reversed.s.worldDemandGap).toBeCloseTo(normal.s.worldDemandGap, 9);
    for (const p of normal.s.peers) {
      const r = reversed.s.peers.find((q) => q.id === p.id)!;
      expect(r.outputGap).toBeCloseTo(p.outputGap, 9);
      expect(r.inflation).toBeCloseTo(p.inflation, 9);
      expect(r.fxVsHome).toBeCloseTo(p.fxVsHome, 9);
    }
  });
});

describe("Phase 6 — world-demand → commodity coupling", () => {
  // Commodity noise off, the demand coupling ON (DEFAULT gain), so commodityShock
  // moves only via the world-demand term.
  const CFG: SimConfig = {
    ...DEFAULT_CONFIG,
    demandShockSigma: 0,
    supplyShockSigma: 0,
    equityNoiseSigma: 0,
    tpShockSigma: 0,
    levelShockSigma: 0,
    sectorShockMultiplier: 0,
    commodityShockSigma: 0,
    commodityCycleSigma: 0,
    peerInitGapSigma: 0,
    peerInitInflationSigma: 0,
    peerInitFxSigma: 0,
    peerInitSizeSigma: 0,
    eventTriggerMultiplier: 0,
  };
  const allGaps = (g: number): MacroState => {
    const base = createCalmInitialState(CFG, mulberry32(5));
    return { ...base, outputGap: g, peers: base.peers.map((p) => ({ ...p, outputGap: g })) };
  };
  const stepWeeks = (s: MacroState, weeks: number): MacroState => {
    const rng = mulberry32(5 * 1_000_003);
    let cur = s;
    for (let w = 0; w < weeks; w++) cur = step(cur, decisions(0), rng, CFG, NEUTRAL_MODIFIERS).state;
    return cur;
  };

  it("a global boom lifts commodity prices; a global slump crashes them", () => {
    // One tick after the impulse, worldDemandGap still equals the injected gap.
    const boom = stepWeeks(allGaps(0.05), 1);
    const slump = stepWeeks(allGaps(-0.05), 1);
    expect(boom.commodityShock).toBeGreaterThan(0);
    expect(slump.commodityShock).toBeLessThan(0);
    expect(boom.commodityShock).toBeGreaterThan(slump.commodityShock);
  });

  it("the demand→commodity loop DECAYS (no amplification/oscillation)", () => {
    // A one-off global-gap impulse: as the gaps mean-revert the commodity-price
    // response fades, it does not grow or oscillate (the loop gain is ≪ 1).
    const early = stepWeeks(allGaps(0.05), 1).commodityShock;
    const late = stepWeeks(allGaps(0.05), 200).commodityShock;
    expect(Math.abs(late)).toBeLessThan(Math.abs(early));
  });
});

describe("Phase 5 — currency war stays bounded", () => {
  // No-shock so we isolate the intervention/war dynamics.
  const CFG: SimConfig = {
    ...DEFAULT_CONFIG,
    demandShockSigma: 0,
    supplyShockSigma: 0,
    equityNoiseSigma: 0,
    tpShockSigma: 0,
    levelShockSigma: 0,
    sectorShockMultiplier: 0,
    commodityShockSigma: 0,
    commodityCycleSigma: 0,
    peerInitGapSigma: 0,
    peerInitInflationSigma: 0,
    peerInitFxSigma: 0,
    peerInitSizeSigma: 0,
    eventTriggerMultiplier: 0,
  };
  const maxDev = (s: MacroState) =>
    Math.max(...s.peers.map((p) => Math.abs(p.fxVsHome - p.fxAnchor) / p.fxAnchor));

  it("absurd sustained intervention pins the clamp without breaking the sim, then mean-reverts", () => {
    let s = createCalmInitialState(CFG, mulberry32(3));
    const rng = mulberry32(3 * 1_000_003);
    // Home sells its own currency relentlessly for 40 quarters — managed-float peers
    // fight back via their own (lagged, capped) intervention: a currency war.
    for (let q = 0; q < 40; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(s, decisions(80), rng, CFG, NEUTRAL_MODIFIERS).state;
      }
    }
    // Even when cross-rates pin at the [0.2,5.0] band, the sim stays HEALTHY and
    // finite — PPP + reserves + the clamp keep the positive war loop bounded.
    for (const p of s.peers) {
      expect(Number.isFinite(p.fxVsHome)).toBe(true);
      expect(p.fxVsHome).toBeGreaterThanOrEqual(0.2);
      expect(p.fxVsHome).toBeLessThanOrEqual(5.0);
      expect(p.inflation).toBeLessThan(0.15); // no cartoon inflation
      expect(p.outputGap).toBeGreaterThan(-0.2); // no runaway slump
      expect(p.fxReserves).toBeLessThan(2000); // reserves don't ratchet away
    }
    const warEndDev = maxDev(s);
    expect(warEndDev).toBeGreaterThan(0.1); // the war DID move the rates
    // Stop intervening: the pushed cross-rates mean-revert back toward anchor.
    for (let q = 0; q < 40; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(s, decisions(0), rng, CFG, NEUTRAL_MODIFIERS).state;
      }
    }
    expect(maxDev(s)).toBeLessThan(warEndDev * 0.5); // faded substantially
  });
});

describe("Phase 2 — FX↔commodity interaction (no perverse double-count)", () => {
  // Commodity frozen so an injected boom is held constant (cf. commodity.test.ts).
  const HELD: SimConfig = {
    ...DEFAULT_CONFIG,
    demandShockSigma: 0,
    supplyShockSigma: 0,
    equityNoiseSigma: 0,
    tpShockSigma: 0,
    levelShockSigma: 0,
    sectorShockMultiplier: 0,
    commodityShockSigma: 0,
    commodityCycleSigma: 0,
    commodityCyclePersistence: 1.0,
    peerInitGapSigma: 0,
    peerInitInflationSigma: 0,
    peerInitFxSigma: 0,
    peerInitSizeSigma: 0,
    eventTriggerMultiplier: 0,
  };
  function heldRun(cycle: number, quarters: number): MacroState {
    let s = createCalmInitialState(HELD, mulberry32(42));
    s = { ...s, commodityCycle: cycle, commodityShock: cycle };
    const rng = mulberry32(42 * 1_000_003);
    const d = decisions(0);
    for (let q = 0; q < quarters; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(s, d, rng, HELD, NEUTRAL_MODIFIERS).state;
      }
    }
    return s;
  }

  it("a petrostate's commodity windfall still dominates its petro-currency drag", () => {
    // Yarbek (peer-1, exposure +1.4) appreciates in a commodity boom (petro-FX),
    // which now drags its net exports via the Phase-2 channel — but the full-strength
    // terms-of-trade windfall must still win, so the net gap response is POSITIVE
    // (a boom, not a perverse contraction).
    const base = heldRun(0, 30);
    const boom = heldRun(0.2, 30);
    const yBase = base.peers.find((p) => p.id === "peer-1")!;
    const yBoom = boom.peers.find((p) => p.id === "peer-1")!;
    expect(yBoom.outputGap).toBeGreaterThan(yBase.outputGap);
  });
});
