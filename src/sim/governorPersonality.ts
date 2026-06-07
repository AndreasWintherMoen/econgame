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
import {
  CHAIR_TRAITS,
  type ChairTraitId,
  type ChairTraitInstance,
  rollTier,
  type Tier,
} from "./traits";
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

/** How well a trait fits a governor's personality — peers draft the buffs that suit
 * their institutional character (a hawk stacks hawkish traits, a macropru-activist
 * stacks macroprudential ones). Higher = better fit; the magnitude maps to the
 * personality dial it keys off (those are ~±0.5–1.2). FX/political traits are
 * personality-neutral. */
function traitAffinity(traitId: ChairTraitId, p: GovernorPersonality): number {
  const h = p.hawkishness ?? 0;
  const g = p.gradualism ?? 0;
  const m = p.macropruActivism ?? 0;
  const q = p.qeBoldness ?? 0;
  switch (traitId) {
    case "inflationHawk":
      return h;
    case "expectationsAnchor":
      return 0.8 * h;
    case "independent":
      return 0.5 * h;
    case "dualMandateDove":
      return -h;
    case "forbearance":
      return -0.6 * h;
    case "bankFriendly":
      return -0.5 * h;
    case "housingSpecialist":
      return m;
    case "householdDebtSentinel":
      return 0.8 * m;
    case "capitalArchitect":
      return 0.7 * m;
    case "bubbleHunter":
      return 0.6 * m;
    case "reserveRequirementHand":
      return 0.4 * m;
    case "qeMaestro":
      return q;
    case "lenderOfLastResort":
      return 0.6 * q;
    case "steadyHand":
      return g;
    case "plainSpoken":
      return 0.5 * g;
    case "cryptic":
      return -g;
    case "fxHawk":
    case "politicallySavvy":
      return 0;
  }
}

/** Pick a governor's next trait at `tier`, personality-weighted (softmax over affinity
 * with a floor so off-axis traits still appear) and never one already held. Draws once
 * from `rng`. Used for the founding trait; rotation reuses the affinity via pickBestCard. */
function pickGovernorTrait(
  rng: RNG,
  personality: GovernorPersonality,
  tier: Tier,
  heldIds: readonly ChairTraitId[],
): ChairTraitInstance {
  const pool = CHAIR_TRAITS.map((t) => t.id).filter(
    (id) => !heldIds.includes(id),
  );
  const fallback: ChairTraitId = pool[pool.length - 1] ?? "politicallySavvy";
  const weights = pool.map((id) => Math.exp(traitAffinity(id, personality)) + 0.3);
  const total = weights.reduce((a, b) => a + b, 0);
  let threshold = rng.next() * total;
  let chosen = fallback;
  for (let i = 0; i < pool.length; i++) {
    threshold -= weights[i]!;
    if (threshold < 0) {
      chosen = pool[i]!;
      break;
    }
  }
  return { traitId: chosen, tier };
}

/** Choose the best of a drafted card set for a governor: highest personality fit,
 * tie-broken by tier. Deterministic (the cards were already rng-drawn). */
export function pickBestCard(
  cards: readonly ChairTraitInstance[],
  personality: GovernorPersonality,
): ChairTraitInstance {
  return [...cards].sort((a, b) => {
    const da = traitAffinity(b.traitId, personality) - traitAffinity(a.traitId, personality);
    if (Math.abs(da) > 1e-9) return da;
    return b.tier - a.tier;
  })[0]!;
}

/** Generate a fresh governor taking office at `startWeek` for a nation of the given
 * archetype: a procedural name (chairmen.ts name pool) + a personality sampled
 * around the archetype's center + one personality-weighted starting trait. Used for
 * the founding governor (nations.ts) and every successor (governors.ts rotation).
 * Draw order — name, dials, trait-tier, trait — is the determinism contract. */
export function generateGovernor(
  rng: RNG,
  startWeek: number,
  archetypeId: ArchetypeId,
): GovernorRecord {
  const name = generateChairName(rng);
  const personality = samplePersonality(rng, archetypeId);
  const trait = pickGovernorTrait(rng, personality, rollTier(rng), []);
  return {
    name,
    startWeek,
    endWeek: null,
    termsServed: 1,
    personality,
    traits: [trait],
  };
}
