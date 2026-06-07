import { create } from "zustand";
import {
  applyTermEnd,
  type ChairmanRecord,
  generateChairName,
} from "../sim/chairmen";
import { DEFAULT_CONFIG, type SimConfig } from "../sim/config";
import {
  beginElection,
  castConfirmationVote,
  confirmReappointment,
  installChallenger,
} from "../sim/election";
import { founderTaylorDecisions } from "../sim/founder";
import { createInitialRun } from "../sim/init";
import { NATION_IDS, type NationId, sectorParamsFor } from "../sim/nations";
import { publishInterimStats, publishQuarterlyStats } from "../sim/publish";
import { hashStringToU32, mix32, mulberry32 } from "../sim/rng";
import { step } from "../sim/step";
import {
  WEEKS_PER_QUARTER,
  WEEKS_PER_YEAR,
  isMonthlyReleaseWeek,
  quarterFromWeek,
} from "../sim/time";
import { combineModifiers, rollTraits } from "../sim/traits";
import {
  type Decisions,
  type RatePathRevision,
  type MacroState,
  type PublishedStats,
  type QuarterEvent,
  type RunState,
  currentMacro,
  latestRelease,
} from "../sim/types";
import {
  AUTOSAVE_ID,
  buildSlot,
  deserializeRun,
  newSlotId,
  readSlot,
  removeSlot,
  writeSlot,
} from "./persistence";

export type BootStatus = "loading" | "setup" | "playing";

export type TimeRange = "1y" | "5y" | "10y" | "max";

/** Lookback windows expressed in weeks (the simulation's primary time unit). */
export const TIME_RANGE_WEEKS: Readonly<Record<TimeRange, number>> = {
  "1y": 4 * WEEKS_PER_QUARTER,
  "5y": 20 * WEEKS_PER_QUARTER,
  "10y": 40 * WEEKS_PER_QUARTER,
  max: Number.POSITIVE_INFINITY,
};

/** The player's in-progress decisions. Derived from the sim's Decisions type so
 * adding a lever to Decisions forces it to appear here (and in the bridge) too —
 * only the guidance shape differs: the UI edits a draft RatePathRevision (the
 * staged schedule of rate-path adjustments), which buildDecisionsFromPending
 * passes straight through into the sim's Decisions. */
export type PendingDecisions = Omit<Decisions, "guidance"> & {
  guidance: RatePathRevision | null;
};

interface SetupDefaults {
  countryName: string;
  chairName: string;
  seed: number;
  /** Trait instances (id + tier) picked for the initial chair. */
  traits?: readonly import("../sim/traits").ChairTraitInstance[];
}

/** Wall-clock interval between weekly ticks during animated quarters (ms). */
export const ANIMATION_TICK_MS = 1000;

interface GameStore {
  bootStatus: BootStatus;
  run: RunState | null;
  pending: PendingDecisions;
  config: SimConfig;
  lastSavedAt: number | null;
  setupDefaults: SetupDefaults;
  timeRange: TimeRange;
  setTimeRange: (r: TimeRange) => void;

  /** Which nation the UI is currently viewing. "home" = the player's nation (full
   * interactive game). Any peer id ("peer-1" …) puts the app in read-only observer
   * mode (nation POV): every read-only tab renders that nation's economy + its own
   * released stats, interactive controls + time advance are disabled, and a back
   * button returns home. Session-only UI state (not serialized). */
  viewedCountryId: NationId;
  setViewedCountry: (id: NationId) => void;

  /** Per-chart legend visibility prefs: chartId → (series name → visible).
   * Persisted here so a user's show/hide choices survive chart remounts and
   * time-range changes. Session-only UI state — intentionally not part of the
   * serialized save (see buildSlot, which only persists `run`). */
  chartLegends: Record<string, Record<string, boolean>>;
  setChartLegend: (id: string, selected: Record<string, boolean>) => void;

