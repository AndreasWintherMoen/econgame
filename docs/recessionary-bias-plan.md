# Plan: recessionary-bias realism refinements

**Status: Fix 1, Fix 2, and the warmup re-check are DONE (2026-05-31). The minor
bias-coupled items are still pending; the FX/trade re-tune is SUPERSEDED by the
multilateral-FX/trade rework (2026-06 — see the FX/trade section below).** Deferred originally from the
2026-05-31 general mechanics audit (Part 1; the standalone `audit-2026-05.md` has since been
removed — its findings now live in `docs/ARCHITECTURE.md` → "Known weak spots"). Read this before
touching the IS / stress / expectations machinery, the neutral-rate definition, or the warmup.

**What landed (see `src/sim/recessionary-bias.measure.test.ts` for the before/after harness):**
- **Fix 1** (`step.ts`): the IS curve nets the steady-state term-premium baseline out of the long
  leg, so neutral is consistent. No-shock hold at the neutral nominal rate now gives `|gap| ≈ 0`
  (was −0.9% of gap). Asserted in `step.test.ts`.
- **Fix 2** (`step.ts` + `config.ts`): `fiscalStabilizerStrength` (0.07), `expectationsAnchorFloor`
  (0.45), and a `softClamp` on the stress→spread loop. Worst-case passive spiral: −38% → ~−18%
  gap, with the disinflation lever intact (a +6 pp hike still disinflates + decays credibility).
- **Warmup** (`founder.ts`, extracted from the store; `founder.test.ts`): mean inherited gap
  −3.3% → −0.3%, 26% → 46% positive, deflation → on-target inflation, worst −37% → bounded
  (post-fix figures; since drifted to ~−0.7% / ~35% positive as the households work landed,
  2026-06-01 — still inside the sanity bar). The
  founder was ALSO retuned (smoothing 0.85→0.70, deadband 50→25 bp) because it was otherwise too
  sticky to ever leave the 2.5% start — ~70% of warmups froze the rate flat for the whole decade.

The detailed plan for each, plus the kept-by-design notes and the still-pending work, follows.

## What this is (and isn't) — read first

This was originally framed as a pervasive "the economy drifts into recession on its own" doom
loop. **That framing was wrong** and a review corrected it. The reality:

- A **fixed/passive** policy rate is *not* self-stabilizing (Taylor principle) — a passive
  central bank in a downturn correctly slides toward trouble. That is a **feature**, not a bug,
  and it's what makes active policy and credibility matter.
- Under **active** management (an engaged player tuning the rate to the charts) the economy sits
  at potential — stable ~2% CPI / ~5% unemployment, knocked around by events. That is the normal,
  intended experience and it already works.
- The alarming aggregate stats (≈ −2.1% mean gap, ~80% recession, −38% tails) are **passive-policy
  stress tests**, not how the game is played.

Decomposition (deterministic = no shocks/events; multi-seed = passive hold, 30 seeds × 15y):

```
Pure structural drift (no shocks/events), hold game-start rate:  gap −0.49%  inf 1.85%  U 4.7%
                                          hold ~50 bp lower:      gap +0.11%  inf 1.98%  U 4.5%
Passive hold, events ON:   mean gap −3.70%   inf −1.23%   80% recession   30% deep
Passive hold, events OFF:  mean gap −0.55%   inf  1.83%   40% recession    0% deep
```

So: the structural tilt is tiny and trivially offset; **events are the bulk of it** and are kept
by design; and a fixed rate goes wherever shocks push it. This plan therefore targets **two**
real refinements plus the warmup, and explicitly **keeps** two behaviors.

## Fix 1 — make "neutral" consistent with the rate the IS curve uses ✅ DONE

`step.ts:280-295`. The IS curve consumes a **blended** real rate (`blendedReal = 0.4·shortReal +
0.6·longReal`, `isLongRateWeight = 0.6`), but the real-rate gap is `effectiveRealRate −
config.neutralRealRate`, where `neutralRealRate` (0.0098) is a **short-rate** r\*. The long leg
carries an ~80 bp term premium (`termPremium(120) ≈ termPremiumPerYear·10`), so at the labeled
neutral nominal rate the blended real rate is ~+30–48 bp above the benchmark — the dial reads
"neutral" while policy is mildly tight. (This is now moot for the home/peer split: since the
foreign-nations rework, peers and home share one neutral/IS path in `stepCountry` — `peerStep.ts`
is FX/trade only. Fix 1 below applies uniformly.)

**Fix:** subtract the steady-state (neutral-balance-sheet) term-premium contribution from
`longReal` before blending, computed from config (`termPremiumPerYear·10`), so the IS curve's
neutral equals `neutralRealRate` when policy is at the neutral nominal rate and markets are calm.
**Don't** just lower the founder's Taylor target — that hides the same wedge from the player. Add
a `step.test` asserting a long no-shock hold (shocks + events off) keeps `|gap| < ~0.2%`.

