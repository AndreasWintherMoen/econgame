import type { ArchetypeId } from "./archetypes";
import type { ChairmanRecord } from "./chairmen";
import type { ActiveEvent } from "./events";
import type { TierState } from "./households";
import type { NationId } from "./nations";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";
import type { ChairTraitInstance } from "./traits";

/** One scheduled policy-rate move on the published path: "in N quarters, ±X". */
export interface RatePathAdjustment {
  /** Quarters ahead of the publish week the move is scheduled for (≥1). The editor
   * stages new rows with `0` = "no quarter picked yet"; such rows are incomplete. */
  atQuarter: number;
  /** Signed rate change at that quarter (annualized fraction, e.g. +0.0025 = +25 bp). */
  delta: number;
}

/** A staged adjustment is publishable only once it has a real quarter (≥1) and a
 * non-zero move. The editor lets you add incomplete rows (no quarter / 0 bp); these
 * are flagged and block advancing until filled in or removed. */
export function isAdjustmentComplete(a: RatePathAdjustment): boolean {
  return a.atQuarter >= 1 && a.delta !== 0;
}

/** The bank's STANDING published policy-rate forecast — a SCHEDULE of future moves
 * (adjustments) relative to the current rate. Always present once the player is in
 * control. Revised only at the annual (Q1) assessment; locked in between. The implied
 * path is a STEP function: the current rate, jumping by each adjustment at its quarter
 * and holding between. The yield curve mean-reverts toward this within its horizon,
 * not toward neutral (curve-follows-path; see docs/ARCHITECTURE.md). Empty `adjustments` = "hold". */
export interface RatePath {
  /** Week the schedule was last published/revised (adjustments are relative to it). */
  publishedAtWeek: number;
  /** Policy rate at publish — the absolute ANCHOR the scheduled moves build on. The
   * surprise calc measures the actual rate against the LEVEL the path announced for each
   * quarter (publishedAtRate + the cumulative moves landed by then), so a re-timed move
   * isn't double-counted: deliver a cut early and you're sitting AT the announced level
   * by its scheduled quarter, so only the early move surprises — not a phantom second
   * time. (Curve PRICING in markets.ts still rebuilds from the CURRENT rate; this anchor
   * is only for promise-keeping.) */
  publishedAtRate: number;
  /** Scheduled future moves, ascending by `atQuarter`. Empty = a flat hold. */
  adjustments: readonly RatePathAdjustment[];
  /** Monotonic count of REVISIONS — over-communication signal. */
  revisionCount: number;
}

/** The player's annual decision to revise the schedule (null = leave it). */
export interface RatePathRevision {
  adjustments: readonly RatePathAdjustment[];
}

export interface YieldPoint {
  months: number;
  rate: number;
}