  /** True while a quarter's weekly ticks are still being played out. */
  animating: boolean;
  /** Number of weekly ticks remaining in the current quarter (0 when idle). */
  ticksRemaining: number;
  /** Monotonic id of the current animation. Bumped whenever a run is started,
   * loaded, or setup is shown so an orphaned setTimeout tick from a prior
   * animation aborts instead of corrupting the new/loaded run. */
  animationToken: number;
  /** Decisions snapshotted at the quarter's first tick. skipAnimation reuses
   * this exact object so a skipped quarter yields the identical trajectory to a
   * watched one (decisions are constant across the 13 weekly ticks). */
  activeDecisions: Decisions | null;
  /** Week the in-flight animated quarter started (for finalize on skip). */
  activeQuarterStartWeek: number;

  boot: () => Promise<void>;
  startNewRun: (opts: SetupDefaults) => Promise<void>;
  showSetup: () => void;
  current: () => MacroState | null;
  release: () => PublishedStats | undefined;

  patchPending: (patch: Partial<PendingDecisions>) => void;
  resetPending: () => void;
  nextQuarter: () => void;
  /** During animation, run all remaining weekly ticks instantly. */
  skipAnimation: () => void;

  // --- Confirmation-vote interaction (active while run.election != null). ---
  /** Stand for the board's 13-ballot confirmation vote. */
  standForConfirmation: () => void;
  /** Decline to run; the shown challenger takes over (your build resets). */
  stepAside: () => void;
  /** After a winning vote, take one of the three drafted trait cards. */
  pickCard: (index: number) => void;
  /** After a losing vote, hand over to the challenger and continue. */
  acknowledgeDefeat: () => void;

  /** Bumped when the player tries to advance in Q1 without having made their
   * annual rate-path assessment (pending.guidance === null). The Policy tab
   * watches this to scroll to + flash the Rate Path section. 0 = nothing pending. */
  ratePathPrompt: number;
  /** Flag the annual rate-path assessment as due (drives ratePathPrompt). */
  promptRatePath: () => void;
  /** Clear the prompt once the Policy tab has reacted to it. */
  clearRatePathPrompt: () => void;

  saveAs: (name: string) => Promise<void>;
  loadFromSlot: (id: string) => Promise<void>;
  removeSavedSlot: (id: string) => Promise<void>;
}

/** Apply a resolved-election RunState to the store and autosave. The economy didn't
 * advance (an election is a meta-event), so pending decisions are left untouched. */
function commitElectionRun(
  set: (partial: Partial<GameStore>) => void,
  run: RunState,
): void {
  const slot = buildSlot(run, AUTOSAVE_ID, "Autosave");
  set({ run, lastSavedAt: slot.savedAt });
  void writeSlot(slot).catch((err) => {
    console.error("autosave failed", err);
  });
}

function readSeedFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("seed");
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/** The viewed-nation id from `?nation=…` (the lightweight nation-POV deep link).
 * The query param is untrusted, so it's VALIDATED against the known nation ids here —
 * an unknown/garbage value reads as null (→ defaults to home), so `viewedCountryId`
 * downstream is always a real NationId. */
function readViewedFromUrl(): NationId | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("nation");
  return raw && (NATION_IDS as readonly string[]).includes(raw)
    ? (raw as NationId)
    : null;
}

function freshSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function pendingFromMacro(m: MacroState): PendingDecisions {
  return {
    policyRate: m.policyRate,
    discountSpread: m.discountSpread,
    reserveRatio: m.reserveRatio,
    qeQuarterly: m.qeFlowQuarterly,
    guidance: null,
    housingLtvCap: m.housingLtvCap,
    capitalRatioMin: m.capitalRatioMin,
    householdDtiCap: m.householdDtiCap,
    fxIntervention: m.fxFlowQuarterly,
  };
}

function buildDecisionsFromPending(p: PendingDecisions): Decisions {
  return {
    policyRate: p.policyRate,
    discountSpread: p.discountSpread,
    reserveRatio: p.reserveRatio,
    qeQuarterly: p.qeQuarterly,
    // The rate-path revision passes straight through; step applies it only at the
    // annual Q1 assessment boundary (gated inside step.ts via isQ1Assessment).
    guidance: p.guidance,
    housingLtvCap: p.housingLtvCap,
    capitalRatioMin: p.capitalRatioMin,
    householdDtiCap: p.householdDtiCap,
    fxIntervention: p.fxIntervention,
  };
}

