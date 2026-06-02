import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { computeNationTrade } from "./peerStep";
import { mulberry32 } from "./rng";

// Home now uses the same symmetric trade engine as the peers (multilateral rework
// Phase 4): computeNationTrade(home, peers). Home is the numeraire (fxVsHome = 1.0).
// Intervention routing / extreme-stance index bounds are tested in
// multilateral.test.ts (intervention moves the bilateral rates now, not an index
// multiplier inside this function).

describe("home trade / FX-index orientation (symmetric engine)", () => {
  it("higher index = stronger home, and a stronger currency DRAGS net exports", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(7));
    // Isolate the FX channel: zero the peer output gaps (the other trade channel).
    const flat = world.peers.map((p) => ({ ...p, outputGap: 0 }));
    // fxVsHome > 1 = peer stronger than home ⇒ HOME WEAK.
    const homeWeak = computeNationTrade(
      world,
      flat.map((p) => ({ ...p, fxVsHome: 1.2 })),
      DEFAULT_CONFIG,
    );
    // fxVsHome < 1 = peer weaker than home ⇒ HOME STRONG.
    const homeStrong = computeNationTrade(
      world,
      flat.map((p) => ({ ...p, fxVsHome: 0.8 })),
      DEFAULT_CONFIG,
    );
    // Orientation: a strong home currency reads ABOVE 1, a weak one below.
    expect(homeStrong.effIndex).toBeGreaterThan(1);
    expect(homeWeak.effIndex).toBeLessThan(1);
    // Economics: a weak currency makes exports cheap ⇒ boosts net exports; a strong
    // one drags them.
    expect(homeWeak.netExportsContribution).toBeGreaterThan(0);
    expect(homeStrong.netExportsContribution).toBeLessThan(0);
  });

  it("a booming set of trading partners lifts home's net exports", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(8));
    const parity = world.peers.map((p) => ({ ...p, fxVsHome: 1.0, outputGap: 0 }));
    const calm = computeNationTrade(world, parity, DEFAULT_CONFIG);
    const boom = computeNationTrade(
      world,
      parity.map((p) => ({ ...p, outputGap: 0.05 })),
      DEFAULT_CONFIG,
    );
    expect(boom.netExportsContribution).toBeGreaterThan(calm.netExportsContribution);
  });
});
