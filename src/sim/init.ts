import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { generateWorld } from "./nations";
import { mulberry32, type RNG } from "./rng";
import { type ChairTraitInstance } from "./traits";
import type { MacroState, RunState } from "./types";

/** The calm starting world: home (top level) + the five peer nations, all built
 * through the uniform nation generator (nations.ts). Home is just the player-flagged
 * nation — today the advancedServices archetype, one of the six, with no special data —
 * and reproduces the engine's long-standing home seed; the RNG draw order (home draws
 * nothing, peers draw their init perturbations) matches the old generatePeers, so the
 * stepping stream is positioned the same. */
export function createCalmInitialState(
  config: SimConfig = DEFAULT_CONFIG,
  rng: RNG = mulberry32(0),
  initialChairTraits: readonly ChairTraitInstance[] = [],
): MacroState {
  const { home, peers } = generateWorld(config, rng, initialChairTraits);
  return {
    ...home,
    week: 0,
    commodityShock: 0,
    commodityCycle: 0,
    worldDemandGap: 0,
    levelShock: 0,
    peers,
    activeEvents: [],
  };
}

export interface InitialRunOptions {
  seed: number;
  countryName?: string;
  chairName?: string;
  /** Trait instances for the initial chair (picked at run setup). */
  initialChairTraits?: readonly ChairTraitInstance[];
  config?: SimConfig;
}

export function createInitialRun(opts: InitialRunOptions): RunState {
  const config = opts.config ?? DEFAULT_CONFIG;
  const rng = mulberry32(opts.seed);
  // Measurement-noise stream, derived from but independent of the economy's rng
  // (a distinct constant from the founder-chair derivation in startNewRun), so
  // release cadence never shifts the economic trajectory for a given seed.
  const noiseRng = mulberry32((opts.seed ^ 0x85ebca6b) >>> 0);
  const traits = opts.initialChairTraits ?? [];
  const initial = createCalmInitialState(config, rng, traits);
  const chairName = opts.chairName?.trim() || "Alex Kane";
  return {
    countryName: opts.countryName?.trim() || "Westoria",
    chairName,
    chairmen: [
      {
        name: chairName,
        startWeek: 0,
        endWeek: null,
        termsServed: 1,
        traits,
      },
    ],
    history: [initial],
    releases: [],
    peerReleases: Object.fromEntries(initial.peers.map((p) => [p.id, []])),
    events: [],
    decisions: [],
    election: null,
    rng,
    noiseRng,
    seed: opts.seed,
  };
}
