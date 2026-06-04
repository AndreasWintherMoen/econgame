# Credibility & Expectations — Reconception & Plan

> **Status:** **Phase 1 SHIPPED 2026-05-31** (two horizons — the near-term real rate now
> breathes; see §5/§9), and Phase 2 folded into it. The **forward-guidance rate-path MVP has
> since SHIPPED too**, so Phase FG's *rate channel* (option A, "curve-follows-path") is now built
> — see `docs/ARCHITECTURE.md` → "Forward-guidance — redesigned, MVP built". **Still planned:**
> Phase 3 (two-sided credibility), Phase 4 (reputation accumulator + breakevens/IRP), and FG's
> *expectations channel* (option B, welded to Phase 3). The plan is re-scoped below per an
> adversarial sanity-check that found the original draft under-guarded the spiral and mis-stated
> two facts (see §6/§9). Written 2026-05. The trigger was a play-session observation (below); the
> scope grew into a rethink of what *credibility* is in this sim. Line/symbol refs are current
> as of writing — verify against `src/sim/step.ts`, `markets.ts`, and `config.ts` before
> relying on them. Read `docs/recessionary-bias-plan.md` first: the deflation-spiral stability
> constraint is a **hard guardrail** on everything here. This doc also subsumes the old
> forward-guidance modeling-gap analysis (since removed) — that gap was the same root cause.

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
| 5 | `step.ts` (`stepCountry`) — peers | since the foreign-nations rework each peer runs the **full home-parity** credibility dynamics (a real `credibility` field, not a thin analog); it gates the peer's own crisis fragility. `peerStep.ts` no longer touches credibility. |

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
  lose), and it should be *legible* in market prices. The forward-guidance gap is the same dial
  failing on the deflation side: credible *words* can't move expectations because the only
  expectations channel is mechanical mean-reversion to neutral. (The *rate* side of this has
  since been addressed by the shipped curve-follows-path engine; the *expectations* side —
  option B below — is still open.)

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
   the rate channel (option A — suppress reversion ∝ remaining horizon, now shipped as
   "curve-follows-path") and option B (credible "low-for-long" lifts near-term expected
   inflation) into one mechanism instead of two ad-hoc patches.

## 5. Phased implementation

Staged so each phase ships value and the early, safe phases don't wait on the ambitious ones.
**Every phase that touches the Phillips curve, the long anchor, OR the IS `shortReal` leg must
re-run the ≥1000-seed spiral sweep (§6) before merge** (the `shortReal` clause is a
sanity-check amendment — see §6.1).

- **~~Phase 0 — interim, display-only.~~ CUT.** The original draft offered a display-only
  stopgap "(and optionally the IS `shortReal`)". The sanity-check killed the parenthetical:
  touching `shortReal` is *not* display-only and *not* zero-risk (it's the 0.4-weight short
  leg of the IS real rate, a primary spiral channel). Rather than ship a throwaway display
  series that would shift under the player when Phase 1 landed, we went straight to a
  tightly-scoped Phase 1.

