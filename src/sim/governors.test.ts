import { describe, expect, it } from "vitest";
import type { ArchetypeId } from "./archetypes";
import { DEFAULT_CONFIG } from "./config";
import {
  centralBankPolicy,
  DEFAULT_CB_PARAMS,
  founderTaylorDecisions,
} from "./founder";
import { step } from "./step";
import {
  applyGovernorPersonality,
  archetypeBaseParams,
  currentGovernor,
  effectiveCbParams,
  generateGovernor,
  governorSubStream,
  NEUTRAL_PERSONALITY,
  rotatePeerGovernors,
  samplePersonality,
} from "./governors";
import { createCalmInitialState } from "./init";
import { hashStringToU32, mulberry32, subStream, type RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";

/** A stub RNG that always returns `v` — lets a test force the reappointment roll. */
function constRng(v: number): RNG {
  return { next: () => v, getState: () => 0, setState: () => {} };
}

const TERM_END_WEEK = DEFAULT_CONFIG.termLengthQuarters * WEEKS_PER_QUARTER;

/** Average a lot of sampled personalities to read an archetype's center direction
 * without depending on a single seed's draw. */
function meanPersonality(archetypeId: ArchetypeId, n = 500) {
  const rng = mulberry32(1234);
  let h = 0;
  let g = 0;
  let m = 0;
  let q = 0;
  for (let i = 0; i < n; i++) {
    const p = samplePersonality(rng, archetypeId);
    h += p.hawkishness ?? 0;
    g += p.gradualism ?? 0;
    m += p.macropruActivism ?? 0;
    q += p.qeBoldness ?? 0;
  }
  return { hawkishness: h / n, gradualism: g / n, macropruActivism: m / n, qeBoldness: q / n };
}

describe("governor personality → CentralBankParams", () => {
  it("a neutral personality returns the base params unchanged (identity)", () => {
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, {})).toBe(DEFAULT_CB_PARAMS);
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, undefined)).toBe(
      DEFAULT_CB_PARAMS,
    );
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, { hawkishness: 0 })).toBe(
      DEFAULT_CB_PARAMS,
    );
  });

  it("archetypeBaseParams: free floaters are the default; managed regimes differ", () => {
    // Free-float / dormant-RRR archetypes inherit the neutral default verbatim.
    expect(archetypeBaseParams("advancedServices")).toBe(DEFAULT_CB_PARAMS);
    expect(archetypeBaseParams("mfgHeavyweight")).toBe(DEFAULT_CB_PARAMS);
    // Managed-float / active-RRR archetypes carry their regime gains.
    expect(archetypeBaseParams("energyExporter").fxInterventionGain).toBeGreaterThan(0);
    expect(archetypeBaseParams("emergingAgrarian").fxInterventionGain).toBeGreaterThan(0);
    expect(archetypeBaseParams("emergingAgrarian").reserveRatioGain).toBeGreaterThan(0);
    expect(archetypeBaseParams("financialHub").fxInterventionGain).toBeGreaterThan(0);
    expect(archetypeBaseParams("financialHub").reserveRatioGain).toBe(0); // FX-only regime
    // The default brain has neither tool armed.
    expect(DEFAULT_CB_PARAMS.fxInterventionGain).toBe(0);
    expect(DEFAULT_CB_PARAMS.reserveRatioGain).toBe(0);
  });

  it("hawkishness weights inflation more and the output gap less", () => {
    const hawk = applyGovernorPersonality(DEFAULT_CB_PARAMS, { hawkishness: 1 });
    expect(hawk.taylorInflationCoef).toBeGreaterThan(
      DEFAULT_CB_PARAMS.taylorInflationCoef,
    );
    expect(hawk.taylorOutputCoef).toBeLessThan(
      DEFAULT_CB_PARAMS.taylorOutputCoef,
    );
    const dove = applyGovernorPersonality(DEFAULT_CB_PARAMS, { hawkishness: -1 });
    expect(dove.taylorInflationCoef).toBeLessThan(
      DEFAULT_CB_PARAMS.taylorInflationCoef,
    );
    expect(dove.taylorOutputCoef).toBeGreaterThan(
      DEFAULT_CB_PARAMS.taylorOutputCoef,
    );
  });

  it("the Taylor-principle floor keeps the inflation response above 1", () => {
    // However dovish, the inflation coefficient never drops to where the rule
    // destabilises (coef < 1 → inflation indeterminacy).
    const veryDovish = applyGovernorPersonality(DEFAULT_CB_PARAMS, {
      hawkishness: -10,
    });
    expect(veryDovish.taylorInflationCoef).toBeGreaterThanOrEqual(1.05);
    expect(veryDovish.taylorInflationCoef).toBeGreaterThan(1);
  });

  it("gradualism raises smoothing and shrinks the per-quarter cap", () => {
    const p = applyGovernorPersonality(DEFAULT_CB_PARAMS, { gradualism: 1 });
    expect(p.taylorSmoothing).toBeGreaterThan(DEFAULT_CB_PARAMS.taylorSmoothing);
    expect(p.rateMaxMovePerQuarter).toBeLessThan(
      DEFAULT_CB_PARAMS.rateMaxMovePerQuarter,
    );
  });

  it("macropruActivism and qeBoldness raise their respective gains", () => {
    const m = applyGovernorPersonality(DEFAULT_CB_PARAMS, {
      macropruActivism: 1,
    });
    expect(m.ltvGain).toBeGreaterThan(DEFAULT_CB_PARAMS.ltvGain);
    expect(m.capGain).toBeGreaterThan(DEFAULT_CB_PARAMS.capGain);
    const q = applyGovernorPersonality(DEFAULT_CB_PARAMS, { qeBoldness: 1 });
    expect(q.qeGain).toBeGreaterThan(DEFAULT_CB_PARAMS.qeGain);
    expect(q.qeMaxFlow).toBeGreaterThan(DEFAULT_CB_PARAMS.qeMaxFlow);
  });
});

