# Forward Guidance — Modeling Gap & Improvement Options

> **Status:** the gap described here is still unfixed. None of the improvement options
> below (notably option A — suppressing mean reversion proportional to credibility ×
> remaining horizon) has been implemented. Line/symbol references may have drifted; verify
> against `src/sim/markets.ts` before relying on them. See `docs/ARCHITECTURE.md` for how
> guidance fits the wider model.
>
> **Superseded framing:** this gap is now understood as one face of the broader
> credibility/expectations over-anchoring problem. The fix lives in
> `docs/credibility-and-expectations-plan.md` (Phase FG folds in option A; Phase 3's
> `credCommitment` is the right credibility side for it). This doc remains the detailed
> analysis of the rate-channel mechanics.

## Current behavior (as of this writing)

Forward guidance in the game has the following effects:

1. **Expected short-rate path** (`markets.ts:expectedAvgShortRate`)
   When active, builds a "guided path" — linear from current rate to target over the horizon, flat at the target after. Markets blend this into expected short rates with weight = `credibility × forwardGuidanceWeightMultiplier`.

2. **Yield curve** — guided expected short rates feed `priceYieldCurve` and `longTermNominalRate`, so guidance can shift bond yields.

3. **Stress discount** on policy-rate moves in the same direction as guidance (70% reduction in the financial-stress pulse).

4. **Credibility** — +5 pp on a hit; up to −10 pp on a miss (scaled by miss size);
   plus a supersession penalty (full −10 pp) and a supersession stress pulse.

## Why guidance is essentially neutered at long horizons

After computing the guided baseline, `expectedAvgShortRate` applies **mean reversion toward neutral nominal**:

```ts
return (1 - reversionWeight) * baseline + reversionWeight * neutralNominal;
```

With `expectationsMeanReversionYears = 4`:

| Tenor | reversionWeight | weight on `baseline` (incl. guidance) |
|---|---|---|
| 3m | ~0.06 | 94% |
| 1y | ~0.22 | 78% |
| 2y | ~0.39 | 61% |
| 5y | ~0.71 | 29% |
| 10y | ~0.92 | **8%** |

So at the 10y point, **92% of the long rate is anchored to neutral regardless of guidance**. Guidance has only a marginal effect on long bond yields.

### Even worse at the ZLB

If guidance target == current rate (e.g., "0% in 4q" while at 0%), the guided path *is* the current rate throughout. So `baseline = current rate = 0` either way. Guidance changes literally nothing about the long rate when target equals current.

This is exactly the situation where real-world central banks lean on guidance most heavily (Japan 1990s–2010s, Fed 2008–2015) — and where this model offers the least benefit.

## The modeling gap

Real-world "Odyssean" forward guidance works by **un-anchoring the assumption that rates will mean-revert to neutral**.

A central bank saying "we'll keep rates at 0 even when the economy recovers" or "we will tolerate above-target inflation as the price of escaping deflation" tells markets to *expect a longer low-rate regime than the textbook mean-reversion would predict*. That mechanism doesn't exist in the model — `expectationsMeanReversionYears` is a fixed parameter, untouched by guidance.

Real-world transmission channels for this kind of guidance:
- **Long real rates fall** → asset prices recover → consumption and investment rise via wealth effect
- **Inflation expectations rise** → real rates fall further at any nominal rate → fights deflation
- **Risk-free yield curve shifts** — entire long end repriced

The model captures none of these decisively when guidance is most needed.

## Improvement options

### A. Suppress mean reversion proportionally to guidance presence

While guidance is active, reduce the reversion weight by `credibility × (remaining horizon / horizon)`. So a credible "0% in 8q" with 4q remaining cuts the mean-reversion pull roughly in half. Long rates actually fall, like real-world transmission.

**Implementation sketch** (`markets.ts:expectedAvgShortRate`):
```ts
let reversionWeight = 1 - Math.exp(-yearsAhead / config.expectationsMeanReversionYears);
if (s.guidance && !s.guidance.evaluated) {
  const remainingFraction = /* compute */;
  const guidanceSuppression = s.credibility * remainingFraction;
  reversionWeight *= (1 - guidanceSuppression * config.guidanceMeanReversionSuppression);
}
```

