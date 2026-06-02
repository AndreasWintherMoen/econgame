import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { computeHomeTrade } from "./peerStep";
import { mulberry32 } from "./rng";

describe("home trade / FX-index orientation", () => {
  it("higher index = stronger home, and a stronger currency DRAGS net exports", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(7));
    // Isolate the FX channel: zero the peer output gaps (the other trade channel).
    const flat = world.peers.map((p) => ({ ...p, outputGap: 0 }));
    // fxVsHome > 1 = peer stronger than home ⇒ HOME WEAK.
    const homeWeak = computeHomeTrade(
      flat.map((p) => ({ ...p, fxVsHome: 1.2 })),
      1.0,
      0,
      DEFAULT_CONFIG,
    );
    // fxVsHome < 1 = peer weaker than home ⇒ HOME STRONG.
    const homeStrong = computeHomeTrade(
      flat.map((p) => ({ ...p, fxVsHome: 0.8 })),
      1.0,
      0,
      DEFAULT_CONFIG,
    );
    // Orientation: a strong home currency reads ABOVE 1, a weak one below.
    expect(homeStrong.fxIndex).toBeGreaterThan(1);
    expect(homeWeak.fxIndex).toBeLessThan(1);
    // Economics: a weak currency makes exports cheap ⇒ boosts net exports; a strong
    // one drags them. (This is the sign that was previously backwards.)
    expect(homeWeak.netExportsContribution).toBeGreaterThan(0);
    expect(homeStrong.netExportsContribution).toBeLessThan(0);
  });

  it("selling home via FX intervention weakens its index", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(8));
    const peers = world.peers.map((p) => ({
      ...p,
      fxVsHome: 1.0,
      outputGap: 0,
    }));
    const noIntervention = computeHomeTrade(peers, 1.0, 0, DEFAULT_CONFIG);
    // A positive intervention effect = selling home = weakening it = lower index.
    const selling = computeHomeTrade(peers, 1.0, 0.05, DEFAULT_CONFIG);
    expect(selling.fxIndex).toBeLessThan(noIntervention.fxIndex);
  });
});
