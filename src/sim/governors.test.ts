import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { DEFAULT_CB_PARAMS } from "./founder";
import {
  applyGovernorPersonality,
  archetypeBaseParams,
  currentGovernor,
  effectiveCbParams,
  generateGovernor,
  NEUTRAL_PERSONALITY,
  rotatePeerGovernors,
} from "./governors";
import { createCalmInitialState } from "./init";
import { mulberry32, type RNG } from "./rng";
import { WEEKS_PER_QUARTER } from "./time";

/** A stub RNG that always returns `v` — lets a test force the reappointment roll. */
function constRng(v: number): RNG {
  return { next: () => v, getState: () => 0, setState: () => {} };
}

const TERM_END_WEEK = DEFAULT_CONFIG.termLengthQuarters * WEEKS_PER_QUARTER;

describe("governor personality → CentralBankParams", () => {
  it("a neutral personality returns the base params unchanged (identity)", () => {
    // The foundation relies on this: neutral governors leave the reaction function
    // exactly as DEFAULT_CB_PARAMS, so the economy is bit-identical to pre-governor.
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, {})).toBe(DEFAULT_CB_PARAMS);
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, undefined)).toBe(
      DEFAULT_CB_PARAMS,
    );
    expect(applyGovernorPersonality(DEFAULT_CB_PARAMS, { hawkishness: 0 })).toBe(
      DEFAULT_CB_PARAMS,
    );
  });

  it("archetypeBaseParams is the neutral default for every archetype (foundation)", () => {
    for (const a of [
      "default",
      "energyExporter",
      "emergingAgrarian",
      "financialHub",
      "diversifiedEmerging",
      "mfgHeavyweight",
    ]) {
      expect(archetypeBaseParams(a)).toBe(DEFAULT_CB_PARAMS);
    }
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

describe("governor generation", () => {
  it("every foreign nation starts with one neutral governor; home has none", () => {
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
      expect(g.personality).toEqual(NEUTRAL_PERSONALITY);
      expect(currentGovernor(peer)).toBe(g);
    }
  });

  it("initial governors are deterministic per seed and distinct per nation", () => {
    const a = createCalmInitialState(DEFAULT_CONFIG, mulberry32(99));
    const b = createCalmInitialState(DEFAULT_CONFIG, mulberry32(99));
    const namesA = a.peers.map((p) => p.governors[0]!.name);
    expect(namesA).toEqual(b.peers.map((p) => p.governors[0]!.name));
    // Distinct governor sub-streams per nation → not all the same name.
    expect(new Set(namesA).size).toBeGreaterThan(1);
  });

  it("generateGovernor is deterministic and neutral", () => {
    const g1 = generateGovernor(mulberry32(5), 260);
    const g2 = generateGovernor(mulberry32(5), 260);
    expect(g1).toEqual(g2);
    expect(g1.startWeek).toBe(260);
    expect(g1.termsServed).toBe(1);
    expect(g1.endWeek).toBeNull();
    expect(g1.personality).toEqual(NEUTRAL_PERSONALITY);
  });

  it("a neutral foreign nation runs the exact default CB brain", () => {
    const world = createCalmInitialState(DEFAULT_CONFIG, mulberry32(3));
    expect(effectiveCbParams(world.peers[0]!)).toBe(DEFAULT_CB_PARAMS);
    expect(effectiveCbParams(world)).toBe(DEFAULT_CB_PARAMS); // home → base, no governor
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
      constRng(0.0), // tiny draw → always under the reappointment probability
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
      constRng(0.999), // big draw → above the (clamped ≤0.95) probability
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