/** The macro state at exactly `week`, used to anchor trailing-1y release figures.
 * History is contiguous from week 0, so the index equals the week — but we guard
 * and fall back to a search in case that ever drifts. Returns undefined for a
 * week before the start of history (only the first warmup year). */
function stateAtWeek(
  history: readonly MacroState[],
  week: number,
): MacroState | undefined {
  if (week < 0) return undefined;
  const direct = history[week];
  if (direct && direct.week === week) return direct;
  return history.find((s) => s.week === week);
}

/** Publish each foreign nation's released stats for the just-stepped week, on the
 * same cadence as home. Each peer gets its own deterministic, per-nation
 * measurement-noise stream (seeded from the run seed × nation id × week), so its
 * releases are noisy/lagged like home's and independent across nations. The peer's
 * truth is reconstructed as a MacroState-shaped view (its economy + the world
 * clock/global shocks); its year-ago figures come from the matching peer in the
 * stored history. Returns the updated per-nation release map. */
function publishPeerReleases(
  run: RunState,
  newState: MacroState,
  kind: "interim" | "quarterly",
  config: SimConfig,
): Partial<Record<NationId, readonly PublishedStats[]>> {
  const week = newState.week;
  const yearAgo = stateAtWeek(run.history, week - WEEKS_PER_YEAR);
  const out: Partial<Record<NationId, readonly PublishedStats[]>> = {
    ...run.peerReleases,
  };
  const asState = (eco: MacroState["peers"][number], w: number): MacroState => ({
    ...eco,
    week: w,
    commodityShock: 0,
    commodityCycle: 0,
    worldDemandGap: 0,
    levelShock: 0,
    peers: [],
    activeEvents: [],
  });
  for (const peer of newState.peers) {
    const truth = asState(peer, week);
    const yearAgoPeer = yearAgo?.peers.find((p) => p.id === peer.id);
    const yearAgoTruth = yearAgoPeer ? asState(yearAgoPeer, yearAgo!.week) : undefined;
    const noise = mulberry32(
      mix32(mix32(run.seed >>> 0, hashStringToU32(peer.id)), week >>> 0),
    );
    const sectorParams = sectorParamsFor(peer.archetypeId);
    const release =
      kind === "quarterly"
        ? publishQuarterlyStats(truth, yearAgoTruth, noise, config, sectorParams)
        : publishInterimStats(truth, yearAgoTruth, noise, config);
    out[peer.id] = [...(run.peerReleases[peer.id] ?? []), release];
  }
  return out;
}

/** Advance the run by a single weekly tick. Decisions are held constant; the
 * step function only emits decision-change events on the quarter boundary.
 *
 * NOTE: `run.rng` is shared mutable state — every intermediate per-tick snapshot
 * returned here aliases the same PRNG instance, whose serialized state reflects
 * only the LATEST draw. Only the final post-finalizeQuarter run may be persisted;
 * persisting an intermediate snapshot would capture an rng state inconsistent
 * with that snapshot's history and break reload determinism. */
function tickWeek(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
): RunState {
  const prev = currentMacro(run);
  const currentChair = run.chairmen[run.chairmen.length - 1];
  const mods = combineModifiers(currentChair?.traits ?? []);
  const stepped = step(prev, decisions, run.rng, config, mods);
  const events = [...run.events, ...stepped.events];
  let releases = run.releases;
  let peerReleases = run.peerReleases;
  // Interim ("monthly") CPI/unemployment print on the mid-quarter release weeks.
  // The quarter-end print (with GDP) is emitted by finalizeQuarter. Noise is
  // drawn from the dedicated measurement stream so it never shifts the economy.
  if (isMonthlyReleaseWeek(stepped.state.week)) {
    const yearAgoTruth = stateAtWeek(
      run.history,
      stepped.state.week - WEEKS_PER_YEAR,
    );
    const release = publishInterimStats(
      stepped.state,
      yearAgoTruth,
      run.noiseRng,
      config,
    );
    releases = [...releases, release];
    peerReleases = publishPeerReleases(run, stepped.state, "interim", config);
    events.push({
      week: stepped.state.week,
      kind: "release",
      text: `${releaseMonthName(release.releasedAtWeek)} inflation & employment report — CPI ${(release.cpi * 100).toFixed(1)}%, U ${(release.unemployment * 100).toFixed(1)}%`,
    });
  }
  return {
    ...run,
    history: [...run.history, stepped.state],
    releases,
    peerReleases,
    events,
  };
}

