// Chair traits — small parameter modifiers that shape how a chair's tenure
// plays. Each chair carries a single ChairTraitInstance (traitId + tier).
// Tier 1 = mild, Tier 2 = base (described values), Tier 3 = amplified.
// Effects scale with tier in BOTH directions: tier 3 is higher upside AND
// higher downside.
//
// Design intent: every trait has at least one downside. Pure stat boosts make
// the game pay-to-win-feeling; bidirectional traits keep them interesting.

import type { RNG } from "./rng";

export type Tier = 1 | 2 | 3;

/** The fixed catalog of chair-trait ids (see CHAIR_TRAITS). A closed domain, so a
 * literal union: a typo'd or dropped trait id becomes a compile error, and CHAIR_TRAITS
 * is checked to carry exactly these ids. Add a trait here and to the catalog together. */
export type ChairTraitId =
  | "inflationHawk"
  | "bondMarketDarling"
  | "plainSpoken"
  | "cryptic"
  | "bankFriendly"
  | "independent"
  | "politicallySavvy"
  | "housingSpecialist"
  | "fxHawk";

export interface ChairTraitInstance {
  traitId: ChairTraitId;
  tier: Tier;
}

export const TIER_FACTORS: Readonly<Record<Tier, number>> = {
  1: 0.5,
  2: 1.0,
  3: 1.5,
};

/** All numerical effects a trait can have. Multipliers default to 1, additive
 * shifts default to 0. */
export interface ChairModifierEffects {
  /** One-time credibility bump applied when the chair takes office. */
  initialCredibilityBonus?: number;
  /** Multiplies the partial-adjustment speed at which credibility tracks its
   * target — so it scales BOTH decay (under deviations) AND recovery afterward.
   * <1 = chair more resilient but also slower to rebuild credibility. */
  credibilityDecayMultiplier?: number;
  /** Multiplies how much credibility weights forward-guidance pricing. */
  forwardGuidanceWeight?: number;
  /** Multiplies the credibility +bp from a guidance hit. */
  guidanceHitBonusMultiplier?: number;
  /** Multiplies the credibility −bp from a guidance miss. */
  guidanceMissPenaltyMultiplier?: number;
  /** Multiplies FX intervention effectiveness. */
  fxInterventionMultiplier?: number;
  /** Multiplies QE term-premium compression strength. */
  qeTermPremiumMultiplier?: number;
  /** Adds to the base reappointment probability (politically savvy = +; independent = −). */
  reappointmentBaseShift?: number;
  /** Multiplies the LTV-cap macroprudential effect on housing credit. */
  ltvEffectMultiplier?: number;
  /** Multiplies sectoral baseline credit growth across all sectors. */
  creditGrowthMultiplier?: number;
}

export type DescriptionTone = "positive" | "neutral" | "negative";

export interface DescriptionLine {
  /** String for tier-invariant text, or function that renders for a tier factor. */
  text: string | ((tierFactor: number) => string);
  tone: DescriptionTone;
}

export interface ChairTrait {
  id: ChairTraitId;
  name: string;
  description: readonly DescriptionLine[];
  effects: ChairModifierEffects;
}

/** Resolved modifier struct used inside the sim — multipliers default to 1,
 * additive shifts to 0. */
export interface ChairModifiers {
  initialCredibilityBonus: number;
  credibilityDecayMultiplier: number;
  forwardGuidanceWeight: number;
  guidanceHitBonusMultiplier: number;
  guidanceMissPenaltyMultiplier: number;
  fxInterventionMultiplier: number;
  qeTermPremiumMultiplier: number;
  reappointmentBaseShift: number;
  ltvEffectMultiplier: number;
  creditGrowthMultiplier: number;
}

export const NEUTRAL_MODIFIERS: ChairModifiers = {
  initialCredibilityBonus: 0,
  credibilityDecayMultiplier: 1,
  forwardGuidanceWeight: 1,
  guidanceHitBonusMultiplier: 1,
  guidanceMissPenaltyMultiplier: 1,
  fxInterventionMultiplier: 1,
  qeTermPremiumMultiplier: 1,
  reappointmentBaseShift: 0,
  ltvEffectMultiplier: 1,
  creditGrowthMultiplier: 1,
};

/** "+10pp" / "−5pp" formatter that scales the base value by tier factor. */
const ppLine =
  (base: number) =>
  (f: number): string => {
    const v = base * f;
    const sign = v >= 0 ? "+" : "−";
    return `${sign}${Math.abs(v).toFixed(v < 1 && v > -1 ? 1 : 0)}pp`;
  };

/** "%" formatter for "X% slower" / "X% faster" effects. */
const pctMagnitude = (base: number) => (f: number) =>
  `${Math.abs(base * f * 100).toFixed(0)}%`;

/** "Y×" multiplier text where the deviation from 1 scales by tier. Uses the
 * same scaleMultiplier the sim uses, so displayed and applied values agree. */
