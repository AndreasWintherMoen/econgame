# Credibility & Expectations — Reconception & Plan

> **Status:** unimplemented plan. Written 2026-05. The trigger was a play-session
> observation (below); the scope grew into a rethink of what *credibility* is in this
> sim. Line/symbol refs are current as of writing — verify against `src/sim/step.ts`,
> `markets.ts`, and `config.ts` before relying on them. Read `docs/recessionary-bias-plan.md`
> first: the deflation-spiral stability constraint is a **hard guardrail** on everything here.
> This doc also subsumes `docs/forward-guidance-modeling.md` — that gap is the same root cause.

---

## 1. The trigger

On the Policy Rate chart, the real (ex-ante) line sits a near-constant ~2 pp below the
nominal FFR — it varies only ~1.94–2.00 pp even across a pandemic recession that drove
*realized* inflation briefly negative. The chart math is correct: it plots
`policyRate − inflationExpected`, so the gap **is** expected inflation. The real finding is
that **expected inflation barely moves**, because it is pinned to target by credibility.

That's directionally right (anchored expectations are a core value of the sim) but
**too strong**: even a perfectly credible central bank should see its *near-term* real rate
swing materially during a sharp inflation shock. The gap shouldn't be this rigid.

## 2. How credibility & expectations work today

Credibility is a single scalar `credibility ∈ [0,1]` (`types.ts:58`). Its full footprint:

**Law of motion** (`step.ts:553-588`): partial-adjustment each tick toward
`targetCred = max(0, 1 − credibilityDeviationScale·|inflation − target|)` — an *instantaneous*
function of the current deviation — at speed `credibilityAdjustSpeed + credibilityDecayDeviationCoef·deviation`,
× the chair's `credibilityDecayMultiplier`. Plus one-shot deltas from guidance hits/misses,
supersession, and events.

**Consumers:**

| # | Site | Effect of higher credibility |
|---|---|---|
| 1 | `step.ts:541-543` — expectations anchor | `targetAnchorWeight = anchorFloor + (1−anchorFloor)·cred`; `inflationExpected = w·target + (1−w)·realized`. **This is the rigidity in §1.** |
| 2 | `step.ts:336-338` — Phillips α | `alphaPi = pcExpectationsBase + pcExpectationsCredibilityWeight·cred`; more weight on (already-anchored) expectations vs. lagged inflation. **Double-anchors** the Phillips curve. |
| 3 | `markets.ts:63-67` — guidance pricing | guided rate path blended into expected short rates with weight `cred·forwardGuidanceWeightMultiplier`. |
| 4 | `chairmen.ts` — reappointment | final-tenure credibility moves the reappointment probability. |
| 5 | `peerStep.ts` — peers | peers carry their own credibility analog (thin). |

And `inflationExpected` itself (consumer #1's output) is consumed by: the displayed real
rate and the IS curve's `shortReal`/`longReal` (`step.ts:294,308`), the Phillips curve
(`step.ts:392`), equity/long-bond pricing (`markets.ts`), and peers.

## 3. Diagnosis

Two structural simplifications, one root:

- **One expectation, one horizon.** `inflationExpected` is calibrated as the *long-run
  anchor* (credibility-weighted to target) but is *also* what we subtract to get the
  **near-term** real policy rate. Credibility anchors where inflation will *settle*
  (5–10y); it does **not** mean agents deny that inflation is ~0% *right now*. Near-term
  (~1y) expectations track the cycle even under full credibility. Collapsing both horizons
  into one variable, tuned for the long end, is why the near-term real rate can't breathe.

- **Credibility is a blend weight, nothing more.** It's a single dial controlling "how much
  do people believe the 2% number." Real credibility is richer: it's two-sided, it's a
  reputation *stock* not an instantaneous reading, it's asymmetric (hard to build, easy to
  lose), and it should be *legible* in market prices. The forward-guidance gap
  (`forward-guidance-modeling.md`) is the same dial failing on the deflation side: credible
  *words* can't move expectations because the only expectations channel is mechanical
  mean-reversion to neutral.

## 4. What credibility *should* be (the reconception)

**Thesis: credibility is the weight on forward-looking (model-consistent) vs.
backward-looking (adaptive) expectations — and it is two-sided.**