/** Run end-of-quarter housekeeping: publish stats for the just-completed
 * quarter, run the reappointment check, and record the player's decisions.
 * Should be called immediately after the 13th weekly tick of a quarter. */
function finalizeQuarter(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
  opts?: { skipTermEnd?: boolean },
): RunState {
  const endState = currentMacro(run);
  const yearAgoTruth = stateAtWeek(run.history, endState.week - WEEKS_PER_YEAR);
  const release = publishQuarterlyStats(
    endState,
    yearAgoTruth,
    run.noiseRng,
    config,
  );
  const peerReleases = publishPeerReleases(run, endState, "quarterly", config);
  const releaseEvent: QuarterEvent = {
    week: endState.week,
    // Labelled by the quarter the report covers (releasedAtWeek − 1), e.g. a
    // report out at the start of 2000 covers Q4 1999 — like a real GDP release.
    text: `${quarterLabel(release.releasedAtWeek - 1)} economic report — CPI ${(release.cpi * 100).toFixed(1)}%, U ${(release.unemployment * 100).toFixed(1)}%, GDP ${((release.gdpGrowth ?? 0) * 100).toFixed(1)}%`,
    kind: "release",
  };

  const termOutcome = opts?.skipTermEnd
    ? null
    : applyTermEnd(run.chairmen, run.history, endState.week, run.rng, config);
  const chairmenAfter = termOutcome ? termOutcome.chairmen : run.chairmen;
  const newChairName =
    chairmenAfter[chairmenAfter.length - 1]?.name ?? run.chairName;
  const transitionEvents: QuarterEvent[] = termOutcome
    ? [
        {
          week: endState.week,
          kind: "milestone",
          text: termOutcome.event,
        },
      ]
    : [];

  let history: readonly MacroState[] = run.history;
  if (termOutcome && termOutcome.credibilityBump !== 0) {
    const mutable = [...run.history];
    const lastIdx = mutable.length - 1;
    const last = mutable[lastIdx]!;
    mutable[lastIdx] = {
      ...last,
      credibility: Math.max(
        0,
        Math.min(1, last.credibility + termOutcome.credibilityBump),
      ),
    };
    history = mutable;
  }

  return {
    ...run,
    chairName: newChairName,
    chairmen: chairmenAfter,
    history,
    decisions: [...run.decisions, decisions],
    releases: [...run.releases, release],
    peerReleases,
    events: [...run.events, releaseEvent, ...transitionEvents],
  };
}

/** Finalise a LIVE (player) quarter: like finalizeQuarter, but the player's term-end is
 * NOT auto-resolved. Instead beginElection attaches a pending confirmation that the
 * reappointment page drives interactively. (Warmup/founder quarters keep using
 * advance()/finalizeQuarter directly, which retains the headless auto-resolution; peer
 * governors rotate in the world loop.) */
function finalizeLiveQuarter(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
): RunState {
  const finalized = finalizeQuarter(run, decisions, config, {
    skipTermEnd: true,
  });
  return beginElection(finalized, config);
}

/** Advance the run by one full quarter (synchronously). Used for pre-simulation
 * during run setup and any non-animated path. Exported for the release-cadence
 * test. */
export function advance(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
  opts?: { skipTermEnd?: boolean },
): RunState {
  let cur = run;
  for (let i = 0; i < WEEKS_PER_QUARTER; i++) {
    cur = tickWeek(cur, decisions, config);
  }
  return finalizeQuarter(cur, decisions, config, opts);
}

/** Label for a given week, computing the corresponding quarter index. */
export function quarterLabel(week: number, baseYear = 1990): string {
  const q = quarterFromWeek(week);
  const year = baseYear + Math.floor(q / 4);
  const qOfYear = (q % 4) + 1;
  return `Q${qOfYear} ${year}`;
}

const MONTH_ABBR = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

