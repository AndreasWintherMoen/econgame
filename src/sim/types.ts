import type { ChairmanRecord } from "./chairmen";
import type { ActiveEvent } from "./events";
import type { TierState } from "./households";
import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";

/** One horizon→expected-rate control point on the published rate path. */
export interface RatePathPoint {
  /** Quarters ahead of the publish week (>0, strictly ascending). */
  horizonQuarters: number;
  /** Expected policy rate at that horizon (annualized fraction). */
  rate: number;
}

/** The bank's STANDING published policy-rate forecast (the "rentebane"). Always
 * present once the player is in control (never null). Revised once a year at the
 * annual assessment; rolls forward and re-anchors to the current rate each quarter
 * in between. The yield curve mean-reverts toward THIS path, not toward neutral
 * (forward-guidance-redesign.md §4.1). Empty `points` = flat at `anchorRate`. */
export interface RatePath {
  /** Week the current forward shape was last published/revised. */
  publishedAtWeek: number;
  /** Policy rate at the anchor (re-set to the current rate each quarter). Stored so
   * transmission/replay never has to reconstruct the rate at publish time. */
  anchorRate: number;
  /** Sorted-ascending forward control points (typically 0–3). */
  points: readonly RatePathPoint[];
  /** Monotonic count of REVISIONS (not re-anchors) — over-communication signal. */
  revisionCount: number;
}

/** The player's annual decision to revise the path's forward shape (null = leave it). */
export interface RatePathRevision {
  points: readonly RatePathPoint[];
}

export interface YieldPoint {
  months: number;
  rate: number;
}

export interface MarketsState {
  yieldCurve: readonly YieldPoint[];
  termPremium: number;
  equityIndex: number;
}

export interface SectorState {
  id: SectorId;
  outputGap: number;
  inflation: number;
  /** Sector-specific leverage (debt / output). */
  leverage: number;
  /** Per-week credit growth, after macroprudential modifiers. */
  creditGrowth: number;
  /** Composite stress index: negative gap + leverage build + hot credit growth.
   * 0 ≈ calm, ~0.7+ severe. Feeds the macro financialStress aggregate. */
  stress: number;
}

export interface MacroState {
  /** Weeks since week 0. There are 13 weeks per quarter. */
  week: number;
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  cbBalanceSheet: number;
  /** Sticky CB open-market stance: signed flow added to the balance sheet each
   * quarter until the player changes it. >0 = QE, <0 = QT, 0 = neutral. */
  qeFlowQuarterly: number;
  housingLtvCap: number;
  capitalRatioMin: number;
  inflation: number;
  /** Long-run (5–10y) anchored inflation expectation: credibility-weighted blend
   * of target and realized, floored by expectationsAnchorFloor. Drives the Phillips
   * curve, the long real rate, FX/UIP, equity discounting, and peers. */
  inflationExpected: number;
  /** Near-term (~1y) inflation expectation: tracks the cycle (realized pass-through
   * + a forward-looking output-gap lead), with a credibility-scaled deflation-side
   * floor. Feeds ONLY the displayed real policy rate and the IS `shortReal` leg. */
  inflationExpectedShort: number;
  outputGap: number;
  realGDP: number;
  potentialGDP: number;
  unemployment: number;
  naturalUnemployment: number;
  credibility: number;
  inflationTarget: number;
  /** Standing published rate path (the "rentebane") — never null once in control. */
  guidance: RatePath;
  realRateGapBuffer: readonly number[];
  /** AR(1) slope shock — scales with tenor; anchors the short end. */
  tpShock: number;
  /** AR(1) level shock — parallel shift of every tenor (money-market jitter). */
  levelShock: number;
  markets: MarketsState;
  sectors: readonly SectorState[];
  peers: readonly PeerCountry[];
  /** Trade-weighted FX index for home (1.0 = baseline; >1 means home stronger). */
  fxIndex: number;
  /** Global commodity-price shock (AR(1)). Drives peer supply via commoditySensitivity. */
  commodityShock: number;
  /** Five income tiers (quintiles) representing heterogeneous households. */
  tiers: readonly TierState[];
  /** Currently-running world events (their effects apply each tick). */
  activeEvents: readonly ActiveEvent[];
  /** Aggregate financial-stress index. Decays each week; spikes on big reserve,
   * discount-spread, or policy-rate moves (the policy-rate pulse is discounted
   * when telegraphed via an active forward guidance) and on weighted
   * sector/household stress. Feeds back into effectiveRealRate as a credit spread. */
  financialStress: number;
}