That single idea regenerates everything we want:

1. **Horizon falls out for free.** A forward-looking agent who trusts the bank still sees
   current low inflation and a *gradual* return to target — so near-term expectations move
   with the cycle while the long-run anchor stays pinned. The §1 bug disappears without a
   special case. A backward-looking (low-credibility) agent extrapolates recent inflation at
   *all* horizons — which is exactly the de-anchoring the spiral work guards against.

2. **Two-sided credibility.** Split the scalar into two reputations that can diverge:
   - **`credInflation`** — "will they really tighten to kill inflation?" Governs the high-inflation
     regime and the sacrifice ratio.
   - **`credCommitment`** — "will they really keep rates low / let it run hot?" Governs the ZLB.
     This is the Fed-2020-FAIT dimension and the missing half of forward guidance.
   A hawkish chair earns the first cheaply and the second never; a dove the reverse. Guidance
   and target changes act on the *relevant* side.

3. **Sacrifice ratio becomes endogenous and visible.** High `credInflation` → expectations
   adjust fast → cheap disinflation (small output cost). Low → you must crush output, Volcker-style.
   Today this is implicit in consumer #2; the reconception makes it a first-class, legible dynamic.

4. **Reputation is a track record, not a thermometer.** Replace the instantaneous
   `targetCred` with a stock built from *sustained* performance and *demonstrated resolve*
   (extra credit for defending the target *under pressure* — hiking into a downturn, or
   holding easy through a scare). Build slow, lose fast (asymmetric speeds).

5. **Credibility becomes legible through prices.** Surface a **break-even inflation** series
   (nominal − real long yields) and let a credibility-sensitive **inflation risk premium**
   widen the term premium when credibility erodes. The player reads credibility off a chart
   that *responds* — instead of a hidden scalar. (Respects `[[project_hide_true_state]]`:
   breakevens are a *market-released* signal, not the true expectation — do **not** surface
   the true `inflationExpected`.)

6. **Forward guidance is credibility's voice.** Guidance shouldn't be a bolt-on object with
   hit/miss deltas; it's the channel by which the bank *spends* `credCommitment` to bend the
   forward-looking expectation path away from mechanical mean-reversion. This unifies
   `forward-guidance-modeling.md` option A (suppress reversion ∝ credibility × remaining
   horizon) and option B (credible "low-for-long" lifts near-term expected inflation) into
   one mechanism instead of two ad-hoc patches.

## 5. Phased implementation

Staged so each phase ships value and the early, safe phases don't wait on the ambitious ones.
**Every phase that touches the Phillips curve or the long-run anchor must re-run the
1000-seed spiral sweep (§6) before merge.**

- **Phase 0 — interim, display-only (cheap, ships now).** Compute a near-term expectation
  *only* for the displayed real rate (and optionally the IS `shortReal`), leaving the
  Phillips/FX/long anchor (`inflationExpected`) untouched. Lets the orange line breathe
  during shocks immediately, with zero spiral risk. Pure stopgap for Phase 1.

- **Phase 1 — two horizons.** Introduce `inflationExpectedShort` (~1y) and rename the
  existing series `inflationExpectedLong` (the anchor). Short converges from recent realized
  inflation toward the long anchor over ~1–2y, with convergence *speed rising in credibility*
  (credible ⇒ faster return, never instant). Route consumers:
  - displayed real rate, IS `shortReal` → **short**
  - Phillips (`step.ts:392`), IS `longReal`, FX, long-bond pricing, peers → **long** (unchanged behavior — spiral-safe)
  - New knobs: `expectationsShortHorizonYears`, `expectationsShortPassthrough`, `expectationsConvergenceCredibilityGain`.