const MONTH_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** Map an absolute week to its 0-based calendar month-of-year and year, on the
 * 1990 epoch / 13-week quarter. A quarter's 13 weeks split into three ~monthly
 * buckets (offsets 0–4 / 5–9 / 10–12). */
function calendarMonth(
  week: number,
  baseYear: number,
): { monthOfYear: number; year: number } {
  const q = quarterFromWeek(week);
  const offset =
    ((week % WEEKS_PER_QUARTER) + WEEKS_PER_QUARTER) % WEEKS_PER_QUARTER;
  const monthInQuarter = offset <= 4 ? 0 : offset <= 9 ? 1 : 2;
  return {
    monthOfYear: (((q % 4) + 4) % 4) * 3 + monthInQuarter,
    year: baseYear + Math.floor(q / 4),
  };
}

/** 3-letter calendar-month label ("Jan 2016") for a given week. For a stat
 * release, pass `releasedAtWeek - 1` (as the History tab does for the quarter
 * label) so the quarter-end release maps to the quarter's final month rather
 * than the next quarter's first. */
export function monthLabel(week: number, baseYear = 1990): string {
  const { monthOfYear, year } = calendarMonth(week, baseYear);
  return `${MONTH_ABBR[monthOfYear]} ${year}`;
}

/** Full month name ("November") of the period a release describes — i.e.
 * `releasedAtWeek - 1`, mirroring monthLabel's release convention. Used for the
 * monthly release event text. */
export function releaseMonthName(releasedAtWeek: number, baseYear = 1990): string {
  const { monthOfYear } = calendarMonth(releasedAtWeek - 1, baseYear);
  return MONTH_FULL[monthOfYear];
}

const INITIAL_PENDING: PendingDecisions = {
  policyRate: DEFAULT_CONFIG.initialPolicyRate,
  discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
  reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
  qeQuarterly: 0,
  guidance: null,
  housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
  capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
  householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
  fxIntervention: 0,
};

