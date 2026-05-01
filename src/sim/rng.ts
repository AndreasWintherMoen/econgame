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