- **Phase 2 — forward/backward microfoundation.** Replace both ad-hoc blends (consumers
  #1 and #2) with one rule: `expected = cred·forwardLooking + (1−cred)·adaptive`, where
  `forwardLooking` is the model-consistent path to target and `adaptive` extrapolates recent
  inflation. Phase 1's two horizons become two evaluations of the *same* rule at different
  horizons. Recalibrate; re-sweep.

- **Phase 3 — two-sided credibility.** Split into `credInflation` / `credCommitment`
  (`types.ts`, law of motion, all consumers, reappointment, peers, save/load migration).
  Guidance and below-neutral holds build `credCommitment` and lift near-term expected
  inflation (forward-guidance option B); hawkish holds build `credInflation`. Biggest change;
  most recalibration.

- **Phase 4 — reputation + legibility.** Track-record accumulator with asymmetric build/lose
  and a "defended under pressure" bonus replacing instantaneous `targetCred`; break-even
  series + credibility-sensitive inflation risk premium in the term premium.

- **Phase FG — fold in guidance.** Implement `forward-guidance-modeling.md` option A
  (suppress mean reversion ∝ `credCommitment × remainingFraction`) in
  `markets.ts:expectedAvgShortRate`. Best done with/after Phase 3 so it draws on the right
  credibility side. Closes the long-horizon-guidance-is-neutered gap.

## 6. Constraints (hard guardrails)

1. **Deflation-spiral stability is non-negotiable.** Per `recessionary-bias-plan.md`, the
   Phillips-curve anchor is load-bearing: the spiral's real-rate feedback is *near-unstable*,
   so `expectationsAnchorFloor` (not the cushion) is what caps the runaway. **Do not increase
   the responsiveness of the *long* anchor / Phillips expectations** without re-running the
   1000-seed sweep — a 40-seed sweep hides the spiral. All new responsiveness lives in the
   *near-term* series, which the Phillips curve does not consume.
2. **No free magic wand.** Two-sided credibility + guidance must stay disciplined by the
   existing miss/supersession penalties; a credible bank should not be able to costlessly pin
   long rates or conjure inflation. Watch for exploits in playtesting.
3. **Determinism & DT.** All new state seeded-PRNG-only; per-quarter coefficients scaled to
   weekly via `time.ts` helpers; no `Math.random()`/`Date.now()`.
4. **Hide true state.** New player-facing signals (breakevens) are market-released, never the
   true expectation. See `[[project_hide_true_state]]`.
5. **Save/load migration.** Phases 1 and 3 add state fields — provide defaults for old saves.

## 7. Verification

- **Spiral sweep** — `recessionary-bias-plan.md`'s 1000-seed passive-policy sweep; assert the
  deep-recession / runaway-deflation share does **not** regress. Gate for every Phillips/anchor change.
- **"Real rate breathes" trajectory test** — drive a pandemic-style deflation shock at *high*
  credibility; assert the displayed near-term real rate moves materially (e.g. ≥ ~0.5–0.75 pp
  beyond the nominal-rate move) while the long anchor stays near target.
- **Sacrifice-ratio test** — a fixed disinflation costs *less* output at high `credInflation`
  than at low (Phase 2+).
- **Guidance-moves-long-rates test** — a credible below-neutral guidance lowers the 5y/10y
  nominal yield (Phase FG); today it barely does.
- **Determinism + save/load** — same seed → identical run; old saves load with sane defaults.

## 8. Open questions / calibration targets

- **Short-run pass-through.** Empirically, ~1y inflation expectations move a large fraction of
  a realized-inflation shock short-run, vs. near-zero at 5–10y. Target order of magnitude
  rather than precision; tune `expectationsShortPassthrough` against the breathing test.
- **Should credibility (and breakevens) be exposed in the UI?** Reputation as a chart is good
  gameplay *and* realistic, but consider whether it over-reveals the model. Breakevens are the
  immersion-safe way in.
- **Two-sided defaults & chair traits.** How hawk/dove traits split into `credInflation` vs.
  `credCommitment` starting values, and whether peers need the split or stay scalar.
- **How asymmetric** should build-vs-lose be? Start mild; the spiral cap already supplies the
  scary nonlinearity at the low end.
- **Should financial stress erode credibility directly?** Today credibility moves only with
  inflation deviation (+ guidance/events) — `financialStress` does not feed it. Plausibly a
  banking/market crisis should dent the bank's *perceived control* (and `credCommitment`
  especially). Worth checking during the credibility-numbers deep-dive whether adding a
  stress → credibility-decay term makes crises feel right, without double-counting the stress
  the bank is *resolving*.
