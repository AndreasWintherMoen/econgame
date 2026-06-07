// Chair traits — the gamified reputation-progression layer. Each chair carries a
// LIST of ChairTraitInstance (traitId + tier); the player starts with one signature
// trait at tier 3 and earns more by surviving the 5-year confirmation vote (see
// election.ts + the reappointment flow). Foreign governors accumulate traits too.
//
// Design (post-2026-06 rework — see planning/chairman-traits-progression-plan.md):
// every trait is a SINGLE, POSITIVE, SPECIALISED buff that amplifies one tool or
// playstyle. No downsides — the "cost" lives at the career level (losing a
// confirmation vote resets your whole build). The field→trait mapping is 1:1, so a
// chair's modifiers are just the set of independent buffs they've collected.
//
// Tier scales the magnitude in one direction: T1 = 0.5×, T2 = 1.0× (the base,
// described values), T3 = 2.0× — wide enough that a tier-3 trait genuinely matters.

import type { RNG } from "./rng";

export type Tier = 1 | 2 | 3;

/** The fixed catalog of chair-trait ids (see CHAIR_TRAITS). A closed domain, so a
 * literal union: a typo'd or dropped trait id becomes a compile error, and CHAIR_TRAITS
 * is checked to carry exactly these ids. Add a trait here and to the catalog together. */
export type ChairTraitId =
  | "inflationHawk"
  | "plainSpoken"
  | "cryptic"
  | "bankFriendly"
  | "qeMaestro"
  | "housingSpecialist"
  | "fxHawk"
  | "independent"
  | "politicallySavvy"
  | "dualMandateDove"
  | "capitalArchitect"
  | "lenderOfLastResort"
  | "reserveRequirementHand"
  | "bubbleHunter"
  | "steadyHand"
  | "expectationsAnchor"
  | "householdDebtSentinel"
  | "forbearance";

export interface ChairTraitInstance {
  traitId: ChairTraitId;
  tier: Tier;
}

export const TIER_FACTORS: Readonly<Record<Tier, number>> = {
  1: 0.5,
  2: 1.0,
  3: 2.0,
};

/** All numerical effects a trait can have. Each is OPTIONAL on a trait (a trait sets
 * exactly one). Multiplicative effects default to 1, additive shifts to 0. A multiplier
 * <1 and a multiplier >1 are both "good for the player" depending on the knob (e.g.
 * slowing credibility decay vs. boosting QE) — every trait is a net positive. */
