// Foreign central-bank governors — the MECHANISM layer (the per-archetype VALUES
// live in governorPersonality.ts).
//
// Phase 6 of the foreign-nations rework gives each foreign nation a procedural CB
// governor (chairmen.ts is the player's equivalent on home). A governor carries a
// `personality` (sampled around its archetype's institutional center — see
// governorPersonality.ts) that perturbs the SHARED reaction function
// (centralBankPolicy / CentralBankParams in founder.ts): a hawkish governor runs a
// tougher Taylor rule, a macroprudential-activist leans harder on housing LTV + the
// capital buffer, and so on. Rotating a governor re-samples its temperament — which
// is what makes the POV Chairman tab, and the nation's policy, shift over time.
//
// DETERMINISM: every governor RNG draw — initial generation (in nations.ts) and
// rotation (here) — comes from a sub-stream salted DISTINCTLY from the nation's
// economic sub-stream ("gov:"+id vs hashStringToU32(id)). So a governor draw never
// disturbs the economic draws; the sub-streams' independence is locked by a unit
// test (governors.test.ts) and home's isolation by step.test.ts.

import type { SimConfig } from "./config";
import {
  drawTraitCards,
  tallyConfirmationVote,
  winProbabilityPerBallot,
} from "./election";
import { generateGovernor, pickBestCard } from "./governorPersonality";
import { combineModifiers } from "./traits";
import { DEFAULT_CB_PARAMS, type CentralBankParams } from "./founder";
import { hashStringToU32, subStream, type RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";
import type { ArchetypeId } from "./archetypes";
import type {
  CountryEconomy,
  GovernorPersonality,
  GovernorRecord,
} from "./types";

// Re-export the personality data/generators so call sites and tests have one entry
// point for "governor stuff".
export {
  ARCHETYPE_PERSONALITY,
  NEUTRAL_PERSONALITY,
  generateGovernor,
  samplePersonality,
} from "./governorPersonality";

/** Per-archetype STRUCTURAL CB params — the exchange-rate / credit REGIME, which is
 * stable across governor rotations (unlike the rate/macropru personality dials the
 * governor perturbs on top). Only the FX-intervention + reserve-ratio GAINS differ
 * from the neutral default; the shared caps/steps/deadbands come from
 * DEFAULT_CB_PARAMS. Regimes (real-world analogues, see the plan doc):
 *   • energyExporter (Russia/Kazakhstan): manages its float, mild RRR steering.
 *   • emergingAgrarian (Kenya/Pakistan): heaviest FX manager + most active RRR
 *     (thin reserves ⇒ can fail to hold the line = currency crisis).
 *   • diversifiedEmerging (Mexico/Indonesia): moderate FX + RRR.
 *   • financialHub (Switzerland/Singapore): SNB-style FX manager, dormant RRR.
 *   • mfgHeavyweight (Germany/S.Korea) + default/home: free float, dormant RRR.
 * Tune here alongside ARCHETYPE_PERSONALITY (governorPersonality.ts). */
const ARCHETYPE_CB_PARAMS: Partial<Record<ArchetypeId, Partial<CentralBankParams>>> = {
  energyExporter: { fxInterventionGain: 60, reserveRatioGain: 0.03 },
  emergingAgrarian: { fxInterventionGain: 80, reserveRatioGain: 0.06 },
  diversifiedEmerging: { fxInterventionGain: 50, reserveRatioGain: 0.04 },
  financialHub: { fxInterventionGain: 60 },
};

/** The structural base `CentralBankParams` for an archetype: the neutral default
 * with the archetype's FX/RRR-regime gains layered on. (The per-governor rate/
 * macropru personality is then applied on top by `effectiveCbParams`.) */
export function archetypeBaseParams(archetypeId: ArchetypeId): CentralBankParams {
  const overrides = ARCHETYPE_CB_PARAMS[archetypeId];
  return overrides ? { ...DEFAULT_CB_PARAMS, ...overrides } : DEFAULT_CB_PARAMS;
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

/** Floor on the effective inflation response. Below 1.0 the Taylor principle
 * breaks (real rates would FALL as inflation rises → inflation indeterminacy), so
 * no matter how dovish a governor is, the inflation coefficient never drops to where
 * the rule destabilises. 1.05 keeps a small safety margin. */
const TAYLOR_INFLATION_FLOOR = 1.05;

/** Apply a governor's personality to a base `CentralBankParams`, returning the
 * effective reaction parameters. Each axis nudges a few related coefficients with
 * deliberately MODEST sensitivities (the working sim must stay stable as these get
 * tuned — the conservative-tuning rule). A neutral personality (all axes
 * 0/undefined) returns the base UNCHANGED, exactly. */
export function applyGovernorPersonality(
  base: CentralBankParams,
  personality: GovernorPersonality | undefined,
): CentralBankParams {
  const h = personality?.hawkishness ?? 0;
  const g = personality?.gradualism ?? 0;
  const m = personality?.macropruActivism ?? 0;
  const q = personality?.qeBoldness ?? 0;
  if (h === 0 && g === 0 && m === 0 && q === 0) return base; // neutral: identity
  return {
    ...base,
    // Hawkishness: weight inflation more, the output gap less. Floored so a dovish
    // governor can run slow but never violates the Taylor principle.
    taylorInflationCoef: Math.max(
      TAYLOR_INFLATION_FLOOR,
      base.taylorInflationCoef * (1 + 0.2 * h),
    ),
    taylorOutputCoef: Math.max(0, base.taylorOutputCoef * (1 - 0.2 * h)),
    // Gradualism: more rate smoothing, smaller per-quarter steps.
    taylorSmoothing: clamp(base.taylorSmoothing + 0.06 * g, 0.4, 0.92),
    rateMaxMovePerQuarter: Math.max(
      0.0025,
      base.rateMaxMovePerQuarter * (1 - 0.15 * g),
    ),
    // Macroprudential activism: stronger lean on housing LTV + the capital buffer.
    ltvGain: base.ltvGain * (1 + 0.3 * m),
    capGain: base.capGain * (1 + 0.3 * m),
    // QE boldness: bigger balance-sheet response at the zero lower bound.
    qeGain: base.qeGain * (1 + 0.3 * q),
    qeMaxFlow: base.qeMaxFlow * (1 + 0.3 * q),
  };
}

/** The nation's sitting governor (last in the list), or null if none (home, or a
 * malformed empty list). */
export function currentGovernor(eco: CountryEconomy): GovernorRecord | null {
  return eco.governors.length > 0
    ? eco.governors[eco.governors.length - 1]!
    : null;
}

/** The effective CB reaction parameters for a nation right now: its archetype base
 * params perturbed by its sitting governor's personality. Falls back to the
 * archetype base when there's no governor (e.g. home, which the player drives). */
export function effectiveCbParams(eco: CountryEconomy): CentralBankParams {
  const base = archetypeBaseParams(eco.archetypeId);
  const gov = currentGovernor(eco);
  return gov ? applyGovernorPersonality(base, gov.personality) : base;
}

/** A nation's ISOLATED governor RNG sub-stream for this tick — salted distinctly
 * from its economic sub-stream (`hashStringToU32(id)`), so rolling a rotation never
 * shifts the nation's economic draws. */
export function governorSubStream(tickEntropy: number, nationId: string): RNG {
  return subStream(tickEntropy, hashStringToU32("gov:" + nationId));
}

/** Roll the governor succession for a nation at a quarter boundary. If the sitting
 * governor's term hasn't ended, returns the list unchanged. Otherwise it judges
 * them on the nation's CURRENT macro state — a believable proxy for tenure
 * performance: the pure sim doesn't hold multi-week history, and the POV Chairman
 * tab shows the true tenure averages from history regardless — then either
 * confirms (++termsServed, plus a personality-weighted trait drafted from the same
 * margin-tiered cards the player gets) or installs a fresh successor (sampled around
 * the archetype's character, with one starting trait). Runs the SAME confirmation
 * engine as the player (election.ts), headless. All RNG comes from the isolated
 * governor sub-stream. */
export function rotatePeerGovernors(
  eco: CountryEconomy,
  newWeek: number,
  govRng: RNG,
  config: SimConfig,
): readonly GovernorRecord[] {
  const governors = eco.governors;
  const current = governors[governors.length - 1];
  if (!current) return governors; // defensive — peers always have one
  const termLengthWeeks = config.termLengthQuarters * WEEKS_PER_QUARTER;
  const termEnd = current.startWeek + current.termsServed * termLengthWeeks;
  if (newWeek < termEnd) return governors; // term still running

  // Judge on current-state proxies (instantaneous stand-ins for tenure averages).
  const stats = {
    weeksServed: newWeek - current.startWeek,
    avgInflationDev: eco.inflation - eco.inflationTarget,
    avgOutputGap: eco.outputGap,
    avgFinancialStress: eco.financialStress,
    finalCredibility: eco.credibility,
  };
  // Same confirmation engine as the player, run headless: a 13-ballot vote on the
  // governor's per-ballot win probability (their record + their accumulated traits).
  const perBallotP = winProbabilityPerBallot(
    stats,
    current.termsServed,
    config,
    combineModifiers(current.traits),
  );
  const vote = tallyConfirmationVote(perBallotP, govRng);
  if (vote.confirmed) {
    // Confirmed: stays on (++termsServed) and drafts a margin-tiered card, auto-picked
    // by personality fit (no player draft UI for peers).
    const cards = drawTraitCards(
      current.traits.map((t) => t.traitId),
      vote.votesFor,
      govRng,
    );
    const traits =
      cards.length > 0
        ? [...current.traits, pickBestCard(cards, current.personality)]
        : current.traits;
    return [
      ...governors.slice(0, -1),
      { ...current, termsServed: current.termsServed + 1, traits },
    ];
  }
  return [
    ...governors.slice(0, -1),
    { ...current, endWeek: newWeek },
    generateGovernor(govRng, newWeek, eco.archetypeId),
  ];
}