describe("archetype personality centers", () => {
  it("each archetype's governors center on its intended character", () => {
    // Advanced services (Westoria/home): orthodox, no lean.
    expect(meanPersonality("advancedServices")).toEqual({
      hawkishness: 0,
      gradualism: 0,
      macropruActivism: 0,
      qeBoldness: 0,
    });
    // Petrostate: tolerates inflation → dovish.
    expect(meanPersonality("energyExporter").hawkishness).toBeLessThan(0);
    // Financial hub: hawkish + intensely macroprudential.
    const fh = meanPersonality("financialHub");
    expect(fh.hawkishness).toBeGreaterThan(0);
    expect(fh.macropruActivism).toBeGreaterThan(0.5);
    // Manufacturer: hawkish + very gradualist.
    const mfg = meanPersonality("mfgHeavyweight");
    expect(mfg.hawkishness).toBeGreaterThan(0);
    expect(mfg.gradualism).toBeGreaterThan(0.5);
    // Frontier EM: reactive (fast-moving) → negative gradualism.
    expect(meanPersonality("emergingAgrarian").gradualism).toBeLessThan(0);
  });

  it("the frontier EM has the widest governor-to-governor spread", () => {
    const spread = (archetypeId: ArchetypeId): number => {
      const rng = mulberry32(7);
      const xs: number[] = [];
      for (let i = 0; i < 400; i++)
        xs.push(samplePersonality(rng, archetypeId).hawkishness ?? 0);
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      return Math.sqrt(
        xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length,
      );
    };
    // emergingAgrarian (sigma 0.6) varies more than the low-variance archetypes.
    expect(spread("emergingAgrarian")).toBeGreaterThan(spread("financialHub"));
    expect(spread("emergingAgrarian")).toBeGreaterThan(spread("mfgHeavyweight"));
  });
});

