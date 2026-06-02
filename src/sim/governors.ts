// Foreign central-bank governors — the per-nation chair personality layer.
//
// Phase 6 of the foreign-nations rework gives each foreign nation a procedural CB
// governor (chairmen.ts is the player's equivalent on home). A governor carries a
// `personality` that perturbs the SHARED reaction function (centralBankPolicy /
// CentralBankParams in founder.ts): a hawkish governor runs a tougher Taylor rule,
// a macroprudential-activist leans harder on housing LTV + the capital buffer, and
// so on. Rotating a governor shifts the nation's temperament — which is what makes
// the POV Chairman tab meaningful.
//
// FOUNDATION (this pass): the MECHANISM only. `archetypeBaseParams` returns the
// neutral DEFAULT_CB_PARAMS for every archetype, and every governor is generated
// NEUTRAL, so effective params === DEFAULT_CB_PARAMS and the reaction function is
// unchanged — the economic trajectory is bit-identical to pre-governor. The
// collaborative tuning pass fills in per-archetype base params + the per-governor /
// per-archetype personality values (the petrostate's inflation tolerance, the
// hub's macropru zeal, …).
//
// DETERMINISM: every governor RNG draw — initial generation (in nations.ts) and
// rotation (here) — comes from a sub-stream salted DISTINCTLY from the nation's
// economic sub-stream ("gov:"+id vs hashStringToU32(id)). So a governor draw never
// disturbs the economic draws; this is locked by the "rotating vs never-rotating
// peer is economically identical" test in step.test.ts.

import type { SimConfig } from "./config";
import { generateChairName, rollReappointment } from "./chairmen";
import { DEFAULT_CB_PARAMS, type CentralBankParams } from "./founder";
import { hashStringToU32, subStream, type RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";
import type {
  CountryEconomy,
  GovernorPersonality,
  GovernorRecord,
} from "./types";

/** A governor with no behavioural lean — the foundation default. */
export const NEUTRAL_PERSONALITY: GovernorPersonality = {};

/** The neutral base `CentralBankParams` for an archetype. FOUNDATION: every
 * archetype shares DEFAULT_CB_PARAMS; the tuning pass swaps this for a per-archetype
 * lookup (petrostate more inflation-tolerant, financial hub more macropru-zealous,
 * …). Isolated in one place so that's a one-spot change. */
export function archetypeBaseParams(_archetypeId: string): CentralBankParams {
  return DEFAULT_CB_PARAMS;
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

/** Apply a governor's personality to a base `CentralBankParams`, returning the
 * effective reaction parameters. Each axis nudges a few related coefficients with
 * deliberately MODEST sensitivities (the working sim must stay stable as these get
 * tuned — the conservative-tuning rule). A neutral personality (all axes
 * 0/undefined) returns the base UNCHANGED, exactly — so the foundation is
 * behaviour-preserving. */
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
    // Hawkishness: weight inflation more, the output gap less.
    taylorInflationCoef: base.taylorInflationCoef * (1 + 0.2 * h),
    taylorOutputCoef: Math.max(0, base.taylorOutputCoef * (1 - 0.2 * h)),
    // Gradualism: more rate smoothing, smaller per-quarter steps.
    taylorSmoothing: clamp(base.taylorSmoothing + 0.06 * g, 0.4, 0.92),
    rateMaxMovePerQuarter: base.rateMaxMovePerQuarter * (1 - 0.15 * g),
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

/** Generate a fresh governor taking office at `startWeek`, drawing its name from
 * `rng` (a governor sub-stream). Personality is NEUTRAL in the foundation; the
 * tuning pass will sample it per archetype. */
export function generateGovernor(rng: RNG, startWeek: number): GovernorRecord {
  return {
    name: generateChairName(rng),
    startWeek,
    endWeek: null,
    termsServed: 1,
    personality: NEUTRAL_PERSONALITY,
  };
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
 * reappoints (++termsServed) or installs a fresh successor. Reuses the player-chair
 * reappointment roll (chairmen.ts) so the politics are consistent across home and
 * foreign nations. All RNG comes from the isolated governor sub-stream. */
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
  const { reappointed } = rollReappointment(
    stats,
    current.termsServed,
    govRng,
    config,
  );
  if (reappointed) {
    return [
      ...governors.slice(0, -1),
      { ...current, termsServed: current.termsServed + 1 },
    ];
  }
  return [
    ...governors.slice(0, -1),
    { ...current, endWeek: newWeek },
    generateGovernor(govRng, newWeek),
  ];
}