const xMultiplier = (base: number) => (f: number) => {
  const effective = scaleMultiplier(base, f);
  return `${effective.toFixed(2).replace(/0$/, "").replace(/\.$/, "")}×`;
};

export const CHAIR_TRAITS: readonly ChairTrait[] = [
  {
    id: "inflationHawk",
    name: "Inflation Hawk",
    description: [
      { text: "Volcker-style anti-inflation reputation", tone: "neutral" },
      {
        text: (f) => `${ppLine(10)(f)} starting credibility`,
        tone: "positive",
      },
      {
        text: (f) =>
          `credibility decays ${pctMagnitude(0.4)(f)} slower under deviations`,
        tone: "positive",
      },
      {
        text: (f) =>
          `forward-guidance miss is ${pctMagnitude(0.5)(f)} more damaging`,
        tone: "negative",
      },
    ],
    effects: {
      initialCredibilityBonus: 0.10,
      credibilityDecayMultiplier: 0.6,
      guidanceMissPenaltyMultiplier: 1.5,
    },
  },
  {
    id: "bondMarketDarling",
    name: "Bond Market Darling",
    description: [
      { text: "Markets believe and price you in", tone: "neutral" },
      {
        text: (f) => `forward guidance weighted ${xMultiplier(1.5)(f)}`,
        tone: "positive",
      },
      {
        text: (f) =>
          `QE term-premium effect amplified ${pctMagnitude(0.4)(f)}`,
        tone: "positive",
      },
      {
        text: (f) =>
          `reappointment base ${ppLine(-5)(f)} (markets-too-cosy)`,
        tone: "negative",
      },
    ],
    effects: {
      forwardGuidanceWeight: 1.5,
      qeTermPremiumMultiplier: 1.4,
      reappointmentBaseShift: -0.05,
    },
  },
  {
    id: "plainSpoken",
    name: "Plain-Spoken",
    description: [
      { text: "What you say is what you mean — high variance", tone: "neutral" },
      {
        text: (f) =>
          `guidance hits earn ${pctMagnitude(0.5)(f)} more credibility`,
        tone: "positive",
      },
      {
        text: (f) =>
          `guidance misses cost ${pctMagnitude(0.5)(f)} more credibility`,
        tone: "negative",
      },
    ],
    effects: {
      guidanceHitBonusMultiplier: 1.5,
      guidanceMissPenaltyMultiplier: 1.5,
    },
  },
  {
    id: "cryptic",
    name: "Cryptic",
    description: [
      { text: "Greenspan-style fog", tone: "neutral" },
      {
        text: (f) =>
          `guidance miss costs ${(scaleMultiplier(0.3, f) * 100).toFixed(0)}% of normal`,
        tone: "positive",
      },
      {
        text: (f) =>
          `markets weight your guidance at ${(scaleMultiplier(0.5, f) * 100).toFixed(0)}% of normal`,
        tone: "negative",
      },
    ],
    effects: {
      forwardGuidanceWeight: 0.5,
      guidanceMissPenaltyMultiplier: 0.3,
    },
  },
  {
    id: "bankFriendly",
    name: "Bank-Friendly",
    description: [
      { text: "Banks lend more freely under you", tone: "neutral" },
      {
        text: (f) => `baseline credit growth +${pctMagnitude(0.10)(f)}`,
        tone: "positive",
      },
      {
        text: (f) =>
          `macroprudential LTV caps work ${pctMagnitude(0.30)(f)} less`,
        tone: "negative",
      },
    ],
    effects: {
      creditGrowthMultiplier: 1.10,
      ltvEffectMultiplier: 0.7,
    },
  },
  {
    id: "independent",
    name: "Independent",
    description: [
      {
        text: "Markets love your autonomy; politicians distrust it",
        tone: "neutral",
      },
      {
        text: (f) => `${ppLine(10)(f)} starting credibility`,
        tone: "positive",
      },
      {
        text: (f) => `reappointment base ${ppLine(-15)(f)}`,
        tone: "negative",
      },
    ],
    effects: {
      initialCredibilityBonus: 0.10,
      reappointmentBaseShift: -0.15,
    },
  },
  {
    id: "politicallySavvy",
    name: "Politically Savvy",
    description: [
      { text: "You know how the appointment process works", tone: "neutral" },
      {
        text: (f) => `reappointment base ${ppLine(20)(f)}`,
        tone: "positive",
      },
      {
        text: (f) => `credibility decays ${pctMagnitude(0.20)(f)} faster`,
        tone: "negative",
      },
    ],
    effects: {
      reappointmentBaseShift: 0.20,
      credibilityDecayMultiplier: 1.2,
    },
  },
  {
    id: "housingSpecialist",
    name: "Sectoral Specialist (Housing)",
    description: [
      {
        text: "You wrote the book on macroprudential housing policy",
        tone: "neutral",
      },
      {
        text: (f) => `LTV cap effects ${xMultiplier(2.0)(f)} as strong`,
        tone: "positive",
      },
      {
        text: (f) =>
          `QE term-premium effect ${pctMagnitude(0.30)(f)} weaker`,
        tone: "negative",
      },
    ],
    effects: {
      ltvEffectMultiplier: 2.0,
      qeTermPremiumMultiplier: 0.7,
    },
  },
  {
    id: "fxHawk",
    name: "FX Hawk",
    description: [
      { text: "Active currency manager", tone: "neutral" },
      {
        text: (f) =>
          `FX intervention ${xMultiplier(2.0)(f)} as effective`,
        tone: "positive",
      },
      {
        text: (f) =>
          `domestic credit growth dampened ${pctMagnitude(0.05)(f)}`,
        tone: "negative",
      },
    ],
    effects: {
      fxInterventionMultiplier: 2.0,
      creditGrowthMultiplier: 0.95,
    },
  },
];