describe("governor generation", () => {
  it("every foreign nation starts with one governor; home has none", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(1));
    expect(world.governors).toEqual([]); // home (top level) is player-chaired
    expect(currentGovernor(world)).toBeNull();
    for (const peer of world.peers) {
      expect(peer.governors).toHaveLength(1);
      const g = peer.governors[0]!;
      expect(g.startWeek).toBe(0);
      expect(g.termsServed).toBe(1);
      expect(g.endWeek).toBeNull();
      expect(g.name.length).toBeGreaterThan(0);
      expect(currentGovernor(peer)).toBe(g);
    }
  });

  it("a foreign nation's brain reflects its archetype; home runs the default brain", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(3));
    // Home has no governor → the unperturbed default brain.
    expect(effectiveCbParams(world)).toBe(DEFAULT_CB_PARAMS);
    // Each foreign nation's governor perturbs the brain (non-default params).
    for (const peer of world.peers) {
      expect(effectiveCbParams(peer)).not.toBe(DEFAULT_CB_PARAMS);
      // ...and never violates the Taylor principle.
      expect(effectiveCbParams(peer).taylorInflationCoef).toBeGreaterThan(1);
    }
  });

  it("initial governors are deterministic per seed and distinct per nation", () => {
    const a = createCalmInitialState(DEFAULT_CONFIG, mulberry32(99));
    const b = createCalmInitialState(DEFAULT_CONFIG, mulberry32(99));
    const namesA = a.peers.map((p) => p.governors[0]!.name);
    expect(namesA).toEqual(b.peers.map((p) => p.governors[0]!.name));
    expect(new Set(namesA).size).toBeGreaterThan(1);
  });

  it("generateGovernor is deterministic; default is neutral, others are flavoured", () => {
    expect(generateGovernor(mulberry32(5), 260, "advancedServices")).toEqual(
      generateGovernor(mulberry32(5), 260, "advancedServices"),
    );
    const orthodox = generateGovernor(mulberry32(5), 260, "advancedServices");
    expect(orthodox.startWeek).toBe(260);
    expect(orthodox.termsServed).toBe(1);
    expect(orthodox.personality).toEqual(NEUTRAL_PERSONALITY);
    // A financial-hub governor carries its archetype's emphasised axes.
    const hub = generateGovernor(mulberry32(5), 260, "financialHub");
    expect(hub.personality.macropruActivism).toBeDefined();
    expect(hub.personality.hawkishness).toBeDefined();
  });
});

describe("governor rotation", () => {
  it("does not rotate a governor before their term ends", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(2));
    const peer = world.peers[0]!;
    const next = rotatePeerGovernors(peer, 10, constRng(0.5), DEFAULT_CONFIG);
    expect(next).toBe(peer.governors); // unchanged reference
  });

  it("reappoints a strong record at term end (++termsServed, same chair)", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(2));
    const base = world.peers[0]!;
    const peer = {
      ...base,
      credibility: 0.9,
      inflation: base.inflationTarget,
      outputGap: 0.01,
      financialStress: 0,
    };
    const next = rotatePeerGovernors(
      peer,
      TERM_END_WEEK,
      constRng(0.0),
      DEFAULT_CONFIG,
    );
    expect(next).toHaveLength(1);
    expect(next[0]!.name).toBe(base.governors[0]!.name);
    expect(next[0]!.termsServed).toBe(2);
    expect(next[0]!.endWeek).toBeNull();
  });

  it("replaces a rejected record at term end with a fresh successor", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(2));
    const base = world.peers[0]!;
    const peer = {
      ...base,
      credibility: 0.2,
      inflation: base.inflationTarget + 0.05,
      outputGap: -0.05,
      financialStress: 0.8,
    };
    const next = rotatePeerGovernors(
      peer,
      TERM_END_WEEK,
      constRng(0.999),
      DEFAULT_CONFIG,
    );
    expect(next).toHaveLength(2);
    expect(next[0]!.name).toBe(base.governors[0]!.name);
    expect(next[0]!.endWeek).toBe(TERM_END_WEEK);
    expect(next[1]!.startWeek).toBe(TERM_END_WEEK);
    expect(next[1]!.termsServed).toBe(1);
    expect(next[1]!.endWeek).toBeNull();
  });
});