export const useGameStore = create<GameStore>((set, get) => ({
  bootStatus: "loading",
  run: null,
  pending: INITIAL_PENDING,
  config: DEFAULT_CONFIG,
  lastSavedAt: null,
  setupDefaults: {
    countryName: "Westoria",
    chairName: "Alex Kane",
    seed: readSeedFromUrl() ?? freshSeed(),
  },
  timeRange: "5y",
  setTimeRange: (r) => set({ timeRange: r }),

  viewedCountryId: readViewedFromUrl() ?? "home",
  setViewedCountry: (id) => {
    set({ viewedCountryId: id });
    // Lightweight URL sync (no router): ?nation=peer-2, cleared for home.
    try {
      const url = new URL(window.location.href);
      if (id === "home") url.searchParams.delete("nation");
      else url.searchParams.set("nation", id);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* non-browser env — ignore */
    }
  },

  chartLegends: {},
  setChartLegend: (id, selected) =>
    set((s) => ({ chartLegends: { ...s.chartLegends, [id]: selected } })),

  animating: false,
  ticksRemaining: 0,
  animationToken: 0,
  activeDecisions: null,
  activeQuarterStartWeek: 0,

  ratePathPrompt: 0,
  promptRatePath: () => set((s) => ({ ratePathPrompt: s.ratePathPrompt + 1 })),
  clearRatePathPrompt: () => set({ ratePathPrompt: 0 }),

  boot: async () => {
    const slot = await readSlot(AUTOSAVE_ID).catch(() => undefined);
    if (slot) {
      try {
        const run = deserializeRun(slot.run);
        set({
          run,
          bootStatus: "playing",
          pending: pendingFromMacro(currentMacro(run)),
          lastSavedAt: slot.savedAt,
        });
        return;
      } catch (err) {
        console.warn("autosave is incompatible — starting setup", err);
      }
    }
    set({ bootStatus: "setup" });
  },

  startNewRun: async (opts) => {
    const config = get().config;

    // Pre-simulate 10 years (q0–q39, 1990–1999) under a procedurally-generated
    // founding chair so the player joins in 2000 with charts already populated.
    const founderRng = mulberry32(opts.seed ^ 0x9e3779b9);
    const founderName = generateChairName(founderRng);
    const founderTraits = rollTraits(founderRng, 1);

    let run = createInitialRun({
      seed: opts.seed,
      countryName: opts.countryName,
      chairName: founderName,
      initialChairTraits: founderTraits,
      config,
    });

    const PRE_QUARTERS = 40;
    for (let i = 0; i < PRE_QUARTERS; i++) {
      const decisions = founderTaylorDecisions(currentMacro(run), config);
      // Skip the term-end election on the final warmup quarter: the player
      // takes over at this exact week (below), so running an election for the
      // outgoing chair here would emit a redundant "reappointed / steps down"
      // milestone pair dated to game start.
      run = advance(run, decisions, config, {
        skipTermEnd: i === PRE_QUARTERS - 1,
      });
    }

    // Transition: end whoever is currently chairing, install player's chair,
    // apply player's initial credibility bonus.
    const playerStartWeek = currentMacro(run).week;
    const playerTraits = opts.traits ?? [];
    const lastChairIdx = run.chairmen.length - 1;
    const previousChair = run.chairmen[lastChairIdx];
    const playerChair: ChairmanRecord = {
      name: opts.chairName.trim() || "Alex Kane",
      startWeek: playerStartWeek,
      endWeek: null,
      termsServed: 1,
      traits: playerTraits,
    };

    // The starting trait is a persistent buff applied during stepping (no one-shot
    // credibility bump), so the handover leaves history unchanged.
    const updatedHistory = run.history;

    const transitionEvent: QuarterEvent = {
      week: playerStartWeek,
      kind: "milestone",
      text: `${previousChair?.name ?? "Outgoing chair"} steps down. ${playerChair.name} takes over as central bank chair.`,
    };

    run = {
      ...run,
      chairName: playerChair.name,
      chairmen: [
        ...run.chairmen.slice(0, lastChairIdx),
        { ...previousChair!, endWeek: playerStartWeek },
        playerChair,
      ],
      history: updatedHistory,
      events: [...run.events, transitionEvent],
    };

    const slot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(slot);
    set((s) => ({
      run,
      bootStatus: "playing",
      // Invalidate any orphaned animation timer from a prior run.
      animating: false,
      ticksRemaining: 0,
      animationToken: s.animationToken + 1,
      activeDecisions: null,
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: slot.savedAt,
      setupDefaults: opts,
      viewedCountryId: "home", // a fresh run always starts in the player's seat
    }));
    get().setViewedCountry("home"); // clear any ?nation= deep link
  },

  showSetup: () => {
    const cur = get();
    set({
      bootStatus: "setup",
      // Abort any in-flight animation so its timer can't tick the (about-to-be-
      // replaced) run after setup is shown.
      animating: false,
      ticksRemaining: 0,
      animationToken: cur.animationToken + 1,
      activeDecisions: null,
      setupDefaults: {
        countryName: cur.run?.countryName ?? cur.setupDefaults.countryName,
        chairName: cur.run?.chairName ?? cur.setupDefaults.chairName,
        seed: freshSeed(),
      },
    });
  },

  current: () => (get().run ? currentMacro(get().run!) : null),
  release: () => (get().run ? latestRelease(get().run!) : undefined),

  patchPending: (patch) =>
    set((s) => ({ pending: { ...s.pending, ...patch } })),
  resetPending: () =>
    set((s) =>
      s.run ? { pending: pendingFromMacro(currentMacro(s.run)) } : {},
    ),

  nextQuarter: () => {
    const s = get();
    // Blocked while a confirmation is pending — the reappointment page must resolve
    // first (the "Confirmation due" forced-nav, like the annual rate-path beat).
    if (!s.run || s.animating || s.run.election) return;
    const startWeek = currentMacro(s.run).week;
    const decisions = buildDecisionsFromPending(s.pending);
    const token = s.animationToken + 1;

    set({
      animating: true,
      ticksRemaining: WEEKS_PER_QUARTER,
      animationToken: token,
      activeDecisions: decisions,
      activeQuarterStartWeek: startWeek,
    });

    const tick = (): void => {
      const cur = get();
      // Abort if this animation was superseded (a new/loaded run or setup bumps
      // the token) or stopped — never tick against a run we no longer own.
      if (!cur.run || !cur.animating || cur.animationToken !== token) return;

      const next = tickWeek(cur.run, decisions, cur.config);
      const remaining = cur.ticksRemaining - 1;

      if (remaining > 0) {
        set({ run: next, ticksRemaining: remaining });
        window.setTimeout(tick, ANIMATION_TICK_MS);
        return;
      }

      // Last tick — finalise the quarter (may attach a pending confirmation).
      const finalRun = finalizeLiveQuarter(next, decisions, cur.config);
      const slot = buildSlot(finalRun, AUTOSAVE_ID, "Autosave");
      set({
        run: finalRun,
        animating: false,
        ticksRemaining: 0,
        activeDecisions: null,
        pending: pendingFromMacro(currentMacro(finalRun)),
        lastSavedAt: slot.savedAt,
      });
      void writeSlot(slot).catch((err) => {
        console.error("autosave failed", err);
      });
    };

    window.setTimeout(tick, ANIMATION_TICK_MS);
  },

  skipAnimation: () => {
    const s = get();
    if (!s.run || !s.animating || s.ticksRemaining <= 0) return;
    // Reuse the EXACT decisions snapshotted at the quarter's first tick, so a
    // skipped quarter is identical to a watched one (the player may have nudged
    // sliders mid-animation; those apply next quarter, not retroactively).
    const decisions =
      s.activeDecisions ?? buildDecisionsFromPending(s.pending);
    // Bump the token so the in-flight setTimeout tick aborts when it fires.
    set({ animationToken: s.animationToken + 1 });

    let cur = s.run;
    for (let i = 0; i < s.ticksRemaining; i++) {
      cur = tickWeek(cur, decisions, s.config);
    }
    const finalRun = finalizeLiveQuarter(cur, decisions, s.config);
    const slot = buildSlot(finalRun, AUTOSAVE_ID, "Autosave");
    set({
      run: finalRun,
      animating: false,
      ticksRemaining: 0,
      activeDecisions: null,
      pending: pendingFromMacro(currentMacro(finalRun)),
      lastSavedAt: slot.savedAt,
    });
    void writeSlot(slot).catch((err) => {
      console.error("autosave failed", err);
    });
  },

  standForConfirmation: () => {
    const s = get();
    const e = s.run?.election;
    if (!s.run || !e || e.vote) return;
    commitElectionRun(set, castConfirmationVote(s.run));
  },

  stepAside: () => {
    const s = get();
    const e = s.run?.election;
    if (!s.run || !e || e.vote) return;
    commitElectionRun(set, installChallenger(s.run, s.config));
  },

  pickCard: (index) => {
    const s = get();
    const e = s.run?.election;
    if (!s.run || !e?.vote?.confirmed) return;
    commitElectionRun(set, confirmReappointment(s.run, index));
  },

  acknowledgeDefeat: () => {
    const s = get();
    const e = s.run?.election;
    if (!s.run || !e?.vote || e.vote.confirmed) return;
    commitElectionRun(set, installChallenger(s.run, s.config));
  },

  saveAs: async (name) => {
    const s = get();
    if (!s.run) return;
    const slot = buildSlot(s.run, newSlotId(), name);
    await writeSlot(slot);
  },

  loadFromSlot: async (id) => {
    const slot = await readSlot(id);
    if (!slot) return;
    // deserializeRun throws on a schema-version mismatch or malformed save.
    // Translate it into a clear error the panel can surface instead of an
    // unhandled rejection that silently leaves the user on a frozen panel.
    let run: RunState;
    try {
      run = deserializeRun(slot.run);
    } catch (err) {
      console.warn("save is incompatible — not loading", err);
      throw new Error(
        "This save is incompatible with the current version and can't be loaded.",
      );
    }
    const autoslot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(autoslot);
    set((s) => ({
      run,
      bootStatus: "playing",
      animating: false,
      ticksRemaining: 0,
      animationToken: s.animationToken + 1,
      activeDecisions: null,
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: autoslot.savedAt,
    }));
  },

  removeSavedSlot: async (id) => {
    if (id === AUTOSAVE_ID) return;
    await removeSlot(id);
  },
}));

if (typeof window !== "undefined") {
  (window as unknown as { __store: typeof useGameStore }).__store = useGameStore;
}
