import { describe, expect, it } from "vitest";
import type { ChairmanStats } from "./chairmen";
import { DEFAULT_CONFIG } from "./config";
import {
  BALLOT_COUNT,
  beginElection,
  cardTierDistribution,
  castConfirmationVote,
  confirmProbability,
  confirmReappointment,
  drawTraitCards,
  electionDue,
  generateChallenger,
  installChallenger,
  MAJORITY,
  rollCardTier,
  tallyConfirmationVote,
  winProbabilityPerBallot,
} from "./election";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import {
  CHAIR_TRAITS,
  type ChairTraitInstance,
  combineModifiers,
  NEUTRAL_MODIFIERS,
} from "./traits";
import type { MacroState, RunState } from "./types";

const stats = (o: Partial<ChairmanStats> = {}): ChairmanStats => ({
  weeksServed: 260,
  avgInflationDev: 0,
  avgOutputGap: 0,
  avgFinancialStress: 0,
  finalCredibility: 0.85,
  ...o,
});

const C = DEFAULT_CONFIG;

// ---------------------------------------------------------------------------
// winProbabilityPerBallot
// ---------------------------------------------------------------------------

describe("winProbabilityPerBallot", () => {
  it("rises with credibility", () => {
    const lo = winProbabilityPerBallot(stats({ finalCredibility: 0.4 }), 1, C, NEUTRAL_MODIFIERS);
    const hi = winProbabilityPerBallot(stats({ finalCredibility: 0.95 }), 1, C, NEUTRAL_MODIFIERS);
    expect(hi).toBeGreaterThan(lo);
  });

  it("falls with each term served (retained tenure decay — the natural cap)", () => {
    const t1 = winProbabilityPerBallot(stats(), 1, C, NEUTRAL_MODIFIERS);
    const t5 = winProbabilityPerBallot(stats(), 5, C, NEUTRAL_MODIFIERS);
    expect(t5).toBeLessThan(t1);
  });

  it("Politically Savvy raises it", () => {
    const base = winProbabilityPerBallot(stats(), 1, C, NEUTRAL_MODIFIERS);
    const savvy = winProbabilityPerBallot(
      stats(),
      1,
      C,
      combineModifiers([{ traitId: "politicallySavvy", tier: 2 }]),
    );
    expect(savvy).toBeGreaterThan(base);
  });

  it("falls with inflation miss, recession, and financial stress", () => {
    const good = winProbabilityPerBallot(stats(), 1, C, NEUTRAL_MODIFIERS);
    expect(winProbabilityPerBallot(stats({ avgInflationDev: 0.05 }), 1, C, NEUTRAL_MODIFIERS)).toBeLessThan(good);
    expect(winProbabilityPerBallot(stats({ avgOutputGap: -0.04 }), 1, C, NEUTRAL_MODIFIERS)).toBeLessThan(good);
    expect(winProbabilityPerBallot(stats({ avgFinancialStress: 0.4 }), 1, C, NEUTRAL_MODIFIERS)).toBeLessThan(good);
  });

  it("clamps to [floor, ceil]", () => {
    const terrible = winProbabilityPerBallot(
      stats({ finalCredibility: 0, avgInflationDev: 0.2, avgOutputGap: -0.2, avgFinancialStress: 1 }),
      8,
      C,
      NEUTRAL_MODIFIERS,
    );
    const stellar = winProbabilityPerBallot(stats({ finalCredibility: 1 }), 0, C, combineModifiers([{ traitId: "politicallySavvy", tier: 3 }]));
    expect(terrible).toBe(C.electionWinProbFloor);
    expect(stellar).toBe(C.electionWinProbCeil);
  });
});

// ---------------------------------------------------------------------------
// The vote + the binomial sharpening
// ---------------------------------------------------------------------------