describe("FX-intervention regime (managed float)", () => {
  it("a managed float leans against its currency's deviation from the anchor", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(4));
    const peer = world.peers.find((p) => p.archetypeId === "energyExporter")!;
    const params = archetypeBaseParams("energyExporter");
    // Appreciated above PPP → SELL own currency (positive flow, depreciate it back).
    const appreciated = { ...peer, fxVsHome: peer.fxAnchor * 1.2 };
    expect(
      centralBankPolicy(appreciated, DEFAULT_CONFIG, params).fxIntervention,
    ).toBeGreaterThan(0);
    // Depreciated below PPP → BUY own currency (negative flow, prop it up).
    const depreciated = { ...peer, fxVsHome: peer.fxAnchor * 0.8 };
    expect(
      centralBankPolicy(depreciated, DEFAULT_CONFIG, params).fxIntervention,
    ).toBeLessThan(0);
    // Near the anchor (within the deadband) → don't fight the small move.
    const onAnchor = { ...peer, fxVsHome: peer.fxAnchor };
    expect(
      centralBankPolicy(onAnchor, DEFAULT_CONFIG, params).fxIntervention,
    ).toBe(0);
  });

  it("a free floater never intervenes, even far off the anchor", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(4));
    const peer = world.peers.find((p) => p.archetypeId === "mfgHeavyweight")!;
    const offAnchor = { ...peer, fxVsHome: peer.fxAnchor * 1.3 };
    expect(
      centralBankPolicy(offAnchor, DEFAULT_CONFIG, archetypeBaseParams("mfgHeavyweight"))
        .fxIntervention,
    ).toBe(0);
  });

  it("managed-float peers move their reserves over a run; free floaters don't", () => {
    let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(5));
    const rng = mulberry32(5 * 1_000_003);
    for (let i = 0; i < 40 * WEEKS_PER_QUARTER; i++) {
      s = step(s, founderTaylorDecisions(s, DEFAULT_CONFIG), rng, DEFAULT_CONFIG)
        .state;
    }
    const byArch = (a: string) => s.peers.find((p) => p.archetypeId === a)!;
    // Free floater (no intervention) keeps its reserve stock untouched.
    expect(byArch("mfgHeavyweight").fxReserves).toBe(
      DEFAULT_CONFIG.initialFxReserves,
    );
    // Managed floats have intervened, so their reserves have moved.
    expect(byArch("emergingAgrarian").fxReserves).not.toBe(
      DEFAULT_CONFIG.initialFxReserves,
    );
    expect(byArch("energyExporter").fxReserves).not.toBe(
      DEFAULT_CONFIG.initialFxReserves,
    );
  });
});

describe("reserve-ratio regime (PBoC-style credit tool)", () => {
  it("an active-RRR EM raises the ratio in a credit boom; a dormant CB holds neutral", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(6));
    const boomify = (eco: (typeof world.peers)[number]) => ({
      ...eco,
      sectors: eco.sectors.map((sec) => ({ ...sec, leverage: sec.leverage * 1.6 })),
    });
    // EM with an active RRR → above neutral in the boom.
    const em = world.peers.find((p) => p.archetypeId === "emergingAgrarian")!;
    expect(
      centralBankPolicy(
        boomify(em),
        DEFAULT_CONFIG,
        archetypeBaseParams("emergingAgrarian"),
      ).reserveRatio,
    ).toBeGreaterThan(DEFAULT_CONFIG.structuralReserveRatio.emergingAgrarian);
    // Advanced economy with a dormant RRR → stays exactly at neutral.
    const hub = world.peers.find((p) => p.archetypeId === "financialHub")!;
    expect(
      centralBankPolicy(
        boomify(hub),
        DEFAULT_CONFIG,
        archetypeBaseParams("financialHub"),
      ).reserveRatio,
    ).toBe(DEFAULT_CONFIG.structuralReserveRatio.financialHub);
  });
});

describe("household DTI cap regime (borrower-side macroprudential)", () => {
  const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(6));
  const peer = world.peers[0]!;
  // A household credit boom: lift every tier's DTI a fraction above its anchor.
  const boomTiers = (eco: typeof peer, scale: number): typeof peer => ({
    ...eco,
    tiers: eco.tiers.map((t) => ({ ...t, debtToIncome: t.debtToIncome * scale })),
  });

  it("holds the cap at its non-binding default when households sit at their anchors", () => {
    // Every peer archetype…
    for (const p of world.peers) {
      expect(
        centralBankPolicy(p, DEFAULT_CONFIG, archetypeBaseParams(p.archetypeId))
          .householdDtiCap,
      ).toBe(DEFAULT_CONFIG.defaultHouseholdDtiCap);
    }
    // …and the home/advanced warmup brain.
    expect(founderTaylorDecisions(world, DEFAULT_CONFIG).householdDtiCap).toBe(
      DEFAULT_CONFIG.defaultHouseholdDtiCap,
    );
  });

  it("tightens the cap below the default in a household credit boom (every archetype)", () => {
    for (const p of world.peers) {
      const cap = centralBankPolicy(
        boomTiers(p, 1.3),
        DEFAULT_CONFIG,
        archetypeBaseParams(p.archetypeId),
      ).householdDtiCap;
      expect(cap).toBeLessThan(DEFAULT_CONFIG.defaultHouseholdDtiCap);
      expect(cap).toBeGreaterThanOrEqual(DEFAULT_CB_PARAMS.dtiMin); // never past the floor
    }
    // The home/advanced brain leans it too (unlike the EM-only reserve ratio).
    const boomedHome = {
      ...world,
      tiers: world.tiers.map((t) => ({ ...t, debtToIncome: t.debtToIncome * 1.3 })),
    };
    expect(
      founderTaylorDecisions(boomedHome, DEFAULT_CONFIG).householdDtiCap,
    ).toBeLessThan(DEFAULT_CONFIG.defaultHouseholdDtiCap);
  });

  it("is a UNIVERSAL tool — the same boom tightens identically under default and EM params", () => {
    const boomed = boomTiers(peer, 1.3);
    const dflt = centralBankPolicy(boomed, DEFAULT_CONFIG, DEFAULT_CB_PARAMS)
      .householdDtiCap;
    const em = centralBankPolicy(
      boomed,
      DEFAULT_CONFIG,
      archetypeBaseParams("emergingAgrarian"),
    ).householdDtiCap;
    expect(dflt).toBeLessThan(DEFAULT_CONFIG.defaultHouseholdDtiCap);
    expect(dflt).toBe(em); // archetypeBaseParams does not override the DTI gain
  });

  it("deepens monotonically with the boom and floors at dtiMin (never below)", () => {
    const p = archetypeBaseParams(peer.archetypeId);
    const mild = centralBankPolicy(boomTiers(peer, 1.15), DEFAULT_CONFIG, p)
      .householdDtiCap;
    const strong = centralBankPolicy(boomTiers(peer, 1.4), DEFAULT_CONFIG, p)
      .householdDtiCap;
    const extreme = centralBankPolicy(boomTiers(peer, 2.5), DEFAULT_CONFIG, p)
      .householdDtiCap;
    expect(strong).toBeLessThanOrEqual(mild);
    expect(extreme).toBeLessThanOrEqual(strong);
    expect(extreme).toBe(DEFAULT_CB_PARAMS.dtiMin);
  });
});

