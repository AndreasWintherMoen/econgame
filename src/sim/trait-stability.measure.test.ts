import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { founderTaylorDecisions } from "./founder";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { CountryEconomy, MacroState } from "./types";

// Phase-6 stability guard for the chair-traits progression rework. Foreign governors
// now ACCUMULATE positive trait buffs over tenure (Phase 5) and feed them into their
// economies via the same combineModifiers path home uses. All-positive buffs can only
// make a peer manage AS-WELL-OR-BETTER than the old neutral baseline, so no runaway is
// expected — this confirms it, and also asserts the wiring actually fired (peers DID
// accumulate). Home runs its passive founder brain, coupling to the trait-buffed peers
// via trade/FX.
//
// SEEDS=150 keeps the suite fast; the bounds below hold with wide margin at a one-off
// 1200-seed × 40y sweep (worst gap −13.7% on home's passive founder brain — within the
// −14.4% difficulty-baseline envelope — worst |infl dev| ~9.6%, zero NaN; peers stack
// up to ~8 traits on a lucky long-reigning-governor tail, which stays stable because
// the buffs are all-positive). Re-run wide after retuning any trait magnitude or the
// tenure decay.
describe("trait-accumulation world-stability sweep", () => {
  it("no nation drifts into broken economics with peers accumulating traits", () => {
    const SEEDS = 150;
    const quarters = 40 * 4;
    let worstGap = 0;
    let worstInflDev = 0;
    let nanSeen = false;
    let maxPeerTraits = 0;

    const observe = (n: CountryEconomy, target: number) => {
      if (
        !Number.isFinite(n.inflation) ||
        !Number.isFinite(n.outputGap) ||
        !Number.isFinite(n.policyRate) ||
        !Number.isFinite(n.credibility)
      ) {
        nanSeen = true;
      }
      worstGap = Math.min(worstGap, n.outputGap);
      worstInflDev = Math.max(worstInflDev, Math.abs(n.inflation - target));
    };

    for (let seed = 0; seed < SEEDS; seed++) {
      let s: MacroState = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const rng = mulberry32(seed * 1_000_003 + 7);
      for (let q = 0; q < quarters; q++) {
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, founderTaylorDecisions(s, DEFAULT_CONFIG), rng, DEFAULT_CONFIG)
            .state;
        }
        // Observe at the quarter boundary (worst-across-run, not just the endpoint).
        observe(s, s.inflationTarget);
        for (const p of s.peers) observe(p, p.inflationTarget);
      }
      for (const p of s.peers) {
        const g = p.governors[p.governors.length - 1];
        if (g) maxPeerTraits = Math.max(maxPeerTraits, g.traits.length);
      }
    }

    // eslint-disable-next-line no-console
    console.log(
      `\n━━━ trait-stability sweep (${SEEDS} seeds × 40y) ━━━\n` +
        `worst output gap: ${(worstGap * 100).toFixed(1)}%  ·  ` +
        `worst |infl dev|: ${(worstInflDev * 100).toFixed(1)}%  ·  ` +
        `max peer traits: ${maxPeerTraits}  ·  NaN seen: ${nanSeen}`,
    );

    expect(nanSeen).toBe(false);
    expect(worstGap).toBeGreaterThan(-0.4); // no cartoon depression
    expect(worstInflDev).toBeLessThan(0.5); // bounded inflation/deflation
    // Sanity: peers genuinely accumulated traits (the Phase-5 wiring fired) — not a
    // silent no-op that would make this sweep meaningless.
    expect(maxPeerTraits).toBeGreaterThan(1);
  });
});
