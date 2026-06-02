import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { Decisions, MacroState } from "./types";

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
