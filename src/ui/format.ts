// Shared number formatters and trailing-year-growth helpers for the UI. These
// were previously duplicated (with subtly different sign glyphs and default
// precisions) across the dashboard tabs; centralised here so every chart and
// table renders the same way.

import { WEEKS_PER_YEAR } from "../sim/time";

/** Fraction → percent, e.g. 0.0123 → "1.23%". */
export function pct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}

/** Fraction → sign-prefixed percent, using the Unicode minus (U+2212) for
 * negatives and "+" for non-negatives, e.g. "+1.20%" / "−1.20%". */
export function signedPct(v: number, d = 2): string {
  const sign = v >= 0 ? "+" : "−";
  return `${sign}${Math.abs(v * 100).toFixed(d)}%`;
}

/** Fraction → sign-prefixed percentage-points, same Unicode-minus convention,
 * suffixed " pp", e.g. "+1.20 pp" / "−1.20 pp". */
export function pp(v: number, d = 2): string {
  const sign = v >= 0 ? "+" : "−";
  return `${sign}${Math.abs(v * 100).toFixed(d)} pp`;
}

/** Shared stress-bucket thresholds. A stress index below ELEVATED reads "calm",
 * below HOT reads "elevated", otherwise "hot". Hoisted here so the Households,
 * Sectors, and Markets tabs (and any chart reference lines) all bucket the same
 * way instead of re-hardcoding 0.3 / 0.7 each. */
export const STRESS_ELEVATED = 0.3;
export const STRESS_HOT = 0.7;

/** Map a 0..1+ stress index to its label. */
export function stressBucket(stress: number): "calm" | "elevated" | "hot" {
  if (stress < STRESS_ELEVATED) return "calm";
  if (stress < STRESS_HOT) return "elevated";
  return "hot";
}

/** Background tint for a 0..1 stress value: green when calm, red when hot, with
 * opacity ramping with severity. */
export function stressColor(stress: number): string {
  // 0 = green, 1 = red
  const t = Math.max(0, Math.min(1, stress));
  if (t < 0.5) {
    const k = t / 0.5;
    return `rgba(126, 231, 135, ${0.15 + 0.25 * (1 - k)})`;
  }
  const k = (t - 0.5) / 0.5;
  return `rgba(255, 123, 114, ${0.15 + 0.45 * k})`;
}

/** Trailing 1y growth of a picked value: compares the last element to the one
 * WEEKS_PER_YEAR ago via O(1) indexing. Returns null if history is too short
 * or the past value is non-positive (can't form a growth ratio). Runs always
 * have ≥10y of pre-game history, so the lookback is normally available. */
export function trailingYoY<T>(
  history: readonly T[],
  pick: (s: T) => number,
): number | null {
  return trailingYoYAt(history, history.length - 1, pick);
}

/** Same as `trailingYoY` but at an arbitrary index into `history` (for windowed
 * series): compares `history[index]` to `history[index - WEEKS_PER_YEAR]`.
 * Returns null if the lookback falls before the start (index < WEEKS_PER_YEAR)
 * or the past value is non-positive. */
export function trailingYoYAt<T>(
  history: readonly T[],
  index: number,
  pick: (s: T) => number,
): number | null {
  if (index < WEEKS_PER_YEAR) return null;
  const cur = history[index];
  const past = history[index - WEEKS_PER_YEAR];
  if (cur === undefined || past === undefined) return null;
  const pastVal = pick(past);
  if (pastVal <= 0) return null;
  return pick(cur) / pastVal - 1;
}
