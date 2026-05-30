/** Smooth limiters that replace hard `Math.min`/`Math.max` clamps. They keep
 * the model behaviour transparent at normal values and smoothly approach the
 * limits at extremes — which avoids the visually-confusing "flat lines" that
 * hard clamps produce on charts when an economy hits an absorbing state. */

/**
 * Soft symmetric clamp. Linear (transparent) for |x| ≤ soft, then smoothly
 * approaches ±hard via tanh as |x| grows.
 *
 *   |x|       output
 *   ≤ soft    x  (no effect)
 *   = (soft + hard)/2   ≈ soft + 0.46 × (hard − soft)
 *   = hard    ≈ soft + 0.76 × (hard − soft)
 *   → ∞       → ±hard (asymptote)
 *
 * C¹-smooth across the soft boundary (derivative is 1 on both sides).
 */
export function softClamp(x: number, soft: number, hard: number): number {
  const overshoot = hard - soft;
  if (overshoot <= 0) {
    // Degenerate / hard clamp behaviour — fall back to symmetric clip.
    return Math.max(-soft, Math.min(soft, x));
  }
  if (x > soft) {
    return soft + overshoot * Math.tanh((x - soft) / overshoot);
  }
  if (x < -soft) {
    return -soft - overshoot * Math.tanh((-x - soft) / overshoot);
  }
  return x;
}

/**
 * Soft floor: asymptotes from above to a minimum value. Transparent (≈ x) for
 * x well above the floor, smoothly bends to the floor as x decreases. Uses
 * shifted softplus.
 *
 *   x >> floor:   result ≈ x
 *   x = floor:    result ≈ floor + 0.69 × scale
 *   x << floor:   result → floor (asymptote, never crosses)
 *
 * Scale controls how sharply the bend happens — smaller scale = more abrupt
 * transition (closer to a hard clamp), larger = smoother but more visible
 * distortion at moderate values.
 */
export function softFloor(x: number, floor: number, scale: number): number {
  if (scale <= 0) return Math.max(floor, x);
  // Numerically-stable softplus: avoid overflow when (x - floor)/scale is large.
  const arg = (x - floor) / scale;
  const softplus = arg > 30 ? arg : Math.log1p(Math.exp(arg));
  return floor + scale * softplus;
}
