import type { RNG } from "./rng";

export function sampleNormal(rng: RNG, mean: number, sd: number): number {
  // Always consume exactly two draws — even when sd === 0 — so the position of
  // the single shared RNG stream is invariant to which noise terms happen to be
  // zeroed. (Test configs zero some sigmas; without this, flipping one sigma to 0
  // would silently shift every downstream draw and re-randomise the whole run.)
  let u1 = rng.next();
  const u2 = rng.next();
  if (sd === 0) return mean;
  if (u1 === 0) u1 = 1e-9;
  const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + sd * z0;
}
