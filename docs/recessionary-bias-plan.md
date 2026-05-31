# Plan: fix the systematic recessionary/deflationary bias

**Status: planned, not yet implemented.** Deferred from the 2026-05-31 audit
(`docs/audit-2026-05.md`, Part 1) because it changes the core feel of the sim and needs
deliberate, harness-validated calibration. Read this before touching the IS/stress/expectations
machinery. Analogous in spirit to `docs/forward-guidance-modeling.md`.

## The symptom

The economy drifts into recession on its own. Under a neutral hold: mean output gap ≈ −2.1%,
mean inflation ≈ 0.64% (target 2%), ~80% of seeds in recession, −38% worst-case gap. **Even an
aggressive Taylor rule leaves ≈ −1.4% mean gap and ~70% recession frequency** — so the bias is
structural, not just the cost of passive policy. The intended feel (CLAUDE.md / ARCHITECTURE.md)
is "hover near potential under sensible policy; ~1 mild recession every 6–10 years with high
variance." Verify all numbers below with the scenario harness
(`npx vitest run src/sim/scenarios.test.ts --reporter=verbose`) before and after.

## Root causes (each confirmed in code; each independently moves the mean gap)

### 1. The "neutral" rate is measured with the wrong ruler  ← *do this first; cleanest, biggest structural win*

`step.ts:280-295`. The IS curve consumes a **blended** real rate
(`blendedReal = 0.4·shortReal + 0.6·longReal`, `isLongRateWeight = 0.6`), but the real-rate gap
is `effectiveRealRate − config.neutralRealRate`, where `neutralRealRate` (0.0098) is a
**short-rate** r\*. The long leg carries an ~80 bp term premium (`termPremium(120) =
termPremiumPerYear·10 = 0.008`, `markets.ts:80`). So at the neutral nominal rate
(`neutralRealRate + target`), with expectations at target:

```
shortReal = 0.0098                       (== neutral, good)
longReal  = 0.0098 + 0.008 = 0.0178
blended   = 0.4·0.0098 + 0.6·0.0178 = 0.0146
realRateGap = 0.0146 − 0.0098 = +0.0048   →  ~+48 bp permanently restrictive
```

Note peers already do this consistently (they judge neutrality against the short real rate they
actually use, `peerStep.ts:75-76`); only the home model is internally inconsistent.

**Fix (preferred):** subtract the steady-state (neutral-balance-sheet) term-premium contribution
from `longReal` before blending, so the IS curve's neutral equals `neutralRealRate` at the
neutral nominal rate. Compute the subtracted premium from config (`termPremiumPerYear·10` at the
120-month tenor) so it tracks config, not a hardcoded constant. **Do not** just lower the founder
Taylor target — that hides the same wedge from the player during normal play. Add a `step.test`
asserting a long no-shock hold (shocks + events off) keeps `|gap| < ~0.2%`.

While here: `termPremiumBaseline` (config) is dead and its "50 bp" comment misstates the live
80 bp — reconcile so the wedge size is intentional, not accidental. (The dead knob itself is
removed in the 2026-05-31 pass; just make sure the premium magnitude is deliberate.)

### 2. The event catalog is net-contractionary in expectation

`events.ts:122-748`, transmitted via `step.ts:186-191`. Probability-weighting every
template/tier by frequency/duration/severity/home-application: E[standing demand] ≈ −0.0009/q,
E[standing supply] ≈ +0.001/q (cost-push), and E[credibility delta] ≈ −0.0019/event. The
negative-demand events (bank failures, pandemics, bubble pops, disasters, wars, sovereign
crises) vastly outweigh the two positive templates (fiscal stimulus, productivity boom).
Turning events off empirically moved the 50-seed mean gap from −2.64% to −0.28%.

**Fix:** rebalance so probability-weighted standing demand ≈ 0 — **keep the fat negative tail**
(crises genuinely are sharper than booms; the target is mean ≈ 0, not equal good/bad counts).
Options: add/strengthen positive-demand templates (booms, immigration/labour-supply surges,
trade booms) and/or scale down the negative-tail frequency/magnitude. Do the same for supply and
the net-negative credibility skew. **Add a regression test** that sums the probability-weighted
demand/supply/credibility integrals over `EVENT_TEMPLATES` and asserts `|E|` below a small
threshold — a pure-catalog fix is fragile, any future event can silently re-introduce drift.

### 3. Asymmetric, one-sided feedback loops

`step.ts:292-295, 365-368, 479-486`. Two loops only ever push down:
- **Stress:** sector stress is `max(0, −gap)·12 + …` (rises only in downturns) and
  `financialStress` is floored at 0; `stressSpread = financialStressToSpread · prev.financialStress`
  only *adds* to the effective real rate. No symmetric boom-side offset.
- **Expectations:** `inflationExpected = credibility·target + (1−credibility)·realized`. A deep
  slump drives `targetCred → 0` (`1 − 15·deviation`), so credibility locks at 0, expectations
  fully de-anchor to realized (negative) inflation, and the real rate blows out at a fixed nominal
  rate — a Fisher/debt-deflation spiral with stable absorbing states near gap −39%, inflation −40%.

