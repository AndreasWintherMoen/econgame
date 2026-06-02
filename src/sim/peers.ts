import { softFloor } from "./clamp";
import type { SimConfig } from "./config";
import type { CountryEconomy } from "./types";

// The foreign peers are now full home-parity economies (foreign-nations rework
// Phase 2). Their structural specs + generator live in `nations.ts`; their
// economy is advanced by the shared `stepCountry`; their bilateral FX + home's
// trade coupling live in `peerStep.ts`. This module keeps only the small helpers
// the rest of the codebase still imports from here.

/** Transitional alias — a peer is just a CountryEconomy. Kept so existing UI/test
 * imports (`PeerCountry`) keep compiling until the nation-POV UI lands (Phase 5),
 * at which point they read `CountryEconomy` directly. */
export type PeerCountry = CountryEconomy;

/** Peer unemployment via Okun's law from the output gap. Peers now carry a real
 * `unemployment` field (they're full economies), but some UI still derives a
 * reference figure this way; kept until the UI reads `peer.unemployment`. */
export function peerUnemployment(gap: number, config: SimConfig): number {
  return softFloor(
    config.initialNaturalU - config.okunCoef * gap,
    config.unemploymentFrictionalFloor,
    config.unemploymentFloorScale,
  );
}
