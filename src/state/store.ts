import { create } from "zustand";
import {
  applyTermEnd,
  type ChairmanRecord,
  generateChairName,
} from "../sim/chairmen";
import { DEFAULT_CONFIG, type SimConfig } from "../sim/config";
import { createInitialRun } from "../sim/init";
import { publishStats } from "../sim/publish";
import { mulberry32 } from "../sim/rng";
import { step } from "../sim/step";
import { combineModifiers, rollTraits } from "../sim/traits";
import {
  type Decisions,
  type ForwardGuidance,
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

export const TIME_RANGE_QUARTERS: Readonly<Record<TimeRange, number>> = {
  "1y": 4,
  "5y": 20,
  "10y": 40,
  max: Number.POSITIVE_INFINITY,
};

export interface PendingDecisions {
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  qeQuarterly: number;
  guidance: { targetRate: number; horizonQuarters: number } | null;
  housingLtvCap: number;
  capitalRatioMin: number;
  fxIntervention: number;
}

interface SetupDefaults {
  countryName: string;
  chairName: string;
  seed: number;
  /** Trait instances (id + tier) picked for the initial chair. */
  traits?: readonly import("../sim/traits").ChairTraitInstance[];
}

interface GameStore {
  bootStatus: BootStatus;
  run: RunState | null;
  pending: PendingDecisions;
  config: SimConfig;
  lastSavedAt: number | null;
  setupDefaults: SetupDefaults;
  timeRange: TimeRange;
  setTimeRange: (r: TimeRange) => void;

  boot: () => Promise<void>;
  startNewRun: (opts: SetupDefaults) => Promise<void>;
  showSetup: () => void;
  current: () => MacroState | null;
  release: () => PublishedStats | undefined;

  patchPending: (patch: Partial<PendingDecisions>) => void;
  resetPending: () => void;
  nextQuarter: () => void;

  saveAs: (name: string) => Promise<void>;
  loadFromSlot: (id: string) => Promise<void>;
  removeSavedSlot: (id: string) => Promise<void>;
}

function readSeedFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("seed");
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

function freshSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function pendingFromMacro(m: MacroState): PendingDecisions {
  return {
    policyRate: m.policyRate,
    discountRate: m.discountRate,
    reserveRatio: m.reserveRatio,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: m.housingLtvCap,
    capitalRatioMin: m.capitalRatioMin,
    fxIntervention: 0,
  };
}

function buildDecisionsFromPending(p: PendingDecisions, atQuarter: number): Decisions {
  const guidance: ForwardGuidance | null = p.guidance
    ? {
        announcedAt: atQuarter,
        horizonQuarters: p.guidance.horizonQuarters,
        targetRate: p.guidance.targetRate,
        evaluated: false,
      }
    : null;
  return {
    policyRate: p.policyRate,
    discountRate: p.discountRate,
    reserveRatio: p.reserveRatio,
    qeQuarterly: p.qeQuarterly,
    guidance,
    housingLtvCap: p.housingLtvCap,
    capitalRatioMin: p.capitalRatioMin,
    fxIntervention: p.fxIntervention,
  };
}

function advance(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
): RunState {
  const prev = currentMacro(run);
  const currentChair = run.chairmen[run.chairmen.length - 1];
  const mods = combineModifiers(currentChair?.traits ?? []);
  const stepped = step(prev, decisions, run.rng, config, mods);
  const prevPrev = run.history[run.history.length - 2];
  const release = publishStats(prev, prevPrev, run.rng, config);
  const releaseEvent: QuarterEvent = {
    quarter: stepped.state.quarter,
    kind: "release",
    text: `Q${prev.quarter} stats released — CPI ${(release.cpi * 100).toFixed(1)}%, U ${(release.unemployment * 100).toFixed(1)}%`,
  };
  const newHistory = [...run.history, stepped.state];

  // Reappointment cycle: check at every step (no-op if not at term end).
  const termOutcome = applyTermEnd(
    run.chairmen,
    newHistory,
    stepped.state.quarter,
    run.rng,
    config,
  );
  const chairmenAfter = termOutcome ? termOutcome.chairmen : run.chairmen;
  const newChairName = chairmenAfter[chairmenAfter.length - 1]?.name ?? run.chairName;
  const transitionEvents: QuarterEvent[] = termOutcome
    ? [
        {
          quarter: stepped.state.quarter,
          kind: "milestone",
          text: termOutcome.event,
        },
      ]
    : [];

  // Apply credibility bump from successor's traits, if a transition happened.
  let finalState = stepped.state;
  if (termOutcome && termOutcome.credibilityBump !== 0) {
    finalState = {
      ...finalState,
      credibility: Math.max(
        0,
        Math.min(1, finalState.credibility + termOutcome.credibilityBump),
      ),
    };
    // Replace last entry of newHistory with the bumped state
    newHistory[newHistory.length - 1] = finalState;
  }

  return {
    ...run,
    chairName: newChairName,
    chairmen: chairmenAfter,
    history: newHistory,
    decisions: [...run.decisions, decisions],
    releases: [...run.releases, release],
    events: [
      ...run.events,
      ...stepped.events,
      releaseEvent,
      ...transitionEvents,
    ],
  };
}

export function quarterLabel(quarter: number, baseYear = 1990): string {
  const year = baseYear + Math.floor(quarter / 4);
  const q = (quarter % 4) + 1;
  return `Q${q} ${year}`;
}

const INITIAL_PENDING: PendingDecisions = {
  policyRate: DEFAULT_CONFIG.initialPolicyRate,
  discountRate: DEFAULT_CONFIG.initialDiscountRate,
  reserveRatio: DEFAULT_CONFIG.initialReserveRatio,
  qeQuarterly: 0,
  guidance: null,
  housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
  capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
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
    const neutralDecisions: Decisions = {
      policyRate: config.initialPolicyRate,
      discountRate: config.initialDiscountRate,
      reserveRatio: config.initialReserveRatio,
      qeQuarterly: 0,
      guidance: null,
      housingLtvCap: config.defaultHousingLtvCap,
      capitalRatioMin: config.defaultCapitalRatioMin,
      fxIntervention: 0,
    };
    for (let i = 0; i < PRE_QUARTERS; i++) {
      run = advance(run, neutralDecisions, config);
    }

    // Transition: end whoever is currently chairing, install player's chair,
    // apply player's initial credibility bonus.
    const playerStartQuarter = currentMacro(run).quarter;
    const playerTraits = opts.traits ?? [];
    const playerMods = combineModifiers(playerTraits);
    const lastChairIdx = run.chairmen.length - 1;
    const previousChair = run.chairmen[lastChairIdx];
    const playerChair: ChairmanRecord = {
      name: opts.chairName.trim() || "Alex Kane",
      startQuarter: playerStartQuarter,
      endQuarter: null,
      termsServed: 1,
      traits: playerTraits,
    };

    const histLastIdx = run.history.length - 1;
    const lastState = run.history[histLastIdx]!;
    const adjustedCredibility = Math.max(
      0,
      Math.min(1, lastState.credibility + playerMods.initialCredibilityBonus),
    );
    const updatedHistory = [
      ...run.history.slice(0, histLastIdx),
      { ...lastState, credibility: adjustedCredibility },
    ];

    const transitionEvent: QuarterEvent = {
      quarter: playerStartQuarter,
      kind: "milestone",
      text: `${previousChair?.name ?? "Outgoing chair"} steps down. ${playerChair.name} takes over as central bank chair.`,
    };

    run = {
      ...run,
      chairName: playerChair.name,
      chairmen: [
        ...run.chairmen.slice(0, lastChairIdx),
        { ...previousChair!, endQuarter: playerStartQuarter },
        playerChair,
      ],
      history: updatedHistory,
      events: [...run.events, transitionEvent],
    };

    const slot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(slot);
    set({
      run,
      bootStatus: "playing",
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: slot.savedAt,
      setupDefaults: opts,
    });
  },

  showSetup: () => {
    const cur = get();
    set({
      bootStatus: "setup",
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
    if (!s.run) return;
    const decisions = buildDecisionsFromPending(
      s.pending,
      currentMacro(s.run).quarter + 1,
    );
    const newRun = advance(s.run, decisions, s.config);
    const slot = buildSlot(newRun, AUTOSAVE_ID, "Autosave");
    set({
      run: newRun,
      pending: pendingFromMacro(currentMacro(newRun)),
      lastSavedAt: slot.savedAt,
    });
    void writeSlot(slot).catch((err) => {
      console.error("autosave failed", err);
    });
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
    const run = deserializeRun(slot.run);
    const autoslot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(autoslot);
    set({
      run,
      bootStatus: "playing",
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: autoslot.savedAt,
    });
  },

  removeSavedSlot: async (id) => {
    if (id === AUTOSAVE_ID) return;
    await removeSlot(id);
  },
}));

export function clampRate(rate: number, min = 0, max = 0.25): number {
  return Math.max(min, Math.min(max, rate));
}

if (typeof window !== "undefined") {
  (window as unknown as { __store: typeof useGameStore }).__store = useGameStore;
}