export interface Decisions {
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  /** Total QE/QT amount for the quarter; distributed evenly across weeks. */
  qeQuarterly: number;
  /** Annual rate-path revision (null = no revision this quarter). Only honored at
   * the annual assessment boundary; ignored off-cycle. */
  guidance: RatePathRevision | null;
  /** Housing LTV cap, fraction (0.80 default). Lower = tighter; targets housing only. */
  housingLtvCap: number;
  /** Minimum bank capital ratio, fraction (0.10 default). Higher = tighter; affects all sectors. */
  capitalRatioMin: number;
  /** FX intervention this quarter. Signed. Positive = sell home, buy foreign (home depreciates). */
  fxIntervention: number;
}

export interface PublishedStats {
  /** Quarter index at the release boundary (= quarterFromWeek(releasedAtWeek)).
   * Note this is one ahead of the quarter the figures actually summarize — the
   * History tab labels the described period as quarterLabel(releasedAtWeek − 1). */
  quarter: number;
  /** Week the release is timestamped at. No publication lag is modeled — the only
   * divergence from truth is measurement noise. CPI and unemployment print
   * ~monthly (three releases per quarter); GDP prints once per quarter. */
  releasedAtWeek: number;
  cpi: number;
  unemployment: number;
  /** Annualized q/q GDP growth. Present only on the quarter-end release — interim
   * (monthly) releases omit it, since GDP is an intrinsically quarterly figure. */
  gdpGrowth?: number;
  /** Per-income-tier household figures (tier order, 5 entries), measured monthly
   * with a little noise — household credit/income data isn't continuously
   * observable, so like CPI it's a published statistic, not live market data. */
  tierDefaultRates: number[];
  /** Per-tier trailing-1y real income / consumption growth. Absent on releases in
   * the first warmup year (no year-ago state to compare against); always present
   * once the run has ≥1y of history (i.e. always at/after game start). */
  tierIncomeYoY?: number[];
  tierConsumptionYoY?: number[];
  /** Per-sector trailing-1y contribution to GDP growth (tier→sector order),
   * measured with a little noise. A decomposition of the GDP figure, so like
   * gdpGrowth it rides only the quarter-end release — and like the YoY fields it
   * needs a year-ago state, so it's absent in the first warmup year. */
  sectorGdpContributions?: number[];
}

export type EventKind = "decision" | "shock" | "release" | "milestone";

export interface QuarterEvent {
  /** Week the event was logged. */
  week: number;
  kind: EventKind;
  text: string;
}

export interface RunState {
  countryName: string;
  /** Denormalised: mirror of the current (last) chairman's name. */
  chairName: string;
  /** Career arc: chairmen[chairmen.length-1] is the active one. */
  chairmen: readonly ChairmanRecord[];
  history: readonly MacroState[];
  releases: readonly PublishedStats[];
  events: readonly QuarterEvent[];
  decisions: readonly Decisions[];
  /** The economy's randomness: shocks, event rolls, reappointment dice. */
  rng: RNG;
  /** Measurement-noise randomness for stat releases, kept as a separate stream
   * from `rng` so publication frequency (monthly vs quarterly) never perturbs the
   * underlying economic trajectory — a given seed yields the identical economy
   * regardless of how often stats are published. Seeded deterministically from
   * `seed` (see createInitialRun). */
  noiseRng: RNG;
  seed: number;
}

export function currentMacro(run: RunState): MacroState {
  const last = run.history[run.history.length - 1];
  if (!last) throw new Error("RunState.history is empty");
  return last;
}

export function latestRelease(run: RunState): PublishedStats | undefined {
  return run.releases[run.releases.length - 1];
}

/** The most recent release carrying a GDP figure. GDP prints only quarterly, so
 * the latest release (often an interim monthly one) may not have it — use this
 * for the headline GDP readout so it shows the last actual GDP print. */
export function latestGdpRelease(run: RunState): PublishedStats | undefined {
  for (let i = run.releases.length - 1; i >= 0; i--) {
    if (run.releases[i]!.gdpGrowth !== undefined) return run.releases[i];
  }
  return undefined;
}

export const STANDARD_TENORS_MONTHS = [3, 12, 24, 60, 120, 360] as const;

/** The short and long tenors the UI reads off the curve, typed as members of
 * STANDARD_TENORS_MONTHS so dropping/renaming a tenor surfaces at compile time
 * instead of silently degrading a chart to a `?? policyRate` fallback. */
export const SHORT_TENOR_MONTHS: (typeof STANDARD_TENORS_MONTHS)[number] = 3;
export const LONG_TENOR_MONTHS: (typeof STANDARD_TENORS_MONTHS)[number] = 120;

/** Rate at a given tenor on a priced curve, or undefined if that tenor is absent. */
export function yieldAt(
  curve: readonly YieldPoint[],
  months: number,
): number | undefined {
  return curve.find((p) => p.months === months)?.rate;
}
