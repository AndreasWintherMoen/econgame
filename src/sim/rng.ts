export interface RNG {
  next(): number;
  getState(): number;
  setState(s: number): void;
}

export function mulberry32(seed: number): RNG {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState() {
      return a;
    },
    setState(s: number) {
      a = s >>> 0;
    },
  };
}

/** Draw one full 32-bit entropy value from a stream (its raw mulberry32 output,
 * un-normalised). One such draw per tick is the seed source for the per-country
 * sub-streams (see subStream). */
export function nextU32(rng: RNG): number {
  return Math.floor(rng.next() * 0x1_0000_0000) >>> 0;
}

/** 32-bit integer avalanche (a splitmix32-style finalizer). Combines a per-tick
 * entropy value with a per-stream salt so sub-streams derived from the SAME
 * entropy but DIFFERENT salts are mutually independent — the avalanche
 * decorrelates the salts. */
export function mix32(a: number, b: number): number {
  let h = (a + 0x9e3779b9 + Math.imul(b, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Stable FNV-1a 32-bit hash of a string — salts a per-country sub-stream by the
 * country's id, so its randomness is independent of array position and of how
 * many nations exist (adding/reordering nations never shifts another's stream). */
export function hashStringToU32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return h >>> 0;
}

/** Derive an independent PRNG sub-stream from a per-tick entropy value and a
 * stream salt (typically hashStringToU32(countryId)). Different salts → mutually
 * independent streams; the same (entropy, salt) → the same stream. */
export function subStream(entropy: number, salt: number): RNG {
  return mulberry32(mix32(entropy, salt));
}