// Takes a plain string (not ChairTraitId) because this is the lookup at the
// deserialization boundary: a persisted trait id may not match the current catalog,
// in which case the caller relies on the undefined return.
export function traitById(id: string): ChairTrait | undefined {
  return CHAIR_TRAITS.find((t) => t.id === id);
}

/** Resolve a description line's text given a tier factor. */
export function renderDescriptionLine(
  line: DescriptionLine,
  tierFactor: number,
): string {
  return typeof line.text === "string" ? line.text : line.text(tierFactor);
}

/** Stars / dots for visual tier display. */
export function tierStars(tier: Tier): string {
  return "★".repeat(tier) + "☆".repeat(3 - tier);
}

// Floored at 0: at tier 3 (factor 1.5) a strong reduction multiplier (base <
// ~0.334, e.g. Cryptic's 0.3) would otherwise go negative and INVERT the effect
// it scales (a guidance miss would *add* credibility). 0 = "fully neutralised".
// Single source of truth — the display formatters above call this too.
function scaleMultiplier(base: number, factor: number): number {
  return Math.max(0, 1 + (base - 1) * factor);
}

export function combineModifiers(
  traits: readonly ChairTraitInstance[],
): ChairModifiers {
  const m: ChairModifiers = { ...NEUTRAL_MODIFIERS };
  for (const inst of traits) {
    const trait = traitById(inst.traitId);
    if (!trait) continue;
    const f = TIER_FACTORS[inst.tier];
    const e = trait.effects;
    if (e.initialCredibilityBonus !== undefined)
      m.initialCredibilityBonus += e.initialCredibilityBonus * f;
    if (e.credibilityDecayMultiplier !== undefined)
      m.credibilityDecayMultiplier *= scaleMultiplier(
        e.credibilityDecayMultiplier,
        f,
      );
    if (e.forwardGuidanceWeight !== undefined)
      m.forwardGuidanceWeight *= scaleMultiplier(e.forwardGuidanceWeight, f);
    if (e.guidanceHitBonusMultiplier !== undefined)
      m.guidanceHitBonusMultiplier *= scaleMultiplier(
        e.guidanceHitBonusMultiplier,
        f,
      );
    if (e.guidanceMissPenaltyMultiplier !== undefined)
      m.guidanceMissPenaltyMultiplier *= scaleMultiplier(
        e.guidanceMissPenaltyMultiplier,
        f,
      );
    if (e.fxInterventionMultiplier !== undefined)
      m.fxInterventionMultiplier *= scaleMultiplier(
        e.fxInterventionMultiplier,
        f,
      );
    if (e.qeTermPremiumMultiplier !== undefined)
      m.qeTermPremiumMultiplier *= scaleMultiplier(
        e.qeTermPremiumMultiplier,
        f,
      );
    if (e.reappointmentBaseShift !== undefined)
      m.reappointmentBaseShift += e.reappointmentBaseShift * f;
    if (e.ltvEffectMultiplier !== undefined)
      m.ltvEffectMultiplier *= scaleMultiplier(e.ltvEffectMultiplier, f);
    if (e.creditGrowthMultiplier !== undefined)
      m.creditGrowthMultiplier *= scaleMultiplier(e.creditGrowthMultiplier, f);
  }
  return m;
}

/** Roll N distinct random trait instances for a successor chair. Tier weights:
 * 1 = 50%, 2 = 35%, 3 = 15%. Tier 3 chairs are rare and dramatic. */
export function rollTraits(rng: RNG, count = 1): ChairTraitInstance[] {
  const pool = CHAIR_TRAITS.map((t) => t.id);
  const picked: ChairTraitInstance[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    const idx = Math.floor(rng.next() * pool.length);
    const chosen = pool.splice(idx, 1)[0];
    if (!chosen) continue;
    picked.push({ traitId: chosen, tier: rollTier(rng) });
  }
  return picked;
}

function rollTier(rng: RNG): Tier {
  const r = rng.next();
  if (r < 0.5) return 1;
  if (r < 0.85) return 2;
  return 3;
}
