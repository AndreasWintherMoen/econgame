import type { SimConfig } from "./config";
import type { RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";
import { combineModifiers, rollTraits, type ChairTraitInstance } from "./traits";
import type { MacroState } from "./types";

export interface ChairmanRecord {
  name: string;
  /** Week (inclusive) when this chair started their first term. */
  startWeek: number;
  /** Week (inclusive) when this chair was replaced. null = current chair. */
  endWeek: number | null;
  /** Number of completed reappointments (initial appointment counts as 1). */
  termsServed: number;
  /** Traits (id + tier 1-3) for this chair. */
  traits: readonly ChairTraitInstance[];
}

export interface ChairmanStats {
  weeksServed: number;
  /** Average (inflation − target) over the chair's tenure. */
  avgInflationDev: number;
  /** Average output gap over the chair's tenure. */
  avgOutputGap: number;
  /** Average financialStress over the chair's tenure. */
  avgFinancialStress: number;
  /** Most recent credibility during tenure. */
  finalCredibility: number;
}

/** Performance stats from the chair's tenure window. Looks back through
 * run.history slices belonging to this chair. */
export function computeChairmanStats(
  chairman: ChairmanRecord,
  history: readonly MacroState[],
  asOfWeek: number,
): ChairmanStats {
  // A replaced chair's successor starts on the same week the predecessor ends,
  // so the boundary week is attributed to the SUCCESSOR only (half-open tenure
  // [startWeek, endWeek)). The current chair (endWeek === null) runs inclusively
  // up to asOfWeek. This keeps each week counted in exactly one tenure.
  const isCurrent = chairman.endWeek === null;
  const tenureEnd = chairman.endWeek ?? asOfWeek;
  const tenure = history.filter((s) =>
    isCurrent
      ? s.week >= chairman.startWeek && s.week <= tenureEnd
      : s.week >= chairman.startWeek && s.week < tenureEnd,
  );
  const n = tenure.length;
  if (n === 0) {
    return {
      weeksServed: 0,
      avgInflationDev: 0,
      avgOutputGap: 0,
      avgFinancialStress: 0,
      finalCredibility: 0,
    };
  }
  let sumInflDev = 0;
  let sumGap = 0;
  let sumStress = 0;
  for (const s of tenure) {
    sumInflDev += s.inflation - s.inflationTarget;
    sumGap += s.outputGap;
    sumStress += s.financialStress;
  }
  return {
    weeksServed: n,
    avgInflationDev: sumInflDev / n,
    avgOutputGap: sumGap / n,
    avgFinancialStress: sumStress / n,
    finalCredibility: tenure[tenure.length - 1]!.credibility,
  };
}

export function reappointmentProbability(
  stats: ChairmanStats,
  termsServed: number,
  config: SimConfig,
  traits: readonly ChairTraitInstance[] = [],
): number {
  const mods = combineModifiers(traits);
  let p = config.reappointmentBaseProb + mods.reappointmentBaseShift;
  p += (stats.finalCredibility - 0.5) * config.reappointmentCredibilityWeight;
  const dev = Math.abs(stats.avgInflationDev);
  const mandateScore = Math.max(0, 1 - dev / config.reappointmentMandateScale);
  p += (mandateScore - 0.5) * config.reappointmentMandateWeight;
  if (stats.avgOutputGap < 0) {
    p -= Math.abs(stats.avgOutputGap) * config.reappointmentCrisisPenalty;
  }
  p -= termsServed * config.reappointmentTenureDecay;
  p -= stats.avgFinancialStress * config.reappointmentStressPenalty;
  return Math.max(0.05, Math.min(0.95, p));
}

export interface ReappointmentOutcome {
  reappointed: boolean;
  probability: number;
}

export function rollReappointment(
  stats: ChairmanStats,
  termsServed: number,
  rng: RNG,
  config: SimConfig,
  traits: readonly ChairTraitInstance[] = [],
): ReappointmentOutcome {
  const probability = reappointmentProbability(stats, termsServed, config, traits);
  const reappointed = rng.next() < probability;
  return { reappointed, probability };
}

/** When the current chair's term ends, compute (and apply) the transition.
 * Returns updated chairmen list, event text, and any credibility bump to apply
 * to the country's current credibility (from the successor's traits, if a
 * succession occurred). */
export function applyTermEnd(
  chairmen: readonly ChairmanRecord[],
  history: readonly MacroState[],
  currentWeek: number,
  rng: RNG,
  config: SimConfig,
): {
  chairmen: readonly ChairmanRecord[];
  event: string;
  credibilityBump: number;
} | null {
  const current = chairmen[chairmen.length - 1];
  if (!current) return null;
  const termLengthWeeks = config.termLengthQuarters * WEEKS_PER_QUARTER;
  const termEnd = current.startWeek + current.termsServed * termLengthWeeks;
  if (currentWeek < termEnd) return null;

  const stats = computeChairmanStats(current, history, currentWeek);
  const outcome = rollReappointment(
    stats,
    current.termsServed,
    rng,
    config,
    current.traits,
  );

  if (outcome.reappointed) {
    const updated: ChairmanRecord[] = [
      ...chairmen.slice(0, -1),
      { ...current, termsServed: current.termsServed + 1 },
    ];
    return {
      chairmen: updated,
      event: `${current.name} reappointed for term ${current.termsServed + 1} (probability ${(outcome.probability * 100).toFixed(0)}%, credibility ${(stats.finalCredibility * 100).toFixed(0)}%, avg inflation dev ${(stats.avgInflationDev * 100).toFixed(2)} pp, avg gap ${(stats.avgOutputGap * 100).toFixed(2)} pp, avg fin. stress ${stats.avgFinancialStress.toFixed(2)}).`,
      credibilityBump: 0,
    };
  }

  const successorName = generateChairName(rng);
  const successorTraits = rollTraits(rng, 1);
  const successorMods = combineModifiers(successorTraits);
  const updated: ChairmanRecord[] = [
    ...chairmen.slice(0, -1),
    { ...current, endWeek: currentWeek },
    {
      name: successorName,
      startWeek: currentWeek,
      endWeek: null,
      termsServed: 1,
      traits: successorTraits,
    },
  ];
  return {
    chairmen: updated,
    event: `${current.name} not reappointed (probability ${(outcome.probability * 100).toFixed(0)}%). Successor: ${successorName}.`,
    credibilityBump: successorMods.initialCredibilityBonus,
  };
}

const FIRST_NAMES = [
  "Alex", "Mira", "Jonas", "Elena", "Ravi", "Sofia", "Yuki", "Theo",
  "Nadia", "Wei", "Aria", "Lukas", "Kira", "Mateo", "Anya", "Felix",
  "Reza", "Lina", "Owen", "Zara", "Hugo", "Inez", "Demir", "Marisol",
];
const LAST_NAMES = [
  "Kane", "Holt", "Reyes", "Marek", "Voss", "Park", "Carver", "Sandberg",
  "Volkov", "Chen", "Eklund", "Torres", "Aoki", "Becker", "Halvorsen",
  "Petrov", "Aoun", "Imani", "Sato", "Lindgren", "Almeida", "Nieto",
  "Okafor", "Vaughan",
];

export function generateChairName(rng: RNG): string {
  const f = FIRST_NAMES[Math.floor(rng.next() * FIRST_NAMES.length)] ?? "Alex";
  const l = LAST_NAMES[Math.floor(rng.next() * LAST_NAMES.length)] ?? "Kane";
  return `${f} ${l}`;
}
