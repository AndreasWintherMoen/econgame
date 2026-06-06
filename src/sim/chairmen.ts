import type { SimConfig } from "./config";
import type { RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";
// Name pools live in plain .txt files (one `<name>,<weight>` per line) so
// they're trivial to expand without touching code. Vite's `?raw` inlines the
// file contents as a string at build time (works in vitest too); we parse it
// here. Weights are relative (a 0.2 name is half as likely as a 0.4 name) and
// normalized against the pool's total at pick time.
import firstNamesRaw from "./first_names.txt?raw";
import lastNamesRaw from "./last_names.txt?raw";
import {
  combineModifiers,
  rollTraits,
  type ChairTraitInstance,
} from "./traits";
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
 * run.history slices belonging to this chair. Takes only the tenure window
 * (`startWeek`/`endWeek`), so it works for both a player `ChairmanRecord` and a
 * foreign `GovernorRecord` (the POV Chairman tab reuses it). */
export function computeChairmanStats(
  chairman: { startWeek: number; endWeek: number | null },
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
  const probability = reappointmentProbability(
    stats,
    termsServed,
    config,
    traits,
  );
  const reappointed = rng.next() < probability;
  return { reappointed, probability };
}

/** Benefit-of-the-doubt a new chair earns on succession: a partial mean-reversion of the
 * inherited (often low) credibility UP toward a moderate baseline, applied ONLY when below
 * it. A discredited bank gets some slack from a fresh face; a bank already above the
 * baseline is unchanged (credibility is institutional — a new nameplate is no automatic
 * boost), and it's never a clean reset (always a fraction of the gap). Pure + exported for
 * testing. */
export function newChairCredibilityRecovery(
  inheritedCredibility: number,
  config: SimConfig,
): number {
  return (
    config.newChairCredRecovery *
    Math.max(0, config.newChairCredBaseline - inheritedCredibility)
  );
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
    // The successor's trait bonus PLUS a fresh-start mean-reversion: a discredited bank
    // earns partial benefit-of-the-doubt from a new face (only when below the baseline).
    credibilityBump:
      successorMods.initialCredibilityBonus +
      newChairCredibilityRecovery(stats.finalCredibility, config),
  };
}

interface WeightedName {
  name: string;
  weight: number;
}

// Parse `<name>,<weight>` lines into a weighted pool. A missing/invalid weight
// defaults to 1; non-positive weights are clamped out (treated as 1) so a typo
// can never make a name impossible to draw.
function parseNameList(raw: string): WeightedName[] {
  const out: WeightedName[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const [namePart, weightPart] = trimmed.split(",");
    const name = namePart?.trim() ?? "";
    if (name.length === 0) continue;
    const parsed = weightPart !== undefined ? Number(weightPart.trim()) : NaN;
    const weight = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    out.push({ name, weight });
  }
  return out;
}

// Weighted draw from the pool using a single RNG sample (preserves the
// "one draw per name part" determinism contract callers rely on).
function pickWeighted(pool: WeightedName[], rng: RNG, fallback: string): string {
  if (pool.length === 0) return fallback;
  const total = pool.reduce((sum, item) => sum + item.weight, 0);
  let threshold = rng.next() * total;
  for (const item of pool) {
    threshold -= item.weight;
    if (threshold < 0) return item.name;
  }
  return pool[pool.length - 1]?.name ?? fallback;
}

const FIRST_NAMES = parseNameList(firstNamesRaw);
const LAST_NAMES = parseNameList(lastNamesRaw);

export function generateChairName(rng: RNG): string {
  const f = pickWeighted(FIRST_NAMES, rng, "Alex");
  const l = pickWeighted(LAST_NAMES, rng, "Kane");
  return `${f} ${l}`;
}