**Fix (priority order — the expectations anchor is the dominant lever per toggle evidence,
−19.5% vs −38% worst tail):**
(a) keep a **residual anchor floor** on expectations so they never fully de-anchor — e.g. use
`max(expectationsAnchorFloor, credibility)` (floor ~0.1–0.15) for the target-weight term in
`step.ts:483`; this alone breaks the mutual lock.
(b) **saturate** `stressSpread` with `softClamp` (it's linear/unbounded today) so the stress→rate
channel can't run away — matches the clamp.ts house style.
(c) optionally a tighter/asymmetric deflation floor on inflation (least valuable — treats the
symptom; do last or skip).

### Unifying issue: no error-correction to potential

`step.ts:331-336`. The sector gap is a pure AR(1) in the gap forced by the lagged real-rate gap,
with no separate pull toward 0. So any *standing* wedge/flow becomes a *permanent* offset
(≈ forcing ÷ (1−ρ)), and a permanent rate hike produces an ever-deepening gap with no
hump-shaped recovery.

**Fix (optional, do only if 1–3 don't get the mean to ~0):** add a small partial
error-correction term pulling the gap toward 0 independent of the rate gap (supply-side
adjustment / fiscal stabilizers), or let the effective neutral real rate slowly adjust toward the
prevailing rate (endogenous r\*). Either yields a hump-shaped impulse response and stops small
wedges from accumulating. Prefer fixing roots 1–3 first; this is the backstop.

## FX / trade channel (deferred here from the 2026-05 pass — re-tune jointly)

Two FX/trade findings were deliberately deferred to this work because they strengthen a *gap*
input and need re-calibration, not a piecemeal patch:
- **Trade channel ~13× too weak** (`peerStep.ts:351-354`): `netExportsContribution` is `×DT`-scaled
  but added to the freshly-rebuilt aggregate gap (which doesn't accumulate), so it transmits at
  ~1/13 strength. Drop the `×DT` on both terms (the elasticities are contemporaneous *level*
  relationships per `config.ts:107-110`) and fix the header comment at `peerStep.ts:329-331`.
- **Home FX shocks have no persistence** (`step.ts:247-266`, `peerStep.ts:332-358`): `fxIndex` is
  rebuilt memorylessly each tick (`void prevFxIndex`), so the crisis safe-haven multiplier and FX
  intervention revert within a week (and the crisis multiplier never even reaches the gap — it's
  applied to the stored index *after* net exports are computed). Add an AR(1) `homeFxShock` state
  (mirroring `tpShock`/`commodityShock`) that the event multiplier and intervention nudge and that
  decays over several quarters; route it into `netExportsContribution`. Drop the dead `prevFxIndex`
  param.

Both visibly increase gap volatility once un-throttled, so re-eyeball the harness tails after.

## Bias-coupled minor findings to fold in (don't patch piecemeal — they move the mean/tail)

- `tierGapContribution` small steady-state negative bias — benchmark consumption growth against
  its *own* steady-state growth (`households.ts:179-261`).
- Aggregate `commonDemandLoading` averages 0.78 not 1.0 — normalize, or recalibrate
  `demandShockSigma` accordingly (`sectors.ts:26`, `step.ts:334`).
- Demand/supply innovations use `noiseSigmaWeekly` instead of `arSigmaWeekly` for states that are
  actually persistent — switch (single-digit % vol bump) (`step.ts:186-191`, sector loop).
- Sector leverage has no bust-side deleveraging channel — add a write-down term keyed to the
  default rate / deep-negative gap the model already computes (`step.ts:348-357`); reuses the
  double-trigger machinery, don't double-count the existing leverage→stress→spread damping.
- Home insulation from the global commodity shock — add a per-sector
  `commoditySensitivity·commodityShock·DT` term to home inflation (energy/agri-weighted),
  mirroring peers, **or** document the asymmetry if intentional (`step.ts:212-243`).

## Validation

Targets to hit after the fix (scenario harness + a short headless dump):
- Long no-shock deterministic hold: `|mean gap| < ~0.2%`, inflation ≈ target.
- 50-seed neutral hold: mean gap ≈ 0 (not −2%), recession frequency consistent with ~1 per
  6–10y, worst-case tail in the single-to-low-double-digit % range (not −38%).
- Standard/aggressive Taylor: mean gap ≈ 0, materially fewer recessions than passive.
- Re-run the warmup distribution: player's mean starting gap ≈ 0 with a roughly symmetric spread
  (add a warmup sanity assertion).
- Existing relationships still hold (rate hike → lagged negative gap; QE compresses long > short).

## Suggested sequence

1. Root cause 1 (neutral-rate consistency) + its no-shock test. Re-measure.
2. Root cause 3a (expectations anchor floor) + 3b (stress saturation). Re-measure the tail.
3. Root cause 2 (event rebalance) + the expectation-neutrality test. Re-measure the mean.
4. Fold in the bias-coupled minors; re-measure.
5. Only if the mean still isn't ~0: add the IS error-correction term (unifying fix).
6. Re-tune as a whole; update ARCHITECTURE.md's calibration section and remove the bias from its
   known-weak-spots list.