export interface ChairModifierEffects {
  /** Multiplies the partial-adjustment speed at which credibility tracks its target
   * (so <1 = credibility erodes slower under both deviations AND policy error). */
  credibilityDecayMultiplier?: number;
  /** Multiplies how much of your published rate path the market prices in
   * (config.pathBelievabilityWeight). >1 = guidance moves long rates harder. */
  pathBelievabilityMultiplier?: number;
  /** Multiplies the credibility nick from an un-telegraphed (surprise) move
   * (config.surpriseCredScale). <1 = off-path moves cost less credibility. */
  surpriseCredScaleMultiplier?: number;
  /** Multiplies sectoral baseline credit growth across all sectors. */
  creditGrowthMultiplier?: number;
  /** Multiplies QE term-premium compression strength. */
  qeTermPremiumMultiplier?: number;
  /** Multiplies the LTV-cap macroprudential effect on housing credit. */
  ltvEffectMultiplier?: number;
  /** Multiplies FX intervention effectiveness. */
  fxInterventionMultiplier?: number;
  /** Multiplies the credibility-driven inflation-risk premium markets demand
   * (config.inflationRiskPremiumScale). <1 = cheaper long financing. */
  inflationRiskPremiumMultiplier?: number;
  /** Adds to the per-ballot confirmation-vote win probability (see election.ts). */
  reappointmentBaseShift?: number;
  /** Multiplies the automatic-fiscal-stabilizer downturn cushion
   * (config.fiscalStabilizerStrength). >1 = shallower recessions. */
  fiscalStabilizerMultiplier?: number;
  /** Multiplies the countercyclical-capital-buffer cushioning gain
   * (config.capitalBufferCushionGain). >1 = buffers absorb more stress. */
  capitalBufferCushionMultiplier?: number;
  /** Multiplies discount-window transmission strength
   * (config.isDiscountSpreadSensitivity). >1 = the window moves the real rate more. */
  isDiscountSpreadSensitivityMultiplier?: number;
  /** Multiplies reserve-ratio transmission strength (config.reservesDampening). */
  reservesDampeningMultiplier?: number;
  /** Multiplies the credit financial-accelerator coefficient
   * (config.creditProcyclicality). <1 = booms/cycles run cooler and steadier. */
  creditProcyclicalityMultiplier?: number;
  /** Multiplies the financial-stress pulse from an un-telegraphed rate move
   * (config.financialStressPolicyRateSensitivity). <1 = your moves jolt markets less. */
  policyShockStressMultiplier?: number;
  /** Multiplies the credibility weight in the Phillips-curve expectations term
   * (config.pcExpectationsCredibilityWeight). >1 = credibility anchors pricing more. */
  pcExpectationsCredibilityMultiplier?: number;
  /** Multiplies the household DTI-cap gate band (config.dtiCapGateBand). >1 = the cap
   * throttles a household credit boom harder. */
  dtiGateBandMultiplier?: number;
  /** Multiplies the recession→household-default sensitivity in downturns
   * (config.tierDefaultRecessionSensitivity). <1 = fewer defaults in slumps. */
  recessionDefaultMultiplier?: number;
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

/** Resolved modifier struct used inside the sim — every field present, multipliers
 * default to 1, additive shifts to 0. */
export interface ChairModifiers {
  credibilityDecayMultiplier: number;
  pathBelievabilityMultiplier: number;
  surpriseCredScaleMultiplier: number;
  creditGrowthMultiplier: number;
  qeTermPremiumMultiplier: number;
  ltvEffectMultiplier: number;
  fxInterventionMultiplier: number;
  inflationRiskPremiumMultiplier: number;
  reappointmentBaseShift: number;
  fiscalStabilizerMultiplier: number;
  capitalBufferCushionMultiplier: number;
  isDiscountSpreadSensitivityMultiplier: number;
  reservesDampeningMultiplier: number;
  creditProcyclicalityMultiplier: number;
  policyShockStressMultiplier: number;
  pcExpectationsCredibilityMultiplier: number;
  dtiGateBandMultiplier: number;
  recessionDefaultMultiplier: number;
}

export const NEUTRAL_MODIFIERS: ChairModifiers = {
  credibilityDecayMultiplier: 1,
  pathBelievabilityMultiplier: 1,
  surpriseCredScaleMultiplier: 1,
  creditGrowthMultiplier: 1,
  qeTermPremiumMultiplier: 1,
  ltvEffectMultiplier: 1,
  fxInterventionMultiplier: 1,
  inflationRiskPremiumMultiplier: 1,
  reappointmentBaseShift: 0,
  fiscalStabilizerMultiplier: 1,
  capitalBufferCushionMultiplier: 1,
  isDiscountSpreadSensitivityMultiplier: 1,
  reservesDampeningMultiplier: 1,
  creditProcyclicalityMultiplier: 1,
  policyShockStressMultiplier: 1,
  pcExpectationsCredibilityMultiplier: 1,
  dtiGateBandMultiplier: 1,
  recessionDefaultMultiplier: 1,
};

// --- Description formatters (display-only; all derive from the same scaleMultiplier
// the sim uses, so the shown value and the applied value always agree). ---

/** "Y×" multiplier text where the deviation from 1 scales by tier. */
const xMul = (base: number) => (f: number): string => {
  const v = scaleMultiplier(base, f);
  return `${v.toFixed(2).replace(/0$/, "").replace(/\.$/, "")}×`;
};
/** "X%" reduction text for a reducer multiplier (base < 1). */
const lessPct = (base: number) => (f: number): string =>
  `${Math.round((1 - scaleMultiplier(base, f)) * 100)}%`;
/** "X%" increase text for a booster multiplier (base > 1). */
const morePct = (base: number) => (f: number): string =>
  `${Math.round((scaleMultiplier(base, f) - 1) * 100)}%`;
/** "+Npp" additive text (e.g. the per-ballot confirmation bonus). */
const ppPlus = (base: number) => (f: number): string =>
  `+${(base * f * 100).toFixed(0)}pp`;

export const CHAIR_TRAITS: readonly ChairTrait[] = [
  {
    id: "inflationHawk",
    name: "Inflation Hawk",
    description: [
      { text: "Volcker-style anti-inflation resolve", tone: "neutral" },
      {
        text: (f) => `credibility erodes ${lessPct(0.7)(f)} slower`,
        tone: "positive",
      },
    ],
    effects: { credibilityDecayMultiplier: 0.7 },
  },
  {
    id: "plainSpoken",
    name: "Plain-Spoken",
    description: [
      { text: "What you say is what you mean — markets listen", tone: "neutral" },
      {
        text: (f) => `markets price ${xMul(1.2)(f)} as much of your rate path`,
        tone: "positive",
      },
    ],
    effects: { pathBelievabilityMultiplier: 1.2 },
  },
  {
    id: "cryptic",
    name: "Cryptic",
    description: [
      { text: "Greenspan-style constructive ambiguity", tone: "neutral" },
      {
        text: (f) => `off-path moves cost ${lessPct(0.6)(f)} less credibility`,
        tone: "positive",
      },
    ],
    effects: { surpriseCredScaleMultiplier: 0.6 },
  },
  {
    id: "bankFriendly",
    name: "Bank-Friendly",
    description: [
      { text: "Banks lend more freely under you", tone: "neutral" },
      {
        text: (f) => `baseline credit growth ${morePct(1.12)(f)} higher`,
        tone: "positive",
      },
    ],
    effects: { creditGrowthMultiplier: 1.12 },
  },
  {
    id: "qeMaestro",
    name: "QE Maestro",
    description: [
      { text: "Markets front-run your asset purchases", tone: "neutral" },
      {
        text: (f) => `QE term-premium effect ${xMul(1.4)(f)} as strong`,
        tone: "positive",
      },
    ],
    effects: { qeTermPremiumMultiplier: 1.4 },
  },
  {
    id: "housingSpecialist",
    name: "Housing Specialist",
    description: [
      { text: "You wrote the book on housing macroprudential policy", tone: "neutral" },
      {
        text: (f) => `LTV caps ${xMul(1.8)(f)} as effective`,
        tone: "positive",
      },
    ],
    effects: { ltvEffectMultiplier: 1.8 },
  },
  {
    id: "fxHawk",
    name: "FX Hawk",
    description: [
      { text: "Active, skilled currency manager", tone: "neutral" },
      {
        text: (f) => `FX intervention ${xMul(1.8)(f)} as effective`,
        tone: "positive",
      },
    ],
    effects: { fxInterventionMultiplier: 1.8 },
  },
  {
    id: "independent",
    name: "Independent",
    description: [
      { text: "Markets trust your autonomy", tone: "neutral" },
      {
        text: (f) => `inflation-risk premium ${lessPct(0.6)(f)} lower`,
        tone: "positive",
      },
    ],
    effects: { inflationRiskPremiumMultiplier: 0.6 },
  },
  {
    id: "politicallySavvy",
    name: "Politically Savvy",
    description: [
      { text: "You know how the confirmation process works", tone: "neutral" },
      {
        text: (f) => `${ppPlus(0.08)(f)} per confirmation ballot`,
        tone: "positive",
      },
    ],
    effects: { reappointmentBaseShift: 0.08 },
  },
  {
    id: "dualMandateDove",
    name: "Dual-Mandate Dove",
    description: [
      { text: "Maximum-employment first; you cushion the real economy", tone: "neutral" },
      {
        text: (f) => `downturn fiscal cushion ${xMul(1.5)(f)} as strong`,
        tone: "positive",
      },
    ],
    effects: { fiscalStabilizerMultiplier: 1.5 },
  },
  {
    id: "capitalArchitect",
    name: "Capital Architect",
    description: [
      { text: "Basel-III countercyclical-buffer architect", tone: "neutral" },
      {
        text: (f) => `capital-buffer cushioning ${xMul(1.5)(f)} as strong`,
        tone: "positive",
      },
    ],
    effects: { capitalBufferCushionMultiplier: 1.5 },
  },
  {
    id: "lenderOfLastResort",
    name: "Lender of Last Resort",
    description: [
      { text: "Bagehot's heir — you backstop the system", tone: "neutral" },
      {
        text: (f) => `discount-window transmission ${xMul(1.5)(f)} as strong`,
        tone: "positive",
      },
    ],
    effects: { isDiscountSpreadSensitivityMultiplier: 1.5 },
  },
  {
    id: "reserveRequirementHand",
    name: "Reserve-Requirement Hand",
    description: [
      { text: "EM-style quantity-tool master", tone: "neutral" },
      {
        text: (f) => `reserve-ratio transmission ${xMul(1.5)(f)} as strong`,
        tone: "positive",
      },
    ],
    effects: { reservesDampeningMultiplier: 1.5 },
  },
  {
    id: "bubbleHunter",
    name: "Bubble-Hunter",
    description: [
      { text: "Lean-against-the-wind financial-stability hawk", tone: "neutral" },
      {
        text: (f) => `credit accelerator ${lessPct(0.6)(f)} weaker`,
        tone: "positive",
      },
    ],
    effects: { creditProcyclicalityMultiplier: 0.6 },
  },
  {
    id: "steadyHand",
    name: "Steady Hand",
    description: [
      { text: "Gradualist — you never blindside the market", tone: "neutral" },
      {
        text: (f) => `rate-move market stress ${lessPct(0.6)(f)} lower`,
        tone: "positive",
      },
    ],
    effects: { policyShockStressMultiplier: 0.6 },
  },
  {
    id: "expectationsAnchor",
    name: "Expectations Anchor",
    description: [
      { text: "Inflation-targeting institution-builder", tone: "neutral" },
      {
        text: (f) => `credibility anchors pricing ${xMul(1.4)(f)} as strongly`,
        tone: "positive",
      },
    ],
    effects: { pcExpectationsCredibilityMultiplier: 1.4 },
  },
  {
    id: "householdDebtSentinel",
    name: "Household-Debt Sentinel",
    description: [
      { text: "Guardian of the household balance sheet", tone: "neutral" },
      {
        text: (f) => `DTI cap ${xMul(1.5)(f)} as effective`,
        tone: "positive",
      },
    ],
    effects: { dtiGateBandMultiplier: 1.5 },
  },
  {
    id: "forbearance",
    name: "Forbearance",
    description: [
      { text: "You shield households through the downturn", tone: "neutral" },
      {
        text: (f) => `downturn defaults ${lessPct(0.6)(f)} lower`,
        tone: "positive",
      },
    ],
    effects: { recessionDefaultMultiplier: 0.6 },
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

// Floored at 0: at tier 3 (factor 2.0) a strong reduction multiplier (base ≤ 0.5,
// e.g. several traits' 0.6) lands at or above 0 — a base of 0.5 reaches exactly 0 (a
// fully-neutralised knob, an intended ceiling), and anything below would otherwise
// INVERT the effect it scales. 0 = "fully neutralised", never inverted.
// Single source of truth — the display formatters above call this too.
function scaleMultiplier(base: number, factor: number): number {
  return Math.max(0, 1 + (base - 1) * factor);
}

// The two value-kinds, keyed for a DRY-but-type-safe combine (each key is constrained
// to a real ChairModifiers field, so a typo is a compile error — same guarantee the
// old per-field block gave, without 18 hand-written lines to drift out of sync).
const MULTIPLIER_FIELDS = [
  "credibilityDecayMultiplier",
  "pathBelievabilityMultiplier",
  "surpriseCredScaleMultiplier",
  "creditGrowthMultiplier",
  "qeTermPremiumMultiplier",
  "ltvEffectMultiplier",
  "fxInterventionMultiplier",
  "inflationRiskPremiumMultiplier",
  "fiscalStabilizerMultiplier",
  "capitalBufferCushionMultiplier",
  "isDiscountSpreadSensitivityMultiplier",
  "reservesDampeningMultiplier",
  "creditProcyclicalityMultiplier",
  "policyShockStressMultiplier",
  "pcExpectationsCredibilityMultiplier",
  "dtiGateBandMultiplier",
  "recessionDefaultMultiplier",
] as const satisfies readonly (keyof ChairModifiers)[];

const ADDITIVE_FIELDS = [
  "reappointmentBaseShift",
] as const satisfies readonly (keyof ChairModifiers)[];

export function combineModifiers(
  traits: readonly ChairTraitInstance[],
): ChairModifiers {
  const m: ChairModifiers = { ...NEUTRAL_MODIFIERS };
  for (const inst of traits) {
    const trait = traitById(inst.traitId);
    if (!trait) continue;
    const f = TIER_FACTORS[inst.tier];
    const e = trait.effects;
    for (const key of MULTIPLIER_FIELDS) {
      const v = e[key];
      if (v !== undefined) m[key] *= scaleMultiplier(v, f);
    }
    for (const key of ADDITIVE_FIELDS) {
      const v = e[key];
      if (v !== undefined) m[key] += v * f;
    }
  }
  return m;
}

/** Roll N distinct random trait instances (used for procedurally-generated
 * challengers / foreign governors). Tier weights: 1 = 50%, 2 = 35%, 3 = 15%. */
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

export function rollTier(rng: RNG): Tier {
  const r = rng.next();
  if (r < 0.5) return 1;
  if (r < 0.85) return 2;
  return 3;
}