describe("confirmation vote (13 ballots, ≥7)", () => {
  it("BALLOT_COUNT/MAJORITY are 13/7", () => {
    expect(BALLOT_COUNT).toBe(13);
    expect(MAJORITY).toBe(7);
  });

  it("tally is deterministic given the seed and honours the ≥7 rule", () => {
    const a = tallyConfirmationVote(0.6, mulberry32(123));
    const b = tallyConfirmationVote(0.6, mulberry32(123));
    expect(a).toEqual(b);
    expect(a.votesFor + a.votesAgainst).toBe(13);
    expect(a.confirmed).toBe(a.votesFor >= 7);
  });

  it("the binomial SHARPENS p around 0.5 (the predictability property)", () => {
    expect(confirmProbability(0.5)).toBeCloseTo(0.5, 5);
    expect(confirmProbability(0.6)).toBeGreaterThan(0.6); // pushed up
    expect(confirmProbability(0.4)).toBeLessThan(0.4); // pushed down
    expect(confirmProbability(0)).toBe(0);
    expect(confirmProbability(1)).toBeCloseTo(1, 8);
    // monotonic
    expect(confirmProbability(0.7)).toBeGreaterThan(confirmProbability(0.6));
  });

  it("the seeded tally's empirical confirm rate matches the closed form", () => {
    const p = 0.62;
    const rng = mulberry32(99);
    let confirmed = 0;
    const N = 6000;
    for (let i = 0; i < N; i++) if (tallyConfirmationVote(p, rng).confirmed) confirmed++;
    expect(confirmed / N).toBeCloseTo(confirmProbability(p), 1); // within ~0.05
  });

  it("a STRONG record → near-certain confirmation; a POOR one → near-certain out", () => {
    const great = winProbabilityPerBallot(stats({ finalCredibility: 0.95 }), 1, C, NEUTRAL_MODIFIERS);
    const poor = winProbabilityPerBallot(
      stats({ finalCredibility: 0.3, avgInflationDev: 0.04, avgOutputGap: -0.03, avgFinancialStress: 0.3 }),
      1,
      C,
      NEUTRAL_MODIFIERS,
    );
    expect(confirmProbability(great)).toBeGreaterThan(0.85);
    expect(confirmProbability(poor)).toBeLessThan(0.1);
  });

  it("a strong chair can survive several terms (stack ~4-6 traits) but still ages out", () => {
    const strong = stats({ finalCredibility: 0.9 });
    const pc = (t: number) =>
      confirmProbability(winProbabilityPerBallot(strong, t, C, NEUTRAL_MODIFIERS));
    expect(pc(3)).toBeGreaterThan(0.5); // reliable through ~3 terms
    expect(pc(7)).toBeLessThan(0.2); // but the tenure decay caps the reign (~6-7)
    // the survival curve is monotonically falling in terms served
    expect(pc(5)).toBeLessThan(pc(3));
  });
});

// ---------------------------------------------------------------------------
// Reward-tier curve
// ---------------------------------------------------------------------------

describe("cardTierDistribution", () => {
  it("is a normalised probability distribution for every winning margin", () => {
    for (let v = MAJORITY; v <= BALLOT_COUNT; v++) {
      const d = cardTierDistribution(v);
      expect(d[1] + d[2] + d[3]).toBeCloseTo(1, 10);
      expect(d[1]).toBeGreaterThanOrEqual(0);
      expect(d[2]).toBeGreaterThanOrEqual(0);
      expect(d[3]).toBeGreaterThanOrEqual(0);
    }
  });

  it("bare majority (7) → all T1; unanimous (13) → all T3", () => {
    expect(cardTierDistribution(7)).toEqual({ 1: 1, 2: 0, 3: 0 });
    expect(cardTierDistribution(13)).toEqual({ 1: 0, 2: 0, 3: 1 });
  });

  it("T3 rises and T1 falls monotonically with the margin", () => {
    for (let v = MAJORITY; v < BALLOT_COUNT; v++) {
      expect(cardTierDistribution(v + 1)[3]).toBeGreaterThan(cardTierDistribution(v)[3]);
      expect(cardTierDistribution(v + 1)[1]).toBeLessThan(cardTierDistribution(v)[1]);
    }
  });

  it("a clean T3 sweep needs a near-unanimous vote (rare on purpose)", () => {
    // mid-band 10/13 still leans T1/T2, not T3.
    expect(cardTierDistribution(10)[3]).toBeLessThan(0.4);
  });

  it("rollCardTier respects the edges", () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 30; i++) {
      expect(rollCardTier(7, rng)).toBe(1);
      expect(rollCardTier(13, rng)).toBe(3);
    }
  });
});

// ---------------------------------------------------------------------------
// Card draft + challenger
// ---------------------------------------------------------------------------

