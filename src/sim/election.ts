// The confirmation-vote + trait-acquisition engine. Pure and deterministic; shared by
// BOTH the player (wrapped in the reappointment-page UI) and foreign governors (run
// headless). See planning/chairman-traits-progression-plan.md.
//
// At a chair's term end the board holds a 13-ballot confirmation vote. Each ballot is
// an independent Bernoulli draw at the chair's performance-driven per-ballot win
// probability `p`; a simple majority (≥7) confirms. The ≥7-of-13 binomial SHARPENS the
// raw `p` (a strong record → near-certain confirmation, removing the old "unlucky
// great-record loss"; a weak record → near-certain rejection), and the VOTE MARGIN then
// sets the tiers of the 3 trait cards a confirmed chair drafts from (bare 7 → mostly
// T1; unanimous 13 → all T3).

import type { ChairmanRecord, ChairmanStats } from "./chairmen";
import {
  computeChairmanStats,
  generateChairName,
  newChairCredibilityRecovery,
} from "./chairmen";
import type { SimConfig } from "./config";
import type { RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";
import {
  CHAIR_TRAITS,
  type ChairModifiers,
  type ChairTraitId,
  type ChairTraitInstance,
  combineModifiers,
  rollTraits,
  type Tier,
  traitById,
} from "./traits";
import {
  type Challenger,
  currentMacro,
  type QuarterEvent,
  type RunState,
  type VoteTally,
} from "./types";

export type { Challenger, VoteTally };

/** Board size. Odd, so a simple majority is unambiguous. */
export const BALLOT_COUNT = 13;
/** Votes needed to confirm (simple majority). Also the WORST winning margin → the
 * floor of the reward-tier curve (a chair confirmed 7–6 drafts mostly tier-1 cards). */
export const MAJORITY = Math.floor(BALLOT_COUNT / 2) + 1;

/**
 * A chair's PER-BALLOT confirmation win probability, from their tenure record. Same
 * performance signal as the legacy reappointment check (credibility, mandate proximity,
 * crisis, financial stress) plus the Politically-Savvy `reappointmentBaseShift` and the
 * RETAINED per-term tenure decay (the natural cap that ages chairs out — without it a
 * flawless chair would reign forever and drain the catalog). Clamped to
 * [floor, ceil]; the ≥7-of-13 binomial does the rest (see confirmProbability).
 *
 * NOTE: supersedes chairmen.ts `reappointmentProbability` (removed when the old
 * applyTermEnd flow is replaced).
 */
export function winProbabilityPerBallot(
  stats: ChairmanStats,
  termsServed: number,
  config: SimConfig,
  mods: ChairModifiers,
): number {
  let p = config.reappointmentBaseProb + mods.reappointmentBaseShift;
  p += (stats.finalCredibility - 0.5) * config.reappointmentCredibilityWeight;
  const dev = Math.abs(stats.avgInflationDev);
  const mandateScore = Math.max(0, 1 - dev / config.reappointmentMandateScale);
  p += (mandateScore - 0.5) * config.reappointmentMandateWeight;
  // Only a NEGATIVE average gap (a recession on your watch) is held against you.
  if (stats.avgOutputGap < 0) {
    p -= Math.abs(stats.avgOutputGap) * config.reappointmentCrisisPenalty;
  }
  p -= termsServed * config.reappointmentTenureDecay;
  p -= stats.avgFinancialStress * config.reappointmentStressPenalty;
  return Math.max(
    config.electionWinProbFloor,
    Math.min(config.electionWinProbCeil, p),
  );
}

/** Run the 13-ballot vote. Each ballot draws once from `rng` (deterministic given the
 * seed) — the UI replays these predetermined ballots one-by-one as the animation. */
export function tallyConfirmationVote(p: number, rng: RNG): VoteTally {
  let votesFor = 0;
  for (let i = 0; i < BALLOT_COUNT; i++) {
    if (rng.next() < p) votesFor++;
  }
  return {
    votesFor,
    votesAgainst: BALLOT_COUNT - votesFor,
    confirmed: votesFor >= MAJORITY,
  };
}

/** Closed-form P(confirmed) = P(Binomial(BALLOT_COUNT, p) ≥ MAJORITY). Pure helper for
 * tests / UI display ("the board backs you ~X%") — NOT used to decide an actual vote
 * (that's the seeded tally above). */
export function confirmProbability(p: number): number {
  const n = BALLOT_COUNT;
  let total = 0;
  for (let k = MAJORITY; k <= n; k++) {
    total += binomialPmf(n, k, p);
  }
  return total;
}

function binomialPmf(n: number, k: number, p: number): number {
  return binomialCoefficient(n, k) * p ** k * (1 - p) ** (n - k);
}

function binomialCoefficient(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
  return c;
}

/** The probabilities of drawing each tier on a card, as a function of the winning vote
 * margin. votesFor=MAJORITY → all T1; votesFor=BALLOT_COUNT → all T3; a smooth,
 * always-normalised curve in between (T2 peaks at the midpoint). The square terms make
 * a clean T3 sweep require a near-unanimous vote ("do well AND get lucky"), while the
 * realistic 8–11 band still yields a satisfying T2/occasional-T3 mix. */
export function cardTierDistribution(votesFor: number): Record<Tier, number> {
  // margin ∈ [0,1] across the winning range [MAJORITY, BALLOT_COUNT].
  const m = Math.max(
    0,
    Math.min(1, (votesFor - MAJORITY) / (BALLOT_COUNT - MAJORITY)),
  );
  return {
    1: (1 - m) ** 2,
    2: 2 * m * (1 - m),
    3: m ** 2,
  };
}

/** Draw one card's tier from the margin-dependent distribution. */
export function rollCardTier(votesFor: number, rng: RNG): Tier {
  const dist = cardTierDistribution(votesFor);
  const r = rng.next();
  if (r < dist[1]) return 1;
  if (r < dist[1] + dist[2]) return 2;
  return 3;
}

/** The 3 (or fewer, if the catalog is nearly exhausted) cards a confirmed chair drafts
 * from: distinct traits NOT already held, each at a tier rolled from the vote margin.
 * Draw order per card: trait id, then tier (the determinism contract). */
export function drawTraitCards(
  heldTraitIds: readonly ChairTraitId[],
  votesFor: number,
  rng: RNG,
  count = 3,
): ChairTraitInstance[] {
  const available: ChairTraitId[] = CHAIR_TRAITS.map((t) => t.id).filter(
    (id) => !heldTraitIds.includes(id),
  );
  const cards: ChairTraitInstance[] = [];
  for (let i = 0; i < count && available.length > 0; i++) {
    const idx = Math.floor(rng.next() * available.length);
    const traitId = available.splice(idx, 1)[0]!;
    cards.push({ traitId, tier: rollCardTier(votesFor, rng) });
  }
  return cards;
}

/** The President's appointee shown at a confirmation (50/35/15 tier weights; a rare T3
 * challenger is the "jump ship?" temptation). Draw order: name, then trait. */
export function generateChallenger(rng: RNG): Challenger {
  const name = generateChairName(rng);
  const trait = rollTraits(rng, 1)[0]!;
  return { name, trait };
}

// ===========================================================================
// Election FLOW — pure RunState transitions the store wraps with set/persist.
// Kept pure + deterministic (all randomness from run.rng) so the whole
// confirmation interaction is unit-testable without React or timers.
// ===========================================================================

/** Whether the current chair's term has ended (a confirmation is due). Mirrors the
 * term-boundary check the legacy applyTermEnd used. */
export function electionDue(
  chair: ChairmanRecord,
  currentWeek: number,
  config: SimConfig,
): boolean {
  const termLengthWeeks = config.termLengthQuarters * WEEKS_PER_QUARTER;
  const termEnd = chair.startWeek + chair.termsServed * termLengthWeeks;
  return currentWeek >= termEnd;
}

/** If the current chair's term has ended, attach a pending confirmation (drawing the
 * challenger from run.rng); otherwise return the run unchanged. Called by the store
 * right after a live quarter finalises. */
export function beginElection(run: RunState, config: SimConfig): RunState {
  const chair = run.chairmen[run.chairmen.length - 1];
  if (!chair) return run;
  const week = currentMacro(run).week;
  if (!electionDue(chair, week, config)) return run;
  const stats = computeChairmanStats(chair, run.history, week);
  const perBallotP = winProbabilityPerBallot(
    stats,
    chair.termsServed,
    config,
    combineModifiers(chair.traits),
  );
  const challenger = generateChallenger(run.rng);
  return {
    ...run,
    election: { challenger, perBallotP, vote: null, cards: null },
  };
}

/** The player Stands: run the 13-ballot vote from run.rng and, if confirmed, draw the
 * 3-card draft. Returns the run with the resolved vote recorded (the UI replays it). */
export function castConfirmationVote(run: RunState): RunState {
  const e = run.election;
  if (!e || e.vote) return run;
  const chair = run.chairmen[run.chairmen.length - 1];
  const held = chair ? chair.traits.map((t) => t.traitId) : [];
  const vote = tallyConfirmationVote(e.perBallotP, run.rng);
  const cards = vote.confirmed
    ? drawTraitCards(held, vote.votesFor, run.rng)
    : null;
  return { ...run, election: { ...e, vote, cards } };
}

/** Apply a confirmed reappointment: the chair keeps their seat (termsServed + 1) and
 * gains the drafted card. Clears the election. */
export function confirmReappointment(
  run: RunState,
  cardIndex: number,
): RunState {
  const e = run.election;
  if (!e || !e.vote?.confirmed || !e.cards) return run;
  const card = e.cards[cardIndex];
  if (!card) return run;
  const idx = run.chairmen.length - 1;
  const chair = run.chairmen[idx];
  if (!chair) return run;
  const updated: ChairmanRecord = {
    ...chair,
    termsServed: chair.termsServed + 1,
    traits: [...chair.traits, card],
  };
  const event: QuarterEvent = {
    week: currentMacro(run).week,
    kind: "milestone",
    text: `${chair.name} confirmed for term ${updated.termsServed} (${e.vote.votesFor}–${e.vote.votesAgainst}). New strength: ${traitById(card.traitId)?.name ?? card.traitId} ${"★".repeat(card.tier)}.`,
  };
  return {
    ...run,
    chairmen: [...run.chairmen.slice(0, idx), updated],
    election: null,
    events: [...run.events, event],
  };
}

/** Install the shown challenger as the new chair — on a lost vote OR a voluntary step-
 * aside. Ends the current chair, appends the challenger with their one trait, applies
 * the fresh-chair benefit-of-the-doubt credibility recovery, and clears the election.
 * The player's build is thereby reset to the challenger's single trait (the stick). */
export function installChallenger(run: RunState, config: SimConfig): RunState {
  const e = run.election;
  if (!e) return run;
  const idx = run.chairmen.length - 1;
  const outgoing = run.chairmen[idx];
  if (!outgoing) return run;
  const week = currentMacro(run).week;
  const newChair: ChairmanRecord = {
    name: e.challenger.name,
    startWeek: week,
    endWeek: null,
    termsServed: 1,
    traits: [e.challenger.trait],
  };
  // Benefit-of-the-doubt: a discredited bank reverts partway toward the baseline under
  // a fresh face (only when below it). Applied to the latest history state.
  const lastIdx = run.history.length - 1;
  const last = run.history[lastIdx]!;
  const bump = newChairCredibilityRecovery(last.credibility, config);
  const history =
    bump !== 0
      ? [
          ...run.history.slice(0, lastIdx),
          {
            ...last,
            credibility: Math.max(0, Math.min(1, last.credibility + bump)),
          },
        ]
      : run.history;
  const steppedAside = e.vote === null;
  const event: QuarterEvent = {
    week,
    kind: "milestone",
    text: steppedAside
      ? `${outgoing.name} steps aside. ${newChair.name} takes over as central bank chair.`
      : `${outgoing.name} not confirmed (${e.vote!.votesFor}–${e.vote!.votesAgainst}). ${newChair.name} takes over.`,
  };
  return {
    ...run,
    chairName: newChair.name,
    chairmen: [
      ...run.chairmen.slice(0, idx),
      { ...outgoing, endWeek: week },
      newChair,
    ],
    history,
    election: null,
    events: [...run.events, event],
  };
}
