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
    discountRate: NEUTRAL + DEFAULT_CONFIG.defaultDiscountSpread,
    reserveRatio: DEFAULT_CONFIG.initialReserveRatio,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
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
