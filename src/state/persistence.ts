import { del, get, keys, set } from "idb-keyval";
import type { ChairmanRecord } from "../sim/chairmen";
import type { NationId } from "../sim/nations";
import { mulberry32 } from "../sim/rng";
import type {
  Decisions,
  ElectionState,
  MacroState,
  PublishedStats,
  QuarterEvent,
  RunState,
} from "../sim/types";

// Bumped to 29: per-nation released-stats streams (foreign-nations rework Phase 3).
// RunState/SerializedRun gained peerReleases (each foreign nation's own noisy/lagged
// release history, keyed by nation id), so the nation-POV UI shows released stats per
// country. Old saves lack the field; rejected (no migration).
// Bumped to 28: peers promoted to full economies (foreign-nations rework Phase 2).
// MacroState.peers is now CountryEconomy[] (full economies: sectors, tiers, markets,
// credit, credibility, bilateral FX) instead of the thin PeerCountry stub, and every
// CountryEconomy gained id/name/archetypeId/profile + fxVsHome/fxAnchor/fxShock. Old
// saves' peer objects have the wrong shape, so they're rejected (no migration).
// Bumped to 27: per-country RNG sub-streams (foreign-nations rework Phase 1b).
// The economy stream now draws ONE entropy value per tick and derives salted,
// independent sub-streams (world events, home, each peer) from it — so a run's
// trajectory for a given seed differs from the old single-stream engine. The
// serialized SHAPE is unchanged (rng is still one number), but old saves would
// CONTINUE under the new RNG semantics, so they're rejected to keep a run's
// noise regime consistent end-to-end. (No migration; breaking saves is fine.)
// Bumped to 19: rate-path UX redesign — RatePath is now an adjustments SCHEDULE
// ({publishedAtWeek, adjustments:[{atQuarter, delta}], revisionCount}) instead of
// {anchorRate, points}. The curve follows a STEP function of current rate + future
// scheduled moves; the assessment is Q1-aligned.
// Bumped to 22: FX PPP anchor — PeerCountry gained fxAnchor (the fair value the FX
// rate mean-reverts toward). Old saves lack it, so peer FX reversion would read NaN.
// Bumped to 21: standing FX intervention — MacroState gained fxFlowQuarterly (the
// sticky intervention stance) and fxReserves (the depletable ammunition stock). Old
// saves lack both fields, so they're rejected rather than crashing the FX panel.
// Bumped to 18: forward-guidance redesign MVP Stage 1 — MacroState.guidance is now
// a RatePath (the standing rate path) instead of a single ForwardGuidance
// announcement; Decisions.guidance is a RatePathRevision. (Engine still reverts to
// neutral at this stage; curve-follows-path transmission lands in Stage 2.)
// Bumped to 17: two-horizon expectations (Phase 1) — MacroState gained
// inflationExpectedShort (the near-term ~1y expectation feeding the displayed real
// rate + IS shortReal). No field migration: old saves are rejected by the gate
// below and the app falls back to setup; the only default is the init.ts seed.
// Bumped to 26: TierState gained incomeShare + MacroState gained equityEMA (Phase E,
// evolving income shares + equity tilt); PublishedStats unchanged in shape. Old
// saves rejected (no migration).
// Bumped to 25: TierState gained effectiveRate + unified realistic DSR (Phase D);
// PublishedStats gained tierDebtServiceRatio. Old saves rejected (no migration).
// Bumped to 24: TierState gained savingRate (countercyclical precautionary saving,
// Phase C). Old saves' tier objects lack it, so they're rejected (no migration).
// Bumped to 23: PublishedStats gained always-present household-distribution levels
// (householdGini, tierIncomeShares, tierDebtToIncome, tierStress). Old saves' stored
// releases lack them, so they're rejected rather than rendered with missing columns.
// Bumped to 20: PublishedStats.gdpGrowth switched from annualized q/q to
// trailing-1y (YoY) real GDP growth — old saves carry stale q/q prints in their
// stored release history, so they're rejected rather than shown mixed-semantics.
// Bumped to 16: PublishedStats gained per-sector quarterly GDP contributions
// (sectorGdpContributions).
// Bumped to 15: monthly household releases — PublishedStats gained per-tier
// tierDefaultRates / tierIncomeYoY / tierConsumptionYoY.
// Bumped to 14 for monthly stat releases (RunState gained a separate
// measurement-noise PRNG → SerializedRun.noiseRngState; PublishedStats.gdpGrowth
// is now optional as interim monthly releases omit it).
// Bumped to 13 in the 2026-05 audit pass (MacroState/SectorState shape changed:
// dead SectorState.employmentShare removed, dead aggregate config knobs dropped).
// Saves are not migrated across schema versions — an incompatible save is
// rejected and the app falls back to setup (see boot()).
// Bumped to 30: foreign CB governors (Phase 6 foundation). Every CountryEconomy
// snapshot gained `governors` (the foreign-nation succession list; home leaves it
// empty), so the field rides inside each MacroState in `history` automatically —
// no per-field serialization, just a version gate that rejects pre-30 saves.
// v31: the commodity-cycle channel — each MacroState gained `commodityCycle` (the
// slow supercycle component) and each NationProfile's `commoditySensitivity` became
// the signed `commodityExposure`; both ride inside `history` automatically.
// v32: multilateral-FX rework Phase 0 — each MacroState gained `worldDemandGap`
// (GDP-weighted avg output gap across all nations), a world-global field.
// v33: events overhaul Phase 1 — ActiveEvent replaced `hostKind`/`peerTargets` with
// `ownerId` + `targets` + `scope` (+ optional `parentTemplateId`); rides inside
// `history` automatically.
// v34: the home archetype id "default" was renamed "advancedServices" (no privileged home
// type; ArchetypeId is now a literal union) — the persisted archetypeId value changed.
// v35: event chaining (Phase 6) — ActiveEvent gained an optional `chainDepth`, and a new
// `creditCrunch` template id can appear in saved activeEvents.
// v36: per-nation news UI (Phase 7) — event shocks are no longer pushed into the home
// `events` log; each nation's feed DERIVES them from `activeEvents` history via
// `nationEventLog`. No shape change, but a pre-v36 save's `events` still holds the old
// pushed shocks, which would double against the derived ones — so reject it cleanly.
// v37: discount-window rate is now stored as a SPREAD over the policy rate
// (CountryEconomy.discountSpread / Decisions.discountSpread) instead of an absolute
// `discountRate`. The corridor floats with the policy rate. Pre-v37 saves carry the
// old absolute field, so reject them.
// v38: new macroprudential lever — household DTI cap (CountryEconomy.householdDtiCap /
// Decisions.householdDtiCap). Pre-v38 saves lack the field, so reject them.
// v39: reserve ratio is now per-archetype structural (advanced ≈ 0%, EM ~8–12%), each
// nation's own neutral. Pre-v39 home saves carry a 10% reserve that would now read as a
// tightening against the 0% neutral, so reject them.
// v40: new CountryEconomy.capitalBuffer state (slow EMA of capitalRatioMin; the
// countercyclical buffer that cushions downturns). Pre-v40 saves lack it.
// v41: new RatePath.publishedAtRate (publish-time anchor so guidance surprise is scored
// against the absolute announced level, not a re-anchoring delta — fixes the re-timing
// double-ding). Pre-v41 saves lack it.
// v42: new MarketsState.breakeven (market-implied inflation = long expectation + the
// credibility-driven inflation risk premium). Pre-v42 saves lack it.
// Bumped to 43: RunState gained `election` (the in-progress confirmation-vote
// interaction) for the chair-traits progression rework.
// Bumped to 44: foreign GovernorRecord gained `traits` (peers now accumulate the same
// modifier buffs as the player, via the shared headless confirmation engine).
const SCHEMA_VERSION = 44;
const KEY_PREFIX = "slot:";
export const AUTOSAVE_ID = "autosave";

