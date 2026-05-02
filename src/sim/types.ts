import type { ChairmanRecord } from "./chairmen";
import type { ActiveEvent } from "./events";
import type { TierState } from "./households";
import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";

export interface ForwardGuidance {
  announcedAt: number;
  horizonQuarters: number;
  targetRate: number;
  evaluated: boolean;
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
  /** QoQ credit growth, after macroprudential modifiers. */
  creditGrowth: number;
  /** Static employment share (Phase 4 doesn't reallocate workers across sectors). */
  employmentShare: number;
}

export interface MacroState {
  quarter: number;
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  cbBalanceSheet: number;
  housingLtvCap: number;
  capitalRatioMin: number;
  inflation: number;
  inflationExpected: number;
  outputGap: number;
  realGDP: number;
  potentialGDP: number;
  unemployment: number;
  naturalUnemployment: number;
  credibility: number;
  inflationTarget: number;
  guidance: ForwardGuidance | null;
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
  /** Currently-running world events (their effects apply each quarter). */
  activeEvents: readonly ActiveEvent[];
}

export interface Decisions {
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  qeQuarterly: number;
  guidance: ForwardGuidance | null;
  /** Housing LTV cap, fraction (0.80 default). Lower = tighter; targets housing only. */
  housingLtvCap: number;
  /** Minimum bank capital ratio, fraction (0.10 default). Higher = tighter; affects all sectors. */
  capitalRatioMin: number;
  /** FX intervention this quarter. Signed. Positive = sell home, buy foreign (home depreciates). */
  fxIntervention: number;
}

export interface PublishedStats {
  quarter: number;
  releasedAt: number;
  cpi: number;
  gdpGrowth: number;
  unemployment: number;
}

export type EventKind = "decision" | "shock" | "release" | "milestone";

export interface QuarterEvent {
  quarter: number;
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
  rng: RNG;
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

export const STANDARD_TENORS_MONTHS = [3, 12, 24, 60, 120, 360] as const;