describe("governor RNG isolation", () => {
  it("the governor sub-stream is independent of the economic sub-stream", () => {
    // Both derive from the same per-tick entropy but with different salts, so
    // draining the governor stream must not shift the economic stream's sequence.
    const tickEntropy = 123456;
    const econRef = subStream(tickEntropy, hashStringToU32("peer-1"));
    const econProbe = subStream(tickEntropy, hashStringToU32("peer-1"));
    const gov = governorSubStream(tickEntropy, "peer-1");
    for (let i = 0; i < 20; i++) gov.next(); // drain the governor stream
    for (let i = 0; i < 10; i++) expect(econProbe.next()).toBe(econRef.next());
  });
});

describe("peer governors accumulate traits via the shared confirmation engine", () => {
  it("a founding governor starts with exactly one trait", () => {
    const gov = generateGovernor(mulberry32(1), 0, "mfgHeavyweight");
    expect(gov.traits.length).toBe(1);
    expect([1, 2, 3]).toContain(gov.traits[0]!.tier);
  });

  it("a confirmed governor keeps the seat (++terms) and drafts a new trait", () => {
    const peer = createCalmInitialState(DEFAULT_CONFIG).peers[0]!;
    const prevGov = peer.governors[peer.governors.length - 1]!;
    const eco = {
      ...peer,
      credibility: 0.95, // strong record → high per-ballot p
      inflation: peer.inflationTarget,
      outputGap: 0,
      financialStress: 0,
    };
    // constRng(0): every ballot < p → a unanimous 13–0 confirmation.
    const govs = rotatePeerGovernors(eco, TERM_END_WEEK, constRng(0), DEFAULT_CONFIG);
    expect(govs.length).toBe(peer.governors.length); // reappointed, not replaced
    const g = govs[govs.length - 1]!;
    expect(g.termsServed).toBe(prevGov.termsServed + 1);
    expect(g.traits.length).toBe(prevGov.traits.length + 1);
  });

  it("a rejected governor is replaced by a fresh one-trait successor", () => {
    const peer = createCalmInitialState(DEFAULT_CONFIG).peers[0]!;
    const eco = {
      ...peer,
      credibility: 0.1, // poor record → p at the floor
      inflation: peer.inflationTarget + 0.1,
      outputGap: -0.05,
      financialStress: 0.5,
    };
    // constRng(0.999): every ballot > p → a 0–13 rejection.
    const govs = rotatePeerGovernors(eco, TERM_END_WEEK, constRng(0.999), DEFAULT_CONFIG);
    expect(govs.length).toBe(peer.governors.length + 1); // outgoing + successor
    const g = govs[govs.length - 1]!;
    expect(g.startWeek).toBe(TERM_END_WEEK);
    expect(g.termsServed).toBe(1);
    expect(g.traits.length).toBe(1);
  });
});