## Fix 2 — add gentle non-monetary cushioning / a floor ✅ DONE

`step.ts:331-336` (IS), `292-295` (stress→spread), `365-368` (stress), `479-486` (expectations).
Real economies have policy-*independent* stabilizers the model entirely lacks: **automatic
fiscal stabilizers** (taxes fall / transfers rise in a slump — the big one), **pent-up demand /
balance-sheet repair**, a **falling natural rate** in a prolonged slump, and **FX relief**. Their
absence causes the two genuine problems:

- Downturns have **no realistic floor**, so the passivity deflation spiral runs to implausible
  extremes (−38% gap, −40% deflation — beyond Great-Depression scale of ~−25% / ~−10%/yr).
- Tiny **standing** nudges (the neutral wedge, the net-negative event flow) **accumulate** into
  permanent gaps instead of being absorbed, because the only restoring forces are the gap's slow
  AR(1) decay and the rate channel.

**Fix:** add a **gentle, partial** cushion — automatic fiscal stabilizers are the most realistic
single addition (a small demand contribution proportional to the negative gap / rising
unemployment, representing transfers + lost tax drag). Optionally also: `softClamp` the
`stressSpread` so the stress→rate loop saturates, and keep a small residual anchor on inflation
expectations so they don't fully de-anchor at credibility 0. **Critical constraint:** this must
*cushion*, not *cure* — a downturn should still hurt and still require the player to act. Do
**not** add a strong "return to potential" term: that would make passivity safe and gut the game.
Target: a downturn finds a plausible floor and hump-shapes a partial recovery; a 0.05%/quarter
standing nudge no longer compounds into a permanent recession.

This fix also self-limits Fix-4-territory: with a floor, the deflation spiral bottoms at "severe
depression" instead of cartoon numbers, so no separate spiral cap is needed.

**As-built note (what calibration actually showed).** The fiscal cushion *alone* can NOT cap the
spiral. The deflation→real-rate→deflation loop is *near-unstable*, so a gentle linear cushion gets
tipped to the −38% soft-clamp asymptote by a bad-enough event sequence (visible only at high seed
counts — a 40-seed sweep hides it; 1000 seeds exposes it). The **`expectationsAnchorFloor` is the
real spiral cap**: it only bites at low credibility — exactly the spiral regime — so it caps the
real-rate runaway *without* touching a high-credibility disinflation. The two levers must be
balanced against each other, not just made "gentle": too strong a cushion neuters the deliberate-
disinflation lever (a rate hike stops disinflating — gut-check it against the
`credibility decays…` test and a +6 pp hold), while the anti-spiral job falls to the anchor.
Shipped defaults: `fiscalStabilizerStrength 0.07`, `expectationsAnchorFloor 0.45` — worst-case
passive spiral ~−18% gap / ~−23% deflation, disinflation lever intact.

## Warmup auto-pilot ✅ DONE *(player-facing follow-on of Fixes 1 & 2)*

`store.ts:264-300`. The 10-year warmup runs a mechanical founder Taylor rule against the
mislabeled neutral with no cushioning, so it can hand the player a too-soft (occasionally awful)
starting economy. Fixes 1 and 2 should largely cure this — re-run the warmup distribution
afterward and confirm the player's mean starting gap is near 0 with a roughly symmetric spread
(add a warmup sanity assertion). The founder rule is also fairly laggy (heavy smoothing + a 50 bp
deadband); retune only if the distribution is still skewed after Fixes 1 & 2.

**As-built note.** The founder rule was MOVED to `src/sim/founder.ts` (out of the store) so the
warmup is testable, and the distribution check + sanity assertion live in `founder.test.ts`. The
founder also needed the retune after all — not because the *gap* distribution was skewed (it
wasn't), but because the rule was so sticky (0.85 smoothing × 50 bp deadband ⇒ needs the Taylor
target ~330 bp away to move) that ~70% of warmups left the policy rate **frozen at the 2.5% start
for the entire decade** — never converging to the true ~3% neutral and never reacting to shocks,
which reads as "the founder did nothing." Loosened to **0.70 smoothing / 25 bp deadband**: the
rate now walks to neutral and adjusts ~once every 3–4 quarters, gradual but alive, with the gap
distribution still centred (mean ~−0.3%, ~46% positive at the time; ~−0.7% / ~35% as of
2026-06-01 post-households, still bounded). Lesson: check the founder
*behaviour* (does the rate actually move and sit at neutral?), not just the outcome distribution.

**Future (not this pass):** difficulty presets (easy/medium/hard) that *deliberately* bias the
inherited starting economy. A rough inheritance you must dig out of is good gameplay, so the goal
is to make the starting difficulty a **choice**, not to flatten it. Once the warmup is
parameterized this is a cheap add.

## Kept by design (do NOT "fix")

- **Net-negative event catalog** (`events.ts`). A crisis-prone, demand-deficient world the chair
  leans against is legitimate design (secular-stagnation flavor). Keep the skew; the player is
  *meant* to fight events with policy. (Do not rebalance toward neutral.)