describe("drawTraitCards", () => {
  it("draws 3 distinct traits not already held, at valid tiers", () => {
    const rng = mulberry32(11);
    const held = ["inflationHawk", "cryptic"] as const;
    const cards = drawTraitCards(held, 10, rng);
    expect(cards.length).toBe(3);
    const ids = cards.map((c) => c.traitId);
    expect(new Set(ids).size).toBe(3);
    for (const c of cards) {
      expect(held).not.toContain(c.traitId);
      expect([1, 2, 3]).toContain(c.tier);
    }
  });

  it("never offers a held trait, even near catalog exhaustion", () => {
    const held = CHAIR_TRAITS.slice(0, 16).map((t) => t.id);
    const cards = drawTraitCards(held, 9, mulberry32(3));
    expect(cards.length).toBe(2); // only 2 traits left to offer
    for (const c of cards) expect(held).not.toContain(c.traitId);
  });

  it("is deterministic given the seed", () => {
    const a = drawTraitCards([], 9, mulberry32(77));
    const b = drawTraitCards([], 9, mulberry32(77));
    expect(a).toEqual(b);
  });
});

describe("generateChallenger", () => {
  it("produces a named chair with one valid trait, deterministically", () => {
    const a = generateChallenger(mulberry32(50));
    const b = generateChallenger(mulberry32(50));
    expect(a).toEqual(b);
    expect(a.name.length).toBeGreaterThan(0);
    expect(CHAIR_TRAITS.map((t) => t.id)).toContain(a.trait.traitId);
    expect([1, 2, 3]).toContain(a.trait.tier);
  });
});

// ---------------------------------------------------------------------------
// Calibration harness (printed for eyeballing; Phase-6 tuning aid)
// ---------------------------------------------------------------------------