- **Pros:** directly fixes the structural issue. Cleanest implementation. Works across all tenors. Already-existing credibility/horizon machinery feeds in naturally.
- **Cons:** need to tune `guidanceMeanReversionSuppression`. Could make guidance very powerful — players might pin long rates with cheap guidance. Mitigation: existing miss penalty + supersession cost + stress discount already constrain misuse.

### B. Affect inflation expectations directly

> **Formula correction (2026-05):** the long anchor is `inflationExpected = w·target + (1−w)·realized`
> where `w = expectationsAnchorFloor + (1−expectationsAnchorFloor)·credibility` (`step.ts`, the
> inflation-expectations block — **not** the floor-less `credibility·target + (1−credibility)·inflation`
> form earlier drafts cited). The `expectationsAnchorFloor` is the load-bearing spiral guardrail;
> any option-B lift must be applied **on top of** the floored anchor and must never let the
> deflation-side weight fall below the floor. Since Phase 1 of
> `docs/credibility-and-expectations-plan.md`, the near-term expectation netted out for the
> *real* rate is a separate series (`inflationExpectedShort`); option B is really about lifting
> the **near-term** expectation (`credCommitment`), which is the right horizon for this channel.

Add a guidance term — credible "low rates for long" pulls near-term expected inflation UP toward
(or above) target, helping break deflation.

**Implementation sketch:** when guidance is active and target rate is significantly below neutral, pull the near-term expectation upward by `credCommitment × (neutralRate − targetRate) × someCoefficient`, capped so it cannot exceed what `credCommitment` was genuinely spent to earn.

- **Pros:** captures the "we'll let it run hot" channel. Direct attack on deflation expectations — exactly what's needed at the ZLB.
- **Cons:** more behavioral assumption baked in. Could be overdone — if guidance perfectly controls inflation expectations, it becomes a free magic wand. Tuning matters.

### C. Lengthen guidance horizon support in expected-rate path

Currently the guided path goes flat at target after `horizonMonths`. For long-duration guidance to matter for 10y bonds, you'd want guided rates to "linger" — perhaps slowly mean-reverting from target rather than snapping back to current.

- **Pros:** small change to the existing path-building logic. Makes longer-horizon guidance more impactful at long tenors.
- **Cons:** conceptually awkward — guidance promises specifically end at `horizonMonths`, lingering rates after that doesn't match the player's announced commitment.

### D. Combination of A + B

A handles the rate-channel transmission; B handles the expectations channel. Both are real-world mechanisms.

- **Pros:** most realistic. Captures both the "long rates fall" and "inflation expectations rise" sides of effective guidance.
- **Cons:** most tuning surface. More code. Harder to reason about player exploits.

## Recommendation

**Start with A.** Highest impact for cleanest code. Directly addresses the structural issue (mean reversion currently dominating everything at long horizons, making guidance only useful at short horizons where it matters less).

A few lines in `expectedAvgShortRate`. Adds one config knob (`guidanceMeanReversionSuppression`, perhaps default 0.7 — meaning maximum credibility + full horizon remaining suppresses 70% of the mean-reversion pull).

Reassess after playtesting whether B is also needed for the deflation-expectations channel. If A alone makes long rates respond to guidance enough to spark recoveries, B might be unnecessary complexity.

## Tradeoffs and exploit-risk

More powerful guidance means players can pin down long rates more decisively. Could be exploited (e.g., commit to 0% rates forever, get free stimulus indefinitely).

Existing constraints that limit this:
- **Miss penalty** (10 pp credibility) if you don't deliver on the guidance
- **Supersession penalty** (10 pp credibility + stress pulse) if you replace before evaluation
- **Stress discount** only applies for moves *in the direction of* guidance — backing away costs full stress
- **Long horizons are riskier** — more time for circumstances to force a deviation

These should be sufficient to discipline use, but worth watching during playtesting.