- **Deflation spiral under passive policy.** Real macro — a hands-off bank in a deflation should
  spiral. It's what makes credibility and active easing matter. Fix 2 only caps its *magnitude*,
  it does not remove it.

## FX / trade channel (deferred here from the 2026-05 pass — re-tune jointly)

> **⚠️ SUPERSEDED (2026-06).** This section predates the **multilateral-FX/trade rework** and the
> **foreign-nations rework**. `peerStep.ts` is now ~120 lines and the identifiers referenced below
> (`prevFxIndex`, `homeFxShock`, the `peerStep.ts:332-358`/`351-354` line refs) no longer exist —
> trade is now `computeNationTrade` (multilateral, frozen prev-frame), which is also what now
> produces each nation's `fxIndex` (still a live per-country field, just no longer the memoryless
> rebuild the text below assumes). **Do NOT apply the
> "drop the ×DT" recommendation:** the as-built deliberately keeps the per-quarter→weekly `×DT`
> scaling. Kept for historical context only.

Two FX/trade findings strengthen a *gap* input and want re-calibration alongside the above:
- **Trade channel ~13× too weak** (`peerStep.ts:351-354`): `netExportsContribution` is
  `×DT`-scaled but added to the freshly-rebuilt aggregate gap (which doesn't accumulate). Drop the
  `×DT` on both terms (the elasticities are contemporaneous *level* relationships per
  `config.ts:107-110`) and fix the header comment.
- **Home FX shocks have no persistence** (`step.ts:247-266`, `peerStep.ts:332-358`): `fxIndex` is
  rebuilt memorylessly each tick (`void prevFxIndex`), so the crisis safe-haven multiplier and FX
  intervention revert within a week (and the crisis multiplier never reaches the gap at all). Add
  an AR(1) `homeFxShock` state nudged by both and decaying over several quarters; route it into
  `netExportsContribution`. Drop the dead `prevFxIndex`.

## Related but separate: peer (foreign-nation) volatility

> **⚠️ SUPERSEDED (2026-06).** Peers are no longer a "stub": the **foreign-nations rework** made them
> full home-parity economies (real sectors / household tiers / markets / governors via `stepCountry`,
> with per-nation signed `commodityExposure`). The "one aggregate inflation/output equation" framing
> below is historical; peer histories are now structural. The `commoditySensitivity` insulation
> asymmetry (last bullet) is resolved — every nation feels its own commodity exposure.

The wild peer swings (e.g. −10% → +20% inflation over a few years) are mostly the **known
foreign-nations stub**, not this: each peer is one aggregate inflation/output equation with big
supply/commodity shock loadings, a wide soft clamp, and a heavily-smoothed/laggy Taylor rule that
overshoots-and-reverses. Fix 2's cushioning, if applied to peers too, would calm them *somewhat*,
but the real cure is the planned **foreign-nations rework** (giving peers real structure). Don't
expect this work to fully fix peer histories.

## Minor, bias-coupled items to fold in (they nudge the mean/tail — don't patch piecemeal)

- `tierGapContribution` small steady-state negative bias — benchmark consumption growth against
  its *own* steady-state growth (`households.ts:179-261`).
- Aggregate `commonDemandLoading` averages 0.78 not 1.0 — normalize or recalibrate
  `demandShockSigma` (`sectors.ts:26`, `step.ts:334`).
- Demand/supply innovations use `noiseSigmaWeekly` instead of `arSigmaWeekly` for states that are
  persistent — switch (single-digit % vol bump) (`step.ts:186-191`).
- Home insulation from the global commodity shock — add a per-sector
  `commoditySensitivity·commodityShock·DT` term to home inflation, or document the asymmetry.

## Validation

Targets after the work (scenario harness + a short headless dump):
- Long no-shock deterministic hold at neutral: `|gap| < ~0.2%`, inflation ≈ target.
- **Active** Taylor policy across seeds: mean gap ≈ 0, recessions roughly one per 6–10y. (Passive
  policy is *allowed* to stay negative — that's the intended Taylor-principle behavior; do not
  tune passive policy to look stable.)
- A passive deflation still spirals, but bottoms at a plausible floor (not −38%).
- Warmup distribution: player's mean starting gap near 0, roughly symmetric spread.
- Existing relationships still hold (rate hike → lagged negative gap; QE compresses long > short).

## Suggested sequence

1. Fix 1 (neutral-rate consistency) + its no-shock test. Re-measure.
2. Fix 2 (cushioning floor; expectations-anchor floor; optional stress saturation). Re-measure the
   deterministic drift, the passive spiral floor, and an active-policy run.
3. Re-validate the warmup distribution; retune the founder rule only if still skewed.
4. Fold in the minor bias-coupled items; re-measure.
5. (Optional, separate) the FX/trade re-tune.
6. Update ARCHITECTURE's known-weak-spots to reflect the result (the standalone
   `audit-2026-05.md` has been removed).