describe("election calibration table", () => {
  it("prints performance → per-ballot p → P(confirm) → expected tier mix", () => {
    const strong = (t: number) => ({ label: `strong   t${t}`, s: stats({ finalCredibility: 0.9 }), terms: t });
    const rows: { label: string; s: ChairmanStats; terms: number }[] = [
      { label: "stellar  t1", s: stats({ finalCredibility: 0.98 }), terms: 1 },
      // strong-chair survival curve across terms (the multi-pick / aging-out arc)
      strong(1), strong(3), strong(5), strong(7),
      { label: "decent   t2", s: stats({ finalCredibility: 0.75, avgInflationDev: 0.01 }), terms: 2 },
      { label: "poor     t2", s: stats({ finalCredibility: 0.4, avgInflationDev: 0.04, avgOutputGap: -0.03, avgFinancialStress: 0.25 }), terms: 2 },
    ];
    const lines = ["", "━━━ confirmation calibration (13 ballots, ≥7) ━━━", "  record      |  p/ballot | P(confirm) | E[votes|win] | E[tier|win]"];
    for (const { label, s, terms } of rows) {
      const p = winProbabilityPerBallot(s, terms, C, NEUTRAL_MODIFIERS);
      const pc = confirmProbability(p);
      // E[votes | confirmed] and E[tier | confirmed], by Monte Carlo over the tally.
      const rng = mulberry32(2024);
      let nWin = 0;
      let sumVotes = 0;
      let sumTier = 0;
      const N = 4000;
      for (let i = 0; i < N; i++) {
        const t = tallyConfirmationVote(p, rng);
        if (!t.confirmed) continue;
        nWin++;
        sumVotes += t.votesFor;
        const d = cardTierDistribution(t.votesFor);
        sumTier += d[1] * 1 + d[2] * 2 + d[3] * 3;
      }
      const eVotes = nWin ? (sumVotes / nWin).toFixed(1) : "—";
      const eTier = nWin ? (sumTier / nWin).toFixed(2) : "—";
      lines.push(
        `  ${label} |   ${(p * 100).toFixed(0).padStart(3)}%   |   ${(pc * 100).toFixed(1).padStart(5)}%  |     ${eVotes.padStart(4)}     |    ${eTier}`,
      );
    }
    // eslint-disable-next-line no-console
    console.log(lines.join("\n"));
    expect(true).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Election FLOW (the pure RunState transitions the store wraps)
// ---------------------------------------------------------------------------

const TERM_WEEKS = C.termLengthQuarters * 13;

function makeRun(opts: {
  week: number;
  termsServed?: number;
  traits?: ChairTraitInstance[];
  macro?: Partial<MacroState>;
  seed?: number;
}): RunState {
  const base = createCalmInitialState(C);
  const macro: MacroState = { ...base, week: opts.week, ...opts.macro };
  return {
    countryName: "Test",
    chairName: "Chair A",
    chairmen: [
      {
        name: "Chair A",
        startWeek: 0,
        endWeek: null,
        termsServed: opts.termsServed ?? 1,
        traits: opts.traits ?? [],
      },
    ],
    history: [macro],
    releases: [],
    peerReleases: {},
    events: [],
    decisions: [],
    election: null,
    rng: mulberry32(opts.seed ?? 1),
    noiseRng: mulberry32(99),
    seed: opts.seed ?? 1,
  };
}

describe("electionDue", () => {
  it("fires exactly at the term boundary, scaled by terms served", () => {
    const chair = makeRun({ week: 0 }).chairmen[0]!;
    expect(electionDue(chair, TERM_WEEKS - 1, C)).toBe(false);
    expect(electionDue(chair, TERM_WEEKS, C)).toBe(true);
    const twoTerms = { ...chair, termsServed: 2 };
    expect(electionDue(twoTerms, 2 * TERM_WEEKS - 1, C)).toBe(false);
    expect(electionDue(twoTerms, 2 * TERM_WEEKS, C)).toBe(true);
  });
});

describe("beginElection", () => {
  it("attaches a pending confirmation only at a term boundary", () => {
    expect(beginElection(makeRun({ week: TERM_WEEKS - 13 }), C).election).toBeNull();
    const due = beginElection(makeRun({ week: TERM_WEEKS }), C);
    expect(due.election).not.toBeNull();
    expect(due.election!.vote).toBeNull();
    expect(due.election!.cards).toBeNull();
    expect(due.election!.perBallotP).toBeGreaterThan(0);
    expect(CHAIR_TRAITS.map((t) => t.id)).toContain(due.election!.challenger.trait.traitId);
  });

  it("is deterministic given the seed", () => {
    const a = beginElection(makeRun({ week: TERM_WEEKS, seed: 7 }), C);
    const b = beginElection(makeRun({ week: TERM_WEEKS, seed: 7 }), C);
    expect(a.election).toEqual(b.election);
  });
});

describe("confirmation flow — WIN → draft → reappoint", () => {
  it("a strong record confirms, drafts 3 cards, and reappoints with the chosen card", () => {
    const pending = beginElection(
      makeRun({ week: TERM_WEEKS, macro: { credibility: 0.99 }, seed: 3 }),
      C,
    );
    const voted = castConfirmationVote(pending);
    expect(voted.election!.vote!.confirmed).toBe(true);
    expect(voted.election!.cards).toHaveLength(3);

    const card = voted.election!.cards![0]!;
    const after = confirmReappointment(voted, 0);
    expect(after.election).toBeNull();
    const chair = after.chairmen[after.chairmen.length - 1]!;
    expect(chair.name).toBe("Chair A"); // same chair, reappointed
    expect(chair.termsServed).toBe(2);
    expect(chair.traits).toContainEqual(card);
    expect(after.events.length).toBeGreaterThan(0);
  });
});

describe("confirmation flow — LOSE → challenger takes over (build reset)", () => {
  it("a poor record is rejected and the challenger is installed", () => {
    const pending = beginElection(
      makeRun({
        week: TERM_WEEKS,
        traits: [{ traitId: "inflationHawk", tier: 3 }],
        macro: { credibility: 0.1, inflation: 0.12, outputGap: -0.05, financialStress: 0.5 },
        seed: 3,
      }),
      C,
    );
    const challenger = pending.election!.challenger;
    const voted = castConfirmationVote(pending);
    expect(voted.election!.vote!.confirmed).toBe(false);
    expect(voted.election!.cards).toBeNull();

    const after = installChallenger(voted, C);
    expect(after.election).toBeNull();
    expect(after.chairmen).toHaveLength(2);
    const newChair = after.chairmen[after.chairmen.length - 1]!;
    expect(newChair.name).toBe(challenger.name);
    expect(newChair.traits).toEqual([challenger.trait]); // build reset to one trait
    expect(after.chairmen[0]!.endWeek).toBe(TERM_WEEKS);
    expect(after.chairName).toBe(challenger.name);
  });
});

describe("step aside (decline to run) → challenger takes over without a vote", () => {
  it("installs the challenger directly from the pending state", () => {
    const pending = beginElection(makeRun({ week: TERM_WEEKS, seed: 5 }), C);
    const challenger = pending.election!.challenger;
    const after = installChallenger(pending, C); // vote === null path
    expect(after.election).toBeNull();
    expect(after.chairmen[after.chairmen.length - 1]!.name).toBe(challenger.name);
    expect(after.events.some((e) => e.text.includes("steps aside"))).toBe(true);
  });
});