export interface SerializedRun {
  schemaVersion: number;
  countryName: string;
  chairName: string;
  chairmen?: ChairmanRecord[];
  seed: number;
  rngState: number;
  /** Measurement-noise PRNG position (the stream behind stat-release noise,
   * separate from rngState). */
  noiseRngState: number;
  history: MacroState[];
  releases: PublishedStats[];
  /** Per-foreign-nation release streams, keyed by nation id (home excluded). */
  peerReleases: Partial<Record<NationId, PublishedStats[]>>;
  events: QuarterEvent[];
  decisions: Decisions[];
  /** In-progress confirmation interaction (null outside a term boundary). All plain
   * serializable data — no RNG/functions — so it round-trips cleanly. */
  election: ElectionState | null;
}

export interface SaveSlot {
  id: string;
  name: string;
  savedAt: number;
  /** Week index of the most recent macro state at save time. */
  week: number;
  run: SerializedRun;
}

export function serializeRun(run: RunState): SerializedRun {
  return {
    schemaVersion: SCHEMA_VERSION,
    countryName: run.countryName,
    chairName: run.chairName,
    chairmen: [...run.chairmen],
    seed: run.seed,
    rngState: run.rng.getState(),
    noiseRngState: run.noiseRng.getState(),
    history: [...run.history],
    releases: [...run.releases],
    peerReleases: Object.fromEntries(
      Object.entries(run.peerReleases).map(([k, v]) => [k, [...(v ?? [])]]),
    ),
    events: [...run.events],
    decisions: [...run.decisions],
    election: run.election,
  };
}