- **Phase 1 — two horizons. ✅ SHIPPED 2026-05-31.** Added `inflationExpectedShort` (~1y) and
  **kept** `inflationExpected` as the unchanged long anchor (minimal churn: every long
  consumer keeps reading the same field, byte-identical). The short series is a
  partial-adjustment **stock** toward a target = `long anchor + passthrough·(realized −
  anchor) + gapSensitivity·outputGap` (a forward-looking, gap-implied path — this absorbed
  Phase 2's one genuine improvement; see below), with an **asymmetric credibility-scaled
  deflation floor**: below the anchor it may sit at most `credibility ·
  expectationsShortDeflationBreathe` under it, so the breathing collapses to ~0 as credibility
  craters (the spiral regime) but is free above the anchor (overheating). Routing:
  - displayed real rate (`Dashboard.tsx`, `TopBar.tsx`), IS `shortReal` (`step.ts`) → **short**
  - Phillips, IS `longReal`, FX/UIP (peers via `HomeContext`), equity, long-bond pricing → **long** (byte-identical)
  - Knobs: `expectationsShortPassthrough` 0.6, `expectationsShortGapSensitivity` 0.10,
    `expectationsShortAdjustSpeed` 0.5 (per-quarter, via `partialAlphaWeekly`),
    `expectationsShortDeflationBreathe` 0.015. `SCHEMA_VERSION` 16→17 (no field migration —
    old saves rejected by the version gate; the only default is the `init.ts` seed). See §9.

- **~~Phase 2 — forward/backward microfoundation.~~ FOLDED into Phase 1.** Its only real
  content over Phase 1 was making the near-term path *gap-implied* (so it can dip below the
  anchor in a demand shock) rather than a flat decay-to-anchor — that's the gap-sensitivity
  term now in the Phase-1 short series. The standalone re-microfounding of the **long** anchor
  (`cred·forwardLooking + (1−cred)·adaptive`) was dropped: it would recalibrate + re-sweep the
  most spiral-sensitive coefficient for marginal gain, and **at credibility 0 raw `cred`
  removes the anchor floor** (the spiral cap). If ever revisited, the effective weight on the
  spiral-critical anchor MUST stay `floor + (1−floor)·cred`, never raw `cred`.

- **Phase 3 — two-sided credibility (planned, RE-SCOPED).** Split into `credInflation` /
  `credCommitment`. **Amendment:** wire the two sides only into *safe* consumers (guidance
  pricing, reappointment, the sacrifice-ratio `alphaPi`, option-B guidance expectations).
  The spiral-critical **long-anchor weight** must read a floored composite (e.g.
  `max(credInflation, credCommitment)`) that never falls below today's `floor + (1−floor)·cred`
  for *any* chair — else a hawk with low `credCommitment` weakens the deflation-side anchor.
  Keep a derived `credibility` scalar for UI/reappointment to minimize churn. **Peers stay
  scalar** (resolved §8 open question — peers run the full scalar credibility law of motion via
  `stepCountry`; the two-sided `credInflation`/`credCommitment` split is home-only for now). Re-sweep with a
  *hawkish low-`credCommitment`* warmup chair (the new worst case).

- **Phase 4 — reputation + legibility (planned, RE-SCOPED).** The law of motion is *already* a
  partial-adjustment stock with mild build-slow/lose-fast asymmetry (`step.ts` credibility
  block); Phase 4 should **strengthen** it and replace the *instantaneous* `targetCred` with a
  path-dependent target (sustained performance + a "defended under pressure" bonus defined on
  *exogenous* shocks only, so engineered slumps can't farm it) — not rebuild a stock that
  exists. Legibility: ship the **breakeven** series *coupled with* the credibility-sensitive
  **inflation risk premium** (a standalone breakeven is just true `inflationExpected` replotted
  → violates hide-true-state and adds nothing); clamp the IRP leg ≥0 and bound the breakeven to
  the same [−0.50, 0.50] envelope. Pull the asymmetric accumulator to land *with or before* the
  first lucrative credibility consumer (Phase FG/IRP), not after.

- **Phase FG — fold in guidance (the redesign has since been BUILT — MVP shipped 2026-05-31).**
  The forward-guidance rework grew into its own complete redesign (surprise-management frame, rate
  path / commitments / extraordinary, annual press conference) and its **MVP has shipped**: the
  standing **rate path**, the curve-follows-path engine, surprise→stress, the anti-farming floor, and
  the forced annual assessment are all built (see `docs/ARCHITECTURE.md` → "Forward-guidance —
  redesigned, MVP built"; the standalone redesign doc has since been removed). The two channels below
  map onto it: option A as "curve-follows-path" (**shipped**), option B as the ZLB commitment
  expectations channel (**still deferred** — gated on tested `credCommitment`, i.e. Phase 3). This plan
  stays the home of the two-sided credibility *stock*; guidance is how it gets *spent*. The summary
  below is retained as the credibility-side view:
  - *Rate channel* (option A) — ✅ **SHIPPED.** Suppress mean reversion ∝ remaining horizon toward the
    player's published path (`markets.ts`, curve-follows-path). It shipped with an easing-side cap +
    output-gap slump-gate (the spiral guard — full horizon can't drive the long-rate reversion weight
    to ~0), and is in the spiral-gated set (it feeds `longReal` → IS).
  - *Expectations channel* (option B) — credible "low-for-long" lifts near-term expected
    inflation. **Still deferred — welded to Phase 3** (`credCommitment`).
  - **Anti-farming discipline (was a prerequisite — partly SHIPPED):** the MVP scores path deviations
    against a path-vs-inertial baseline with an anti-farming floor, rather than crediting a costless
    self-honored promise. The ZLB concern remains open and rides with option B / Phase 3: at the ZLB,
    `credCommitment` + option B could conjure inflation for free ("hold 0" is costless to honor) —
    accrue `credCommitment` only when the easy stance is genuinely *tested*, and cap option B's lift.
  - Dropped option C (lingering path after horizon) — contradicts the announced commitment.

## 6. Constraints (hard guardrails)

1. **Deflation-spiral stability is non-negotiable.** Per `recessionary-bias-plan.md`, the
   spiral's real-rate feedback is *near-unstable*, so `expectationsAnchorFloor` (not the
   cushion) is what caps the runaway. **Correction to the original draft:** the near-term
   series does *not* feed the Phillips curve directly, but it feeds IS `shortReal` → output gap
   → *realized* inflation → which re-enters BOTH the long anchor and the Phillips lag. So it
   adds gain to the spiral loop one hop downstream — it is **not** decoupled. The guard is the
   asymmetric **deflation-side floor** on the short series (its below-anchor deviation scales
   with credibility, vanishing in the spiral regime), and **any change to `shortReal`, the long
   anchor, or Phillips must re-run the ≥1000-seed sweep** (a 40–120-seed sweep hides the tail).
   Phase 1 was gated this way: worst-case passive floor −18.2% → −18.6% (no regression).
2. **No free magic wand.** The existing miss/supersession penalties do **not** bind on a
   self-honored guidance promise, so they are *not* sufficient discipline on their own — Phase
   FG must add real anti-farming mechanics (see §5). A credible bank must not costlessly pin
   long rates or conjure inflation.
3. **Determinism & DT.** All new state seeded-PRNG-only; per-quarter coefficients scaled to
   weekly via `time.ts` helpers (the short series' adjust speed runs through
   `partialAlphaWeekly`; its passthrough/gap terms act on a *level* target, so no `×DT`);
   no `Math.random()`/`Date.now()`.
4. **Hide true state.** New player-facing signals (breakevens) are market-released, never the
   true expectation. See `[[project_hide_true_state]]`. (Phase 1 kept the existing real-rate
   line's known leak — it now subtracts the true *near-term* expectation; consistent with the
   leaks already "left for now.")
5. **Save/load: no field migration.** The persistence layer hard-rejects any `SCHEMA_VERSION`
   mismatch (per-field default shims were removed as unreachable). For a new MacroState field:
   bump `SCHEMA_VERSION` and add the born-default in `init.ts`; old saves are discarded by the
   gate. (Phase 1 shipped: 16→17.) **Version-ladder note:** the forward-guidance rate-path MVP has
   since shipped and consumed the bumps through `SCHEMA_VERSION` **22** (current). The remaining
   credibility work (Phase 3's `credInflation`/`credCommitment`, Phase 4's accumulator + breakevens)
   takes the next numbers from there — verify the live value in `persistence.ts` before bumping.

## 7. Verification

- **Spiral sweep** ✅ (Phase 1) — `src/sim/spiral-sweep.measure.test.ts` (set `SWEEP_SEEDS=1000`).
  Passive-hold floor before/after: worst single-q gap −18.2% → −18.6%, deep>5% 208 → 214/1000,
  deep>10% 31 → 38/1000. No regression. Gate for every `shortReal`/Phillips/anchor change.
- **"Real rate breathes" + guard** ✅ (Phase 1) — `step.test.ts` "two horizons": short dips
  materially below the pinned long anchor at high credibility; the dip *collapses* at low
  credibility (the deflation guard); overheating breathes the other way; calm steady state has
  no spurious pulse. Headline measurement: ~±0.5–1.0 pp of real-rate breathing through a shock.
- **Disinflation lever intact** ✅ (Phase 1) — `+6 pp` hold still disinflates (terminal
  inflation −0.5% → −1.1%, modestly more potent — the correct direction).
- **Sacrifice-ratio test** (Phase 3+) — a fixed disinflation costs *less* output at high `credInflation`.
- **Guidance-moves-long-rates test** (Phase FG) — a credible below-neutral guidance lowers the 5y/10y yield.
- **Determinism + save/load** ✅ — same seed → identical run (full-state equality test covers
  the new field); `SCHEMA_VERSION` bumped so stale saves are rejected, not mis-read.

## 8. Open questions / calibration targets

- **Short-run pass-through.** Empirically ~1y expectations pass through ~40–70% of a realized
  shock short-run vs. near-zero at 5–10y. Phase 1 set `expectationsShortPassthrough` 0.6; revisit
  against play feel and the breathing test if it reads too jumpy or too inert.
- **Should credibility (and breakevens) be exposed in the UI?** *Still open — the user's call.*
  Reputation as a chart is good gameplay *and* realistic, but may over-reveal the model.
  Breakevens (coupled with the IRP) are the immersion-safe way in. Phase 1 added no new chart.
- **Two-sided defaults & chair traits.** How hawk/dove traits split into `credInflation` vs.
  `credCommitment` starting values. **Peers: resolved — stay scalar** (they run the full scalar credibility via `stepCountry`; the two-sided split is home-only).
- **How asymmetric** should build-vs-lose be? The stock already has mild asymmetry; start from
  there. The spiral cap already supplies the scary nonlinearity at the low end.
- **Should financial stress erode credibility directly?** Today credibility moves only with
  inflation deviation (+ guidance/events) — `financialStress` does not feed it. Plausibly a
  banking/market crisis should dent the bank's *perceived control* (and `credCommitment`
  especially). Worth checking during the credibility-numbers deep-dive whether adding a
  stress → credibility-decay term makes crises feel right, without double-counting the stress
  the bank is *resolving*.

## 9. As built — Phase 1 (2026-05-31)

One new state field, one behavioral change, six touched files, plus tests:

- **`inflationExpectedShort`** added to `MacroState` (`types.ts`); `inflationExpected` kept as
  the unchanged long anchor. Seeded at target in `init.ts`.
- **`step.ts`** — the *only* behavioral change: `shortReal` nets out `prev.inflationExpectedShort`
  instead of `prev.inflationExpected`. The short series is computed in the expectations block
  (after the long anchor) from this tick's `inflation`/`outputGap`/`prev.credibility`, with the
  asymmetric deflation floor, partial-adjusted via `partialAlphaWeekly`, clamped to [−0.50, 0.50],
  and returned in the new state.
- **`config.ts`** — four knobs (passthrough 0.6, gap-sensitivity 0.10, adjust-speed 0.5,
  deflation-breathe 0.015).
- **`persistence.ts`** — `SCHEMA_VERSION` 16→17.
- **`Dashboard.tsx` / `TopBar.tsx`** — the real-rate readout subtracts the near-term series.
- **Tests** — `step.test.ts` "two horizons" (4 cases); `spiral-sweep.measure.test.ts`
  (≥1000-seed floor + disinflation probe + breathing measurement).

**Sanity-check amendments folded in:** struck the Phase-0 `shortReal` escape hatch (went
straight to a gated Phase 1); gap-implied short series (absorbed Phase 2); asymmetric
credibility-scaled deflation floor (the spiral guard the original "decoupled" claim lacked);
re-scoped the `shortReal` reroute into the 1000-seed sweep gate; fixed the persistence and
forward-guidance-formula factual errors in the docs.

**Deliberately deferred** (the bigger reconception, for the credibility-numbers deep-dive):
two-sided credibility, the reputation accumulator, breakevens + IRP, and the forward-guidance
rework with its anti-farming discipline. None shipped here.