export interface MarketsState {
  yieldCurve: readonly YieldPoint[];
  termPremium: number;
  equityIndex: number;
  /** Market-implied (breakeven) inflation = the long expectation + the credibility-driven
   * inflation risk premium. A market-released signal the player reads credibility off: it
   * hugs target while you're credible, and peels away + carries a premium as faith erodes.
   * Display-only (not consumed by the sim). */
  breakeven: number;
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

/** Static structural parameters that distinguish one nation from another but do
 * NOT evolve — the country's "physics constants". Sector composition lives
 * separately (in the archetype's sector params); this carries the macro-level
 * structural knobs the engine and the trade/FX coupling read. Stored on the
 * economy (it's small and constant) so each nation is self-describing. Per-nation
 * *behavioural* CB tuning lives in CentralBankParams (founder.ts), not here. */
export interface NationProfile {
  /** Neutral real rate (r*) the economy gravitates to / the Taylor rule targets. */
  neutralRealRate: number;
  /** GDP relative to home (1.0 = same size) — trade weighting. */
  gdpShareVsHome: number;
  /** Bilateral-trade openness with home (share of GDP traded). */
  openness: number;
  /** SIGNED commodity terms-of-trade exposure. Positive = net commodity EXPORTER
   * (a price rise is a windfall: output booms, currency strengthens); negative =
   * net IMPORTER (a price rise is a squeeze: cost-push inflation + output drag =
   * stagflation). Magnitude = how much commodities matter to the economy. Drives
   * the commodity-cycle channel in stepCountry/stepFx (commodityOutputElasticity,
   * commodityCostPushElasticity, commodityFxElasticity). 0 = commodity-neutral. */
  commodityExposure: number;
  /** Persistence of the bilateral FX AR(1) shock. */
  fxPersistence: number;
  /** Stddev of quarterly bilateral-FX shock innovations (fraction of the rate). */
  fxShockSigma: number;
  /** UIP carry-drift strength (per-quarter response to the real-rate differential). */
  fxUipStrength: number;
}

/** A foreign central-bank governor's personality: a small set of behavioural
 * leanings that perturb the shared `CentralBankParams` reaction function (see
 * governors.ts `applyGovernorPersonality`). Each axis is centred on 0 = neutral
 * (no effect); positive/negative shift the brain in the named direction. Each
 * governor is sampled around its archetype's institutional centres (see
 * ARCHETYPE_PERSONALITY in governorPersonality.ts) plus run-to-run noise, so a
 * peer's central bank has a distinct lean. Fields stay optional — an unset axis
 * simply means no quirk on that dimension. */
export interface GovernorPersonality {
  /** + → tougher on inflation, more tolerant of slack (taylorInflationCoef↑, taylorOutputCoef↓). */
  hawkishness?: number;
  /** + → smoother, more gradual moves (taylorSmoothing↑, per-quarter cap↓). */
  gradualism?: number;
  /** + → leans harder on the financial cycle (LTV/capital macroprudential gains↑). */
  macropruActivism?: number;
  /** + → bigger balance-sheet response at the zero lower bound (QE gain/cap↑). */
  qeBoldness?: number;
}

/** A foreign nation's central-bank governor record. Mirrors the player-side
 * `ChairmanRecord` (chairmen.ts) so the POV Chairman tab can render it with the
 * same machinery, but carries a `personality` (the CB-reaction perturbation)
 * instead of player chair `traits` (which modify the home economy's physics). The
 * full succession list rides on the economy (`CountryEconomy.governors`, last =
 * current), so the nation's history of governors is explicit and self-describing
 * in every snapshot — no reconstruction needed. Home uses `RunState.chairmen`
 * instead and leaves `governors` empty. */
export interface GovernorRecord {
  name: string;
  /** Week (inclusive) this governor took office. */
  startWeek: number;
  /** Week this governor was replaced; null = current. */
  endWeek: number | null;
  /** Completed terms (initial appointment counts as 1). */
  termsServed: number;
  /** Behavioural personality (CentralBankParams perturbation — shapes the reaction
   * function). Distinct from `traits`, which are the same earned modifier buffs the
   * player accumulates. A governor carries BOTH. */
  personality: GovernorPersonality;
  /** Earned trait buffs, accumulated over successful tenure via the same confirmation
   * engine as the player (election.ts) — auto-drafted, personality-weighted. Feeds the
   * peer's economy through combineModifiers, exactly as the player's do for home. */
  traits: readonly ChairTraitInstance[];
}

/** One country's COMPLETE economy — every field that exists per-nation. Home sits
 * at the top level of `MacroState`; each foreign peer is one of these too (the
 * foreign-nations rework Phase 2 promoted them from a mean-field stub). The five
 * world-global fields (`week`, `commodityShock`, `levelShock`, `activeEvents`,
 * `peers`) live only on `MacroState`, never here, so a `CountryEconomy` carries no
 * world state and there is no recursion (peers don't contain peers). `stepCountry`
 * is the engine that advances one of these. */
export interface CountryEconomy {
  /** Stable id (home = "home"; peers = "peer-1" … "peer-5"). Salts the nation's
   * RNG sub-stream and keys trade/FX/event lookups. */
  id: NationId;
  /** Display name (from the archetype). */
  name: string;
  /** Which archetype this nation was generated from. */
  archetypeId: ArchetypeId;
  /** Static structural parameters (see NationProfile). */
  profile: NationProfile;
  policyRate: number;
  /** Standing-facility (discount-window) rate expressed as a spread OVER the policy
   * rate — the upper edge of the policy corridor. The realised discount rate is
   * `policyRate + discountSpread`. The sim only ever reads the spread (a wider spread
   * tightens credit; see discountSpreadEffect in step.ts), so the corridor floats with
   * the policy rate automatically and moving the policy rate alone never jiggles this
   * channel. ~0.5% is a neutral spread (config.defaultDiscountSpread). */
  discountSpread: number;
  reserveRatio: number;
  cbBalanceSheet: number;
  /** Sticky CB open-market stance: signed flow added to the balance sheet each
   * quarter until the player changes it. >0 = QE, <0 = QT, 0 = neutral. */
  qeFlowQuarterly: number;
  housingLtvCap: number;
  capitalRatioMin: number;
  /** Macroprudential household DTI cap (debt-to-income ceiling, income-multiples;
   * 3.0 = 300%). Throttles household leverage BUILD-UP as a tier nears the cap —
   * the household-balance-sheet channel, distinct from housingLtvCap (collateral)
   * and capitalRatioMin (bank-side). Non-binding at the default; lower = tighter. */
  householdDtiCap: number;
  /** Realised bank capital BUFFER — a slow EMA of the capitalRatioMin requirement
   * (banks rebuild capital over years). A buffer above capitalRatioReference cushions
   * downturns by scaling down the stress→real-rate spread; this is what makes the
   * capital ratio a forward-looking countercyclical tool, distinct from the reserve
   * ratio's fast brake. Initialised at the reference (cushions nothing at the default). */
  capitalBuffer: number;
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
  /** Standing published rate path — never null once in control. */
  guidance: RatePath;
  realRateGapBuffer: readonly number[];
  /** AR(1) slope shock — scales with tenor; anchors the short end. Country-specific
   * (each nation's term-premium has its own shock). */
  tpShock: number;
  markets: MarketsState;
  sectors: readonly SectorState[];
  /** Bilateral exchange rate vs the home numeraire (home itself = 1.0, fixed).
   * For a peer, this is its currency vs home; >1 means the peer is stronger.
   * Evolves via UIP carry + PPP reversion + an AR(1) shock in the world loop. */
  fxVsHome: number;
  /** Long-run PPP fair value `fxVsHome` mean-reverts toward (set at generation). */
  fxAnchor: number;
  /** Latent AR(1) bilateral-FX shock. */
  fxShock: number;
  /** Trade-weighted FX index — the nation's OWN effective exchange rate, oriented
   * so **>1 = stronger than baseline** (1.0). For every nation it's the trade-weighted
   * multilateral cross-rate from `computeNationTrade` (peerStep.ts): home is the
   * numeraire (fxVsHome = 1.0), with its FX-intervention routing folded into the partner
   * cross-rates it reads; each peer's index is built the same way from its rates vs all
   * partners. Higher ⇒ stronger currency ⇒ drags net exports. */
  fxIndex: number;
  /** Sticky FX-intervention stance: signed flow (units/quarter) applied to the FX
   * market each quarter until the player changes it. >0 = sell home / buy foreign
   * (depreciates home, accumulates reserves), <0 = buy home / sell foreign
   * (appreciates home, spends reserves), 0 = no intervention. Mirrors qeFlowQuarterly. */
  fxFlowQuarterly: number;
  /** Stock of foreign-exchange reserves — the central bank's "ammunition" for FX
   * intervention. Grows when selling home (unbounded: home currency is printed),
   * shrinks when buying home, floored at 0. When it hits 0 a depreciation defense
   * can no longer be sustained and the FX pressure evaporates (currency-crisis
   * dynamic). Unlike the QE balance sheet, the FX *effect* is flow-driven, not a
   * function of this level — reserves are the constraint, not the lever. */
  fxReserves: number;
  /** Five income tiers (quintiles) representing heterogeneous households. */
  tiers: readonly TierState[];
  /** Slow EMA of the equity index — the trend the equity boom/bust signal (for
   * the income-share asset tilt) is measured against. */
  equityEMA: number;
  /** Aggregate financial-stress index. Decays each week; spikes on big reserve,
   * discount-spread, or policy-rate moves (the policy-rate pulse is discounted
   * when telegraphed via an active forward guidance) and on weighted
   * sector/household stress. Feeds back into effectiveRealRate as a credit spread. */
  financialStress: number;
  /** Central-bank governor succession (foreign nations only; last = current chair).
   * The CB brain reads the current governor's personality to set policy, and the
   * POV Chairman tab renders the list. Home leaves this empty — the player IS the
   * chair, tracked in `RunState.chairmen`. Rotated inside the pure sim on quarter
   * boundaries (governors.ts), on a per-nation RNG sub-stream isolated from the
   * economy's draws, so adding/rotating a governor never perturbs the economic
   * trajectory. */
  governors: readonly GovernorRecord[];
}

/** The full world state: home's economy at the top level (one `CountryEconomy`),
 * plus the five world-global fields. Because this is `CountryEconomy & {globals}`,
 * every existing field is still present at the top level — home code and the UI
 * keep reading `state.policyRate`, `state.outputGap`, … unchanged. */
export interface MacroState extends CountryEconomy {
  /** Weeks since week 0. There are 13 weeks per quarter. World-global (one clock). */
  week: number;
  /** Global commodity-price gap (1.0 baseline ⇒ stored as the deviation, 0 = baseline).
   * The sum of the SLOW supercycle (commodityCycle) + a FAST transitory AR(1) +
   * event spikes. Drives every nation's terms-of-trade/cost-push/FX via its signed
   * `commodityExposure`. World-global: one world price all nations face. */
  commodityShock: number;
  /** The SLOW supercycle component of the commodity price gap (AR(1), multi-year).
   * Stored separately so the fast transitory part can be recovered as
   * (commodityShock − commodityCycle) each tick, and so the UI can plot the
   * underlying trend apart from the noise. World-global. */
  commodityCycle: number;
  /** AR(1) level shock — parallel shift of every tenor (money-market jitter).
   * World-global: a single money-market level shock shared across nations. */
  levelShock: number;
  /** GDP-weighted average output gap across ALL nations (home + peers), computed
   * each tick from the PREVIOUS snapshot (one-tick lag, so it's circularity-free).
   * World-global. A shared world-demand aggregate: the multilateral-FX/trade rework
   * computes it here (telemetry + the contagion-correlation health check), and the
   * events-overhaul commodity demand-coupling (Issue 4) reads it so a global boom
   * lifts commodity prices and a global slump crashes them. Weights are the frozen
   * gdpShareVsHome (home = 1.0), so it is independent of peer count/order. */
  worldDemandGap: number;
  /** The foreign nations — each a full economy (Phase 2), stepped by the same
   * engine as home. */
  peers: readonly CountryEconomy[];
  /** Currently-running world events (their effects apply each tick). */
  activeEvents: readonly ActiveEvent[];
}

export interface Decisions {
  policyRate: number;
  /** Discount-window rate as a spread OVER the policy rate (0 = no premium). The
   * upper edge of the policy corridor; a wider spread tightens credit. See
   * CountryEconomy.discountSpread for why this is stored relative, not absolute. */
  discountSpread: number;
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
  /** Household DTI cap (income-multiples; 3.0 default, non-binding). Lower = tighter;
   * throttles household leverage build-up. See CountryEconomy.householdDtiCap. */
  householdDtiCap: number;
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
  /** Trailing-1y (YoY) real GDP growth — same horizon as sectorGdpContributions,
   * so the headline figure and its sectoral decomposition line up. Present only on
   * the quarter-end release; interim (monthly) releases omit it (GDP prints
   * quarterly). 0 in the first warmup year, before a year-ago state exists. */
  gdpGrowth?: number;
  /** Per-income-tier household figures (tier order, 5 entries), measured monthly
   * with a little noise — household credit/income data isn't continuously
   * observable, so like CPI it's a published statistic, not live market data. */
  tierDefaultRates: number[];
  /** Income Gini coefficient (quintile-grouped) — a noisy released snapshot of the
   * household income distribution. A level (no year-ago needed), so present on
   * every release including the first warmup year. 0 ≈ equal, →1 concentrated. */
  householdGini: number;
  /** Per-tier LIVE income share (structural anchor × real-income index, renormalized
   * to ~1), noisy released snapshot. Moves as tier incomes diverge. Always present. */
  tierIncomeShares: number[];
  /** Per-tier debt-to-income (DTI ratio), noisy released snapshot. Always present.
   * (Currently frozen in the sim; becomes a live credit cycle in a later phase.) */
  tierDebtToIncome: number[];
  /** Per-tier composite household-stress index (debt-service rise + default rise +
   * consumption fall), noisy released snapshot. Always present. */
  tierStress: number[];
  /** Per-tier saving rate (fraction of income), noisy released snapshot. Rises
   * above baseline in downturns (precautionary saving). Always present. */
  tierSavingsRate: number[];
  /** Per-tier debt-service ratio (fraction of income), noisy released snapshot —
   * the realistic ~5–15% figure that also drives stress/defaults. Always present. */
  tierDebtServiceRatio: number[];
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

/** How an event relates to the nation whose feed it appears in (POV-relative) — a presentation
 * classification derived from the event's scope + the viewer's role (see `relevanceOf` in
 * events.ts). "domestic" = its own domestic event; "involved" = an international event it is a
 * PARTY to (a war it's fighting, a trade deal it signed); "abroad" = another nations'
 * international affair, visible as world news but not its own (it still feels it through world
 * prices/demand); "worldwide" = a global event; "irrelevant" = a foreign nation's own domestic
 * affair (hidden). Drives the world-events strip colouring AND the news-feed type tag. */
export type EventRelevance =
  | "domestic"
  | "involved"
  | "abroad"
  | "worldwide"
  | "irrelevant";

export interface QuarterEvent {
  /** Week the event was logged. */
  week: number;
  kind: EventKind;
  text: string;
  /** For derived event SHOCKS only: how the event relates to the nation whose feed this is.
   * Unset for the nation's own decisions / stat releases / governor milestones. */
  relevance?: EventRelevance;
  /** For derived event SHOCKS only: the event's realized active duration in weeks (0 = a
   * one-off pulse with no lingering flow). Lets the feed show how long the event lasted and —
   * compared against the current week — whether it's still ongoing. Unset for non-shock entries. */
  durationWeeks?: number;
}

/** Outcome of a 13-ballot confirmation vote (see election.ts). */
export interface VoteTally {
  /** Ballots cast for the chair (0..13). */
  votesFor: number;
  /** Ballots cast for the challenger. */
  votesAgainst: number;
  confirmed: boolean;
}

/** The President's appointee shown at a confirmation — the player may step aside to
 * become them instead of standing. */
export interface Challenger {
  name: string;
  trait: ChairTraitInstance;
}

/** The in-progress confirmation interaction, attached to the run when the player's
 * term ends and resolved through the reappointment-page actions. Persisted so a save
 * mid-confirmation restores faithfully. Lifecycle:
 *   pending (vote === null) → player Stands → vote/cards set → player picks a card
 *   (if confirmed) or acknowledges (if rejected) → election cleared.
 * Stepping aside resolves it directly from the pending state. */
export interface ElectionState {
  challenger: Challenger;
  /** The chair's per-ballot win probability, from their tenure record. */
  perBallotP: number;
  /** Null until the player Stands; then the resolved 13-ballot tally (the UI
   * replays it as the animation). */
  vote: VoteTally | null;
  /** The 3-card draft offered on a confirmed vote (null until a winning Stand). */
  cards: readonly ChairTraitInstance[] | null;
}

export interface RunState {
  countryName: string;
  /** Denormalised: mirror of the current (last) chairman's name. */
  chairName: string;
  /** Career arc: chairmen[chairmen.length-1] is the active one. */
  chairmen: readonly ChairmanRecord[];
  history: readonly MacroState[];
  releases: readonly PublishedStats[];
  /** Per-foreign-nation released-stats streams, keyed by nation id ("peer-1" …).
   * Each peer publishes its own noisy/lagged figures on the same cadence as home,
   * so the nation-POV UI shows released stats (not true state) for every country —
   * the same information the player has on home (immersion). Partial because home is
   * excluded — its stream stays the top-level `releases` (no "home" key here). */
  peerReleases: Partial<Record<NationId, readonly PublishedStats[]>>;
  events: readonly QuarterEvent[];
  decisions: readonly Decisions[];
  /** The in-progress confirmation interaction, or null when the player isn't at a
   * term boundary. While non-null, time advance is blocked (the reappointment page
   * takes over). */
  election: ElectionState | null;
  /** The economy's randomness: shocks, event rolls, confirmation-vote dice. */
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