export function deserializeRun(s: SerializedRun): RunState {
  if (s.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `unsupported save schema version ${s.schemaVersion} (expected ${SCHEMA_VERSION})`,
    );
  }
  const rng = mulberry32(s.seed);
  rng.setState(s.rngState);
  // Measurement-noise stream: re-derive from seed (matching createInitialRun),
  // then restore its saved position.
  const noiseRng = mulberry32((s.seed ^ 0x85ebca6b) >>> 0);
  noiseRng.setState(s.noiseRngState);
  // No cross-version migration: the exact-version gate above guarantees every
  // field of the current MacroState shape is present, so the history is trusted
  // as-is. (Bumping SCHEMA_VERSION on any shape change is what keeps this safe;
  // older per-field `?? default` back-compat shims were unreachable behind the
  // gate and were removed.)
  return {
    countryName: s.countryName,
    chairName: s.chairName,
    // chairmen is the one legitimately-optional serialized field; keep a default.
    chairmen: s.chairmen ?? [
      { name: s.chairName, startWeek: 0, endWeek: null, termsServed: 1, traits: [] },
    ],
    seed: s.seed,
    history: s.history,
    releases: s.releases,
    peerReleases: s.peerReleases ?? {},
    events: s.events,
    decisions: s.decisions,
    election: s.election ?? null,
    rng,
    noiseRng,
  };
}

export async function writeSlot(slot: SaveSlot): Promise<void> {
  await set(`${KEY_PREFIX}${slot.id}`, slot);
}

export async function readSlot(id: string): Promise<SaveSlot | undefined> {
  const raw = await get<SaveSlot>(`${KEY_PREFIX}${id}`);
  return raw;
}

export async function removeSlot(id: string): Promise<void> {
  await del(`${KEY_PREFIX}${id}`);
}

export async function listSlots(): Promise<SaveSlot[]> {
  const allKeys = await keys();
  const slotKeys = allKeys.filter(
    (k): k is string => typeof k === "string" && k.startsWith(KEY_PREFIX),
  );
  const slots: SaveSlot[] = [];
  for (const k of slotKeys) {
    const slot = await get<SaveSlot>(k);
    if (slot) slots.push(slot);
  }
  return slots.sort((a, b) => b.savedAt - a.savedAt);
}

export function buildSlot(
  run: RunState,
  id: string,
  name: string,
): SaveSlot {
  return {
    id,
    name,
    savedAt: Date.now(),
    week: run.history[run.history.length - 1]?.week ?? 0,
    run: serializeRun(run),
  };
}

export function newSlotId(): string {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
