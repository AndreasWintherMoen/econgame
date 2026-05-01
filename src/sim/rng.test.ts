import { describe, it, expect } from "vitest";
import { mulberry32 } from "./rng";

describe("mulberry32", () => {
  it("produces deterministic output for a given seed", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const samplesA = Array.from({ length: 10 }, () => a.next());
    const samplesB = Array.from({ length: 10 }, () => b.next());
    expect(samplesA).toEqual(samplesB);
  });

  it("produces different output for different seeds", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect(a.next()).not.toEqual(b.next());
  });

  it("stays in [0, 1)", () => {
    const r = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("state can be checkpointed and restored to reproduce sequences", () => {
    const r = mulberry32(99);
    for (let i = 0; i < 7; i++) r.next();
    const snapshot = r.getState();
    const a1 = r.next();
    const a2 = r.next();

    r.setState(snapshot);
    expect(r.next()).toEqual(a1);
    expect(r.next()).toEqual(a2);
  });
});
