// Per-archetype governor personalities — the VALUES layer of the foreign-CB
// personality system (the mechanism lives in governors.ts).
//
// Each nation's central bank has an institutional *character* (the CENTER of its
// governor distribution) plus a governor-to-governor *spread* (sigma): rotating a
// governor re-samples around the center, so a nation has a stable temperament with
// individual leaders who run a bit harder or softer than the house style.
//
// The centers below were chosen to make each archetype feel like its real-world
// analogues (the per-archetype analogues are documented on `ArchetypeId` in archetypes.ts):
//   • energyExporter (Russia/Kazakhstan): tolerates commodity-boom inflation → dovish.
//   • emergingAgrarian (Kenya/Pakistan): inflation-prone, reactive, least
//     institutionalised → mildly dovish, fast-moving, HIGH governor variance.
//   • financialHub (Switzerland/Singapore): hawkish, gradualist, intensely
//     macroprudential (the financial system IS the economy) → low variance.
//   • diversifiedEmerging (Mexico/Indonesia): a "balanced EM" → mildly dovish, mild
//     macropru.
//   • mfgHeavyweight (Germany/South Korea): cautious Bundesbank hawk → hawkish, very
//     gradualist, low variance.
//   • advancedServices (Westoria/home today): the orthodox reference. Home is player-driven (and
//     its warmup runs the neutral founder brain), so this center is moot today —
//     kept neutral so nothing about home changes.
//
// These are deliberately CONSERVATIVE first-pass values (the conservative-tuning
// rule): nations should feel distinct without anyone tipping into broken economics.
// They are meant to be re-tuned after playtesting — every knob is here in one table.
// The dials map to CentralBankParams in governors.ts (applyGovernorPersonality).

import type { ArchetypeId } from "./archetypes";
import { generateChairName } from "./chairmen";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import type { GovernorPersonality, GovernorRecord } from "./types";

/** A governor with no behavioural lean. */
export const NEUTRAL_PERSONALITY: GovernorPersonality = {};

/** The four personality axes, in the order they're sampled (determinism contract:
 * generateChairName draws the name first, then the dials are drawn in THIS order). */
const DIAL_KEYS = [
  "hawkishness",
  "gradualism",
  "macropruActivism",
  "qeBoldness",
] as const;

interface ArchetypeStyle {
  /** The institutional center each governor is sampled around. Only the axes a
   * nation actually emphasises are listed; the rest stay 0 (and don't get noise). */
  center: GovernorPersonality;
  /** Governor-to-governor spread on each emphasised axis (0 = every governor is
   * identical = the institution dominates the individual). */
  sigma: number;
}

export const ARCHETYPE_PERSONALITY: Record<ArchetypeId, ArchetypeStyle> = {
  advancedServices: { center: {}, sigma: 0 }, // orthodox reference — moot (player-driven for home)
  energyExporter: { center: { hawkishness: -0.6 }, sigma: 0.4 },
  emergingAgrarian: {
    center: { hawkishness: -0.4, gradualism: -0.5 },
    sigma: 0.6, // the volatile one: big personality swings, frequent surprises
  },
  financialHub: {
    center: { hawkishness: 0.6, gradualism: 0.5, macropruActivism: 1.2 },
    sigma: 0.25,
  },
  diversifiedEmerging: {
    center: { hawkishness: -0.4, macropruActivism: 0.5 },
    sigma: 0.4,
  },
  mfgHeavyweight: {
    center: { hawkishness: 0.6, gradualism: 1.2, macropruActivism: 0.5 },
    sigma: 0.25,
  },
};

/** No governor's lean exceeds this on any axis (caps the tail of the spread so an
 * outlier draw can't push the reaction function somewhere extreme; the
 * Taylor-principle floor in governors.ts is the other half of the safety net). */
const DIAL_CLAMP = 2.5;

const clampDial = (v: number): number =>
  Math.max(-DIAL_CLAMP, Math.min(DIAL_CLAMP, v));

/** Sample a governor's personality for an archetype: each emphasised axis is its
 * center plus Gaussian noise (sigma), clamped. Axes the archetype doesn't emphasise
 * stay unset (0), so an orthodox nation's governors don't pick up random quirks.
 * Deterministic given the RNG. */
export function samplePersonality(
  rng: RNG,
  archetypeId: ArchetypeId,
): GovernorPersonality {
  const style =
    ARCHETYPE_PERSONALITY[archetypeId] ?? ARCHETYPE_PERSONALITY.advancedServices;
  const out: GovernorPersonality = {};
  for (const key of DIAL_KEYS) {
    const c = style.center[key];
    if (c === undefined) continue;
    out[key] = clampDial(
      c + (style.sigma > 0 ? sampleNormal(rng, 0, style.sigma) : 0),
    );
  }
  return out;
}

/** Generate a fresh governor taking office at `startWeek` for a nation of the given
 * archetype: a procedural name (chairmen.ts name pool) + a personality sampled
 * around the archetype's center. Used for the founding governor (nations.ts) and
 * every successor (governors.ts rotation). Draw order — name, then dials — is the
 * determinism contract. */
export function generateGovernor(
  rng: RNG,
  startWeek: number,
  archetypeId: ArchetypeId,
): GovernorRecord {
  const name = generateChairName(rng);
  const personality = samplePersonality(rng, archetypeId);
  return { name, startWeek, endWeek: null, termsServed: 1, personality };
}
