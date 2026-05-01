import type { RNG } from "./rng";

export function sampleNormal(rng: RNG, mean: number, sd: number): number {
  if (sd === 0) return mean;
  let u1 = rng.next();
  if (u1 === 0) u1 = 1e-9;
  const u2 = rng.next();
  const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + sd * z0;
}
