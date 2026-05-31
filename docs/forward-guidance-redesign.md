# Forward Guidance — Full Redesign

> **Status:** **MVP SHIPPED 2026-05-31** — the rate-path engine and the parts of this design
> marked "MVP" in §0.3 are built and gated (see the as-built note at the end of §0.3). The
> ambitious layers (commitments, the ZLB expectations lift, the extraordinary lever, two-sided
> credibility, the press-conference Q&A + LLM) remain designed-not-built. This document is the
> agreed target for the full rework and **supersedes `docs/forward-guidance-modeling.md`** (the old
> single-announcement gap analysis — its option A/B framing is folded in here as the
> "curve-follows-path" and "ZLB expectations channel" sections). The current shipped MVP
> (one `ForwardGuidance` scalar: "rate will be X in Y quarters") is deliberately simplified
> and is expected to be deleted/replaced wholesale by this design; nothing below is
> constrained to be backward-compatible with it. Line/symbol references point at the code as
> of writing and may drift — verify against `src/sim/` before relying on them.
>
> This is a **staged** design: the macro engine ships first and is independently valuable;
> the path UI, commitments, the extraordinary lever, and the LLM press-conference layer each
> land as separable phases (§9). Read `docs/ARCHITECTURE.md` for how guidance sits in the
> wider model and `docs/credibility-and-expectations-plan.md` for the credibility economy
> this leans on.

---

## 0. Revision log — binding corrections (read this first)

> This section was added after the first draft (machine-synthesized) was adversarially
> stress-tested and after three scope refinements from Andreas. **Where §0 conflicts with the
> body below, §0 wins.** The body's detailed formulas/catalogues are kept as raw material but are
> subordinate to the corrected principles here; reconcile them at build time.

### 0.1 Scope refinements (from Andreas)

1. **Cadence is ANNUAL, not quarterly.** The rate-path update *and* the press conference happen
   **once a year** (every 4 quarters) — quarterly press conferences would be noise. Between annual
   reports the player still makes **quarterly rate decisions against the standing path**; *deviating
   from the published path between reports is what generates surprise.* The **extraordinary
   announcement** is the off-cycle tool for emergencies that can't wait for the annual report. (So
   every "re-published at most once per quarter" / "quarterly press conference" in the body → annual.)
2. **Press conference = `PressConference → Question[]`.** A press conference holds **1..N
   questions**. **Game logic** decides N and each question's topic — *not* the LLM — and N **scales
   with market-news/event volume** (a turbulent year → a bigger presser), drawn from the seeded
   PRNG so it stays deterministic. **Each question is its own data object** = its context (the
   triggering event/topic + relevant released data) **+ a `question` field**.
3. **LLM is DEFERRED; the question source is pluggable.** Build the press conference now with a
   **static/templated** question generator. The future LLM is a drop-in swap of *only the wording*:
   send the question's context object **minus the `question` field** + a carefully-designed system
   prompt → the model returns the `question`. That "context-minus-question" is the LLM input
   contract, designed in from day one and **documented in a comment block on the question generator**.
   The LLM never touches mechanics and the press conference ships fully without it. (Replaces the
   richer stance-mapping LLM design in §8 — keep §8's *determinism/storage* discipline, drop its
   mechanical stance-mapping for now.)

### 0.2 Binding stress-test corrections

1. **The "surprise vs. the market curve" keystone does not hold as written — fix it.** There is no
   independent persistent *market-expectation state* in the sim today; the front of the curve is
   ~94% just the policy rate, and §3/§4 *define* the market-implied curve to converge toward the
   player's path — so a credible player drives market ≈ path ≈ action and zeroes their own surprise
   (the exact farm it claims to kill). **Required fix:** score the credibility/anti-farm surprise
   against a baseline the player **cannot fully train onto their path** — i.e. add a small *genuine*
   persistent market-expectation state that the published path bends at a credibility-scaled speed
   **with a permanent floor weight on a non-path (inertial / Taylor-rule) component**, so the
   path's weight in the surprise baseline is **strictly < 1 even at credibility 1**. A residual
   surprise floor on any off-rule discretionary move is non-negotiable; it is load-bearing for every
   anti-exploit claim, not a UX dial. (This makes §3's "derived view, not new sim state" false — it
   *is* a small new state field.)
2. **Spiral safety is a BLOCKER, not a foregone conclusion — and the gate is the cap, not
   credibility.** The body leans on "credibility collapses in the spiral so the path stops
   transmitting," but the shipped credibility stock is a *slow* function of inflation-vs-target and
   stays ~0.6–0.8 through the early/mid deflation slide — exactly when an aggressive easing path is
   most exploitable. **Required fix:** gate the *easing-direction* path pass-through on **slump depth
   itself** (output gap / inflation-below-target), which is what the spiral actually keys on, **plus
   a closed-loop-validated hard cap** on path-driven long-real movement — *not* the credibility
   stock. The ≥1000-seed sweep **must include a high-credibility, mild-slump, aggressive-easing-path
   variant** (the dangerous case the body's sweep would miss) and is a hard merge gate. Every
   spiral-relevant credibility read (long-anchor weight, `inflationExpectedShort` deflation breathe,
   any ZLB lift) reads the **floored composite `max(credInflation, credCommitment)`**, never a
   0.5/0.5 derived scalar.
3. **Threshold commitments resolve in the STORE layer, not inside `step`.** `step` never receives the
   released stats; evaluating a threshold against *true* `unemployment`/`inflation` would leak
   hide-true-state. Resolve commitment fulfilment/break at the quarter boundary in the store (where
   `releases` live), and have `step` consume only the resolved status. For pricing the long end, treat
   a threshold commitment as **calendar-equivalent to its backstop date** (don't forecast a trigger
   date from state — that's a hidden model and a true-state-leak risk).
4. **ZLB inflation-expectations lift (option B) and commitment long-rate potency gate on *tested*
   pressure, not base credibility.** Untested "hold 0% you wanted anyway" must yield ~0 lift and ~0
   extra long-rate pull. **The ZLB lift ships OFF until two-sided `credCommitment` exists** (it is a
   Phase-3+ feature, not part of the engine MVP). The MVP rate channel moves long *nominal* rates
   only; it does not conjure inflation.
5. **`dataJustification` must be DIRECTIONAL.** Credit a deviation only to the extent an *exogenous*
   shock pushes the rule-implied rate in the **same direction** as the player's move (project the
   realized deviation onto the rule-change, clamp ≥0). Magnitude-only lets any big shock license a
   move in either direction.
6. **`SCHEMA_VERSION` is a per-phase ladder, reconciled with the credibility plan.** Not one 17→18
   bump for everything. Engine → 18; commitments + `credInflation`/`credCommitment` → 19;
   `pressConferences[]` (a `RunState` field) → its own bump. `docs/credibility-and-expectations-plan.md`
   currently reserves 18 for its Phase 3 — coordinate ownership of the credibility fields and update
   that line so two docs don't both claim 18.
7. **Path-forecast credibility accrues only when TESTED.** A flat do-nothing path "hit" every calm
   quarter is exploit #1 in new clothes (and `forecastCredibility` is the potency dial). Gate accrual
   on the forecast having called a move that actually faced pressure — mirror the commitment "tested"
   gate.

### 0.3 The Minimum Lovable Version (what to actually build first)

Strip the body's full design to a lean, shippable core; everything else is a later, separately-gated
phase:

- **MVP = the rate path (annual) + curve-follows-path engine + surprise→stress + a forced annual
  rate-path assessment.** The engine is capped, slump-gated, and **blocked on the ≥1000-seed sweep**.
  It alone fixes "guidance is neutered at long horizons" and makes horizon matter. The **annual
  assessment** is a *required* once-a-year step (at the 4-quarter boundary the player must review the
  path vs. the market curve and revise/re-affirm it) — a plain control in the policy panel, **no
  journalists, no Q&A, no ceremony**.
- **Deferred to later phases** (in the body but NOT in the MVP): **the press-conference Q&A entirely**
  (the `PressConference → Question[]` machinery, templated/LLM questions, the LLM seam — the annual
  *assessment* stays, but the journalists asking questions does not); commitments; the ZLB expectations
  lift; the extraordinary lever; two-sided credibility; and the elaborate `dataJustification`/dilution/
  cry-wolf scoring (start with a *simple* surprise→stress + a simple forecast-error credibility nick).
  Add them once the engine is proven safe and the credibility plan's Phase 3 lands.

> **AS BUILT — MVP SHIPPED 2026-05-31** (commits `e5b908e`…`399736d`). `ForwardGuidance` replaced by
> a standing `RatePath` (`types.ts`). **Curve-follows-path** engine in `markets.ts:expectedAvgShortRate`
> (reverts toward the published path within its horizon, neutral past it); the easing direction is
> believability-weighted (`pathBelievabilityWeight`), hard-capped (`pathMaxEasingPull`), and **slump-
> gated on the output gap** (`pathEasingSlumpFloor`) — NOT the credibility stock (the stress-test
> correction). **Surprise→stress** in `step.ts`: the policy-rate stress pulse + a small credibility nick
> scale with the move scored against a path-vs-inertial baseline whose path weight is capped below 1
> (`surpriseFloorWeight`) so it can't be self-zeroed. **Annual assessment**: the path is revisable only
> once every 4 quarters (first publish always allowed); editor locks between assessments. **UI**: a path
> editor (steppers for the 1y/2y/3y points) with a live published-path / market / predicted-response
> chart. Gates passed: 112 unit/scenario tests; 1000-seed spiral sweep (passive floor −18.56% unchanged,
> aggressive-easing floor −18.50%, plus an aggressive-easing-path variant); founder warmup; in-app
> Playwright verification. **Not built (deferred above):** commitments, ZLB lift, extraordinary,
> two-sided credibility, the elaborate anti-exploit scoring, the press-conference Q&A + LLM.

---

## 1. The core idea: guidance is *surprise management*

The whole feature hangs on one mechanic. Define

> **surprise = (what the bank actually did) − (what it had communicated it would do)**

and make **both financial-stress pulses and credibility damage scale with surprise**. That's
it. Every guidance tool is then just a different way to shrink surprise:

- **Tell markets the path** (the rate path / *rentebane*) so your expected moves are already
  priced — following your own published path produces ~0 surprise → smooth markets.
- **Commit to the path** (a binding overlay) so markets price it harder and your words move
  long rates and inflation expectations, not just the front end.
- **Pre-warn before breaking it** (an extraordinary announcement) so an emergency deviation
  is partly absorbed before it lands.

Deviating *without* warning delivers the full shock: a volatility spike plus a credibility
hit, both proportional to how far you landed from what you'd said. This single number unifies
the three layers and delivers the player goal — *soften blows, prevent spikes* — as a literal,
legible mechanic.

Two refinements make surprise fair rather than punitive, and they are where most of the design
subtlety lives (details in §5):

- **Data-dependence.** A deviation the *data justifies* (inflation or the gap genuinely moved)
  is not punished as forecast-incompetence. Moving because the world moved keeps credibility;
  flip-flopping with nothing to point to bleeds it. "Data-dependence is fine; whipsawing isn't."
- **Surprise is scored against the *market*, not against your own words.** The baseline is the
  market-implied forward curve (which you only move *indirectly*, at a credibility-scaled
  speed), not the path you literally just published. If surprise were measured against your own
  announcement you could zero it by always "predicting" what you were going to do anyway. Scoring
  against the market is the anti-farming keystone (§5.1, §7).

---

## 2. The three layers

The redesign replaces the single `ForwardGuidance` scalar with a small composable family:
**one standing rate path + 0..n commitments + an optional extraordinary announcement**, all
living under one `GuidanceState` container. Each object is single-purpose — path = forecast,
commitment = binding, extraordinary = pre-absorption — and they *compose* (you can run all three
at once).

### 2.1 Layer 1 — Rate path / *rentebane* (standing, conditional, Delphic)

The always-present forecast: the bank's published expected policy-rate path over a few horizons
(+1y / +2y / +3y), interpolated into a continuous curve, **re-published once a year at the annual
press conference** (§0.1.1 — *not* quarterly; between reports the path rolls forward, re-anchored to
the current rate each quarter, but its forward shape is only revised annually).
The yield curve mean-reverts toward **this path** instead of toward neutral (the structural fix
— §4). It subsumes "multiple announcements at once": a path is one object. Deviating is fine if
data-justified; flip-flopping or systematically missing the path erodes *forecast credibility*.

**Data shape.** Store a *few control points keyed by horizon* and derive the curve by
interpolation — never one value per tenor (the "12 numbers" trap).

```ts
/** A single horizon→expected-rate control point on the published path. */
export interface RatePathPoint {
  horizonQuarters: number; // 0 = now; strictly ascending; point 0 is implicit (= anchorRate)
  rate: number;            // expected policy rate at that horizon (annualized fraction)
}

/** The bank's STANDING published policy-rate forecast (the "rentebane").
 * Always present once the player is in control — never null in steady state. */
export interface RatePath {
  publishedAtWeek: number;
  /** Policy rate at the anchor (= publish week). Stored so transmission/replay
   * never has to reconstruct "what was the rate when this was published". */
  anchorRate: number;
  /** Sorted-ascending forward control points (typically 2–3). Empty = "flat at
   * anchorRate" — a valid, neutral path. */
  points: readonly RatePathPoint[];
  /** Monotonic count of REVISIONS (not re-anchors). Drives over-communication
   * dilution: frequent revisers' paths are weighted less by the market (§5.4). */
  revisionCount: number;
}
```

A pure helper `ratePathExpectedRate(path, monthsAhead)` interpolates: pinned to `anchorRate` at
month 0, piecewise-linear between points, flat-held past the last point. This is the single
source of truth the transmission engine consumes — it replaces the linear-ramp-to-single-target
in `markets.ts`.

*Why control points, not tenors:* the player thinks "where will the rate be in a year / two /
three" — exactly the Norges Bank mental model. Two or three points fully determine a believable
curve; the engine interpolates the rest, and the save payload stays tiny.

*Why `anchorRate` is stored:* replay and save/load must reproduce the exact path the market
priced at publish time. Recomputing "the rate at publish week" from history risks drift; storing
it makes the path self-contained data.

### 2.2 Layer 2 — Commitment (optional, binding, Odyssean)

An overlay *on top of* the path: "hold at/below (or at/above) X until [calendar date] OR [state-
contingent threshold]". This is the lower-for-longer / ZLB / "we'll let it run hot" lever. It
moves long rates AND inflation expectations *harder* than a bare forecast (§4.1, §4.2), with high
credibility stakes (honoring builds deep trust; breaking hurts a lot). It ties to the deferred
two-sided credibility (`credCommitment`) in `docs/credibility-and-expectations-plan.md`.

**Prefer state-contingent thresholds** ("until unemployment < 5%") over calendar dates — they're
safer for the player and more credible (the bank can't be accused of ignoring data it
pre-committed to). The condition is a **tagged union** so it's serializable, deterministically
evaluable inside the pure `step`, and renderable — never a predicate closure (which doesn't
serialize, can't replay, and could read true state).

```ts
export type CommitmentBound = "ceiling" | "floor"; // "rate ≤ X" vs "rate ≥ X"

export interface CalendarRelease { kind: "calendar"; untilWeek: number; }

export type ContingentVariable = "unemployment" | "inflation"; // released-only (see §6, Q1)
export interface ThresholdRelease {
  kind: "threshold";
  variable: ContingentVariable;
  op: "lt" | "gt";
  value: number;
  /** Optional backstop date so a never-triggering threshold can't bind forever.
   * Absent = open-ended (allowed but lower-credibility). */
  backstopWeek?: number;
}
export type CommitmentRelease = CalendarRelease | ThresholdRelease;
export type CommitmentStatus = "active" | "fulfilled" | "broken";

export interface Commitment {
  id: string;                 // deterministic: `c${announcedAtWeek}-${seqInTick}` (§6)
  announcedAtWeek: number;
  bound: CommitmentBound;
  rate: number;               // the committed level (ceiling: ≤ this; floor: ≥ this)
  release: CommitmentRelease;
  status: CommitmentStatus;
  resolvedAtWeek: number | null; // when status last → fulfilled/broken (else null)
}
```

*Why `0..n`, not one:* a bank can simultaneously run a rate-ceiling commitment and a separate
threshold commitment; the array is naturally capped small (`maxActiveCommitments`, §6). 0–2 is
the typical case.

### 2.3 Layer 3 — Extraordinary announcement (one-shot crisis pre-warning)

The "markets, brace, we're about to deviate hard because of [pandemic / supply shock]" pulse-
absorber. Its *only* job is to pre-absorb the surprise of an imminent hard deviation, cutting
both the stress spike and the credibility hit (§5.5). It is the thinnest object — a short-lived
flag with a reason and a window, not a path. It carries no path of its own; it's a **modifier on
the surprise calculation** for its active window. Cry-wolf cost if overused (loses punch, signals
panic).

```ts
export type ExtraordinaryReason =
  | "pandemic" | "supplyShock" | "financialCrisis" | "fxCrisis" | "other";

export interface ExtraordinaryAnnouncement {
  firedAtWeek: number;
  reason: ExtraordinaryReason;
  expiresAtWeek: number;        // deviations after this get no absorption
  scopeMaxDeviation?: number;   // cap on how big a pre-warned move is excused
}
```

### 2.4 The container and its composition contract

```ts
/** The complete guidance posture — one on MacroState, one on Decisions,
 * replacing `guidance: ForwardGuidance | null`. */
export interface GuidanceState {
  path: RatePath;                          // never null once the player is in control
  commitments: readonly Commitment[];      // 0..n; empty in the common case
  extraordinary: ExtraordinaryAnnouncement | null; // at most one active
}
```

The composition semantics other layers rely on:

- **Path is the baseline** the market mean-reverts toward. Always present, so transmission always
  has a curve to consume.
- **Commitments clamp/bend the path.** When a ceiling commitment is active, the *effective*
  expected path the market prices is `min(pathRate, ceiling)` over the commitment's window (floor
  → `max`). Commitments suppress the post-horizon revert-to-neutral (§4.1) and feed the ZLB
  expectations channel (§4.2).
- **Extraordinary is orthogonal:** it doesn't touch the path or commitments; it changes how the
  *surprise* of the next actual move is scored.

**The path is always present (empty `points` = flat).** This removes a whole class of null-handling
— transmission always has something to revert toward — and matches reality: a central bank always
has *some* implied stance. Commitments and the extraordinary flag stay nullable/empty, because their
absence is meaningful.

### 2.5 What the player sets vs. what persists

The standing posture lives on `MacroState.guidance: GuidanceState` and rolls forward each tick.
Most quarters the player touches nothing and the path simply **re-anchors to the new rate** — the
central UX win. What the player *can do* in a quarter is a small decision object (sim-stamped
fields excluded, so there's no `Omit`-hack narrowing):

```ts
export interface GuidanceDecision {
  /** Re-publish the standing path. Present → supersedes prior path; revisionCount++
   * only when the points actually changed. Absent → path rolls forward, re-anchored
   * to the new rate, revisionCount unchanged (re-anchoring ≠ revising). */
  revisePath?: { points: readonly RatePathPoint[] } | null;
  newCommitments?: readonly NewCommitment[];   // commitments to ADD
  breakCommitments?: readonly string[];        // ids to break early (deliberate)
  extraordinary?: { reason: ExtraordinaryReason; windowQuarters: number;
                    scopeMaxDeviation?: number } | null;
}
export interface NewCommitment {
  bound: CommitmentBound; rate: number; release: CommitmentRelease; // UI builds the union
}
```

The conversion point is a pure `applyGuidanceDecision(prevGuidance, decision, atWeek, seq)` used
inside `step`'s bookkeeping: re-anchor the path, fold in revisions / new commitments / breaks /
extraordinary, emit decision events. The store stops hand-stamping `announcedAtWeek`/`evaluated` —
those concepts move into `step`. `PendingDecisions.guidance` is the same `GuidanceDecision` shape
verbatim; `pendingFromMacro` seeds it from the *current standing path* (so the player edits last
quarter's path rather than queueing a fresh one), and an empty `{}` means "do nothing this quarter."

---

## 3. The market-implied forward curve (the legibility object)

There are two curves the player ever sees: **their published path** and the **market-implied
forward curve**. The market curve converges toward the player's path at a credibility-scaled
speed, and **the gap between them is the potency of the guidance** — your remaining ammunition.
Norges Bank literally compares its *rentebane* to market pricing; we make that the central
legibility readout.

The market-implied path is a **derived view, not new sim state** — it's what the current yield
curve implies for future short rates, read off `markets.yieldCurve` via standard forward-rate
algebra:

```
impliedForward(t1→t2) ≈ (yield(t2)·t2 − yield(t1)·t1) / (t2 − t1)
```

This is a *market signal* (literally what bond prices say), so it respects hide-true-state — it
never touches `inflationExpected`. The transmission engine may also expose a clean
`marketImpliedPath` on `MarketsState`; if it does, the UI prefers that for fidelity. Either way the
UI never reads true expectations.

---

## 4. The transmission & macro engine (the surprise core, made physical)

This is what makes the frame *real* inside the sim. Four mechanics, all spiral-relevant, so spiral
safety (§4.4) is woven through, not bolted on.

### 4.0 One number everything hangs on: the path-implied expectation

The first structural move is to compute **one canonical expected-rate path per quarter and store
it on state**, then have *both* the yield curve and the surprise term read from it. `pathRateAt(path,
weeksFromNow)` (= `ratePathExpectedRate` in policy-rate/short-rate space) is the single source of
truth for "what we communicated the overnight rate would be at horizon h". It replaces the inline
ramp in `markets.ts`. The whole design is then: *the average of this path over a bond's life is
what the market prices into that bond's expectations leg.*

### 4.1 Curve-follows-path — replacing mean-reversion-to-neutral

**The problem (the old gap, now fixed here).** `expectedAvgShortRate` builds a guided path, then
overwrites ~92% of it at 10y with static neutral (`expectationsMeanReversionYears = 4`). A perfectly
credible 10y promise survives at ~8% into the long yield. Guidance is invisible exactly where real
CBs lean on it.

**The replacement.** Average the **published path** over the bond's life, and apply mean-reversion-
to-neutral **only to the portion of the bond's life that extends past the path's horizon**. Within
the path's covered horizon a credible path is *believed*; past it, the old neutral anchor takes over.
This makes horizon genuinely matter — a 1y path moves the front end and dies by 2y; a 10y path moves
the whole curve.

```ts
function averagePathRate(path, monthsAhead, config, neutralNominal) {
  const horizonMonths = lastKnotMonths(path);
  if (monthsAhead <= horizonMonths) {
    return integratePath(path, 0, monthsAhead) / monthsAhead; // bond fully inside the path
  }
  // Bond outlives the path: believed portion + a tail that reverts to neutral over τ
  // (the OLD behavior, but only for the uncovered tail).
  const covered  = integratePath(path, 0, horizonMonths);
  const tailMo   = monthsAhead - horizonMonths;
  const tailAvg  = revertingTailAverage(
    pathTerminalRate(path), neutralNominal, tailMo, config.expectationsMeanReversionYears);
  return (covered + tailAvg * tailMo) / monthsAhead;
}

export function expectedAvgShortRate(s, monthsAhead, config, fgWeightMult, credibility) {
  const neutralNominal = config.neutralRealRate + s.inflationTarget;
  const pathAvg = s.guidance.path
    ? averagePathRate(s.guidance.path, monthsAhead, config, neutralNominal)
    : s.policyRate;
  // Credibility/trait gate on how much of the path the market believes, diluted by
  // over-communication (§4.... → §5.4):
  const w = clamp(credibility * fgWeightMult * dilution(s.guidance.path, config), 0, 1);
  return w * pathAvg + (1 - w) * flatBaseline(s, monthsAhead, neutralNominal);
}
```

**Result by tenor** for a credible flat-at-zero 3y path (cred=1, neutral nominal ≈ 3%):

| tenor | old (survives ~) | new |
|---|---|---|
| 1y  | ~78% | **~100%** (fully inside 3y path) |
| 2y  | ~61% | **~100%** |
| 3y  | ~45% | **~100%** (path edge) |
| 5y  | ~29% | path 3y + reverting tail 2y → **~70%** |
| 10y | ~8%  | path 3y + long reverting tail → **~35%** |

**Preserving the slope chart** (the reason mean-reversion existed): the term premium is untouched
(still ~80 bp of upward slope at 10y), and the post-horizon reverting tail still pulls long tenors
toward neutral whenever the path doesn't reach that far — the common case (most paths are 2–3y). The
slope chart only flattens when the player publishes a *long, flat* path, which is correct: that's
literally a credible promise of no rate changes for a decade, and the curve *should* flatten then
(cf. Japan). Slope realism survives for normal play; it degenerates only when the player is actively,
credibly promising a flat decade — a feature.

**Equity gets fixed for free.** `stepEquity` reads `Δ(10y real long rate)`. Once the curve follows the
path, a credible easing path/commitment actually moves the 10y, so equity rallies on credible easing
guidance through the rate leg (currently nearly dead). No equity code changes — it inherits the fix. A
satisfying legibility win: announce a credible cut path → curve drops → stocks pop.

### 4.2 Commitments — moving long rates AND ZLB inflation expectations harder

A forecast is Delphic ("we expect to hold"); a commitment is Odyssean ("we *will* hold ≤ X until
[threshold]"). Two mechanical differences from a plain path:

**(a) Long-rate channel — commitment overrides the reverting tail.** A forecast's effect dies past
its horizon (the tail reverts to neutral). A commitment *suppresses* that revert out to the
commitment's expected end, because the market believes the bound will hold:

```ts
if (commitment) {                       // in averagePathRate's tail branch
  const endMo = commitmentExpectedEndMonths(commitment, s, config); // calendar- or threshold-implied
  tailAvg = Math.min(revertingTailAverage(...), commitment.rate);   // hold at/below the ceiling
}
```

So a 3y *forecast* of zero reverts after 3y; a *commitment* to stay ≤0 until unemployment <5% holds
the tail at the ceiling out to the market's expected trigger date, pulling the 5y and 10y down much
harder. **The commitment is what reaches the long end at the ZLB.** The same spiral caps (§4.4) still
bound total movement — a commitment is *more potent within the cap*, never a bypass of it.

**(b) Inflation-expectations channel (genuinely new).** Guidance currently doesn't touch
`inflationExpected`/`inflationExpectedShort` at all. At the ZLB a credible "lower-for-longer / let it
run hot" commitment should *raise* inflation expectations (the Eggertsson-Woodford / Fed-2020-FAIT
logic). We add a **bounded, credibility-gated, ZLB-gated upward nudge to the near-term expectation**:

```ts
// §7b, after shortExpTarget is built, before the deflation floor:
let commitmentExpLift = 0;
if (commitment && commitmentIsEasing(commitment, policyRate)) {
  const zlbProximity = clamp(1 - policyRate / config.zlbProximityScale, 0, 1);
  commitmentExpLift =
    config.commitmentExpLiftMax * prev.credibility       // (or credCommitment when Phase 3 lands)
    * commitmentBindingStrength * zlbProximity;          // bounded, e.g. ≤ +0.4 pp
}
shortExpTarget += commitmentExpLift;                     // the reflation channel
```

It feeds the **near-term** series (`shortReal = policyRate − inflationExpectedShort`), so the lift
lowers the real rate → stimulates → exactly the ZLB reflation mechanism, through the *cyclical* leg.
It deliberately does **not** touch the long anchor `inflationExpected` — which drives
Phillips/longReal/FX/equity and is the deflation-spiral guardrail — keeping the spiral gate clean and
respecting the shipped two-horizon split. Max ~0.4 pp, × credibility, × binding strength, × ZLB
proximity: a discredited bank at 5% policy gets ~0 lift; a credible bank pinned at the ZLB gets the
full reflationary kick. **No conjuring inflation for free** — a small disciplined nudge, not a money
printer. (See §4.4 and §11/Q for the spiral-sweep gate; its sign is *stabilizing* at the ZLB and
credibility-gated to ~0 in the spiral regime, so it should help the floor, not threaten it — the sweep
confirms.)

**Commitment credibility stakes.** Honoring to the trigger → large credibility bonus. **Breaking** is
a maximal surprise: it routes through §5 with **no data-dependence excuse** (a commitment forfeits that
defense by construction — that's what makes it binding) and an amplified credibility scale. This is the
seam to the deferred two-sided `credCommitment` (§5.3).

### 4.3 Extraordinary — pre-absorbing the surprise

The pre-warning's only macro-engine job is to cut the stress pulse and credibility nick of the
deviation it warns about — the `extraordinaryRelief` factor in §5:

```ts
let extraordinaryRelief = 1;
if (prev.guidance.extraordinary && !used && surprise > 0) {
  extraordinaryRelief = config.extraordinaryReliefFloor; // e.g. 0.25 → 75% of the surprise absorbed
}
```

It multiplies **both** the stress pulse and the credibility hit — bracing markets softens the
volatility spike *and* the trust damage. That's "soften the blow" made literal. Where the path discount
is automatic and continuous, the extraordinary is a discrete, scarce, *pre-emptive* lever for genuine
emergencies you can't express as a smooth path revision. **Cry-wolf**: each use within a window raises a
fatigue scalar that weakens relief and adds a small standing stress/credibility cost; overuse →
fatigue→1 → relief→1 (no benefit) → the move hits at full surprise. Self-limiting.

```ts
extraordinaryRelief = 1 - (1 - config.extraordinaryReliefFloor) * (1 - crywolfFatigue);
```

### 4.4 Spiral safety — the critical constraint

Curve-follows-path raises the pass-through of any *easing* path into `longReal → blendedReal →
realRateGap → outputGap`, and commitments push `longReal` down harder. **This is the change that most
needs the ≥1000-seed re-sweep.** The danger is a "long-rate remote control" that floors the long real
rate and re-ignites demand artificially, or destabilizes the near-unstable deflation-spiral floor
(`docs/recessionary-bias-plan.md`). Guardrails, all congruent with the existing Fix-2 philosophy:

1. **Credibility gate, not bypass (primary defense).** Pass-through is `w = credibility × fgMult ×
   dilution`. In the deflation-spiral regime credibility collapses, so `w → 0` and the path stops
   transmitting — exactly when you'd want it to *not* hand the spiral a lever. This mirrors how
   `inflationExpectedShort`'s deflation breathe is credibility-scaled to add no new spiral gain at low
   credibility.
2. **Hard cap on path-driven long-real movement.** Cap how far the expectations leg alone may pull the
   long real rate below neutral via the path, independent of credibility — same `softClamp` idiom as
   `stressSpread`. The **"no free magic wand"** cap: a maximally credible easing path can shave the 10y
   by up to ~1.5%, never more.
3. **Asymmetry (recommended).** Cap easing-direction pull *harder* than tightening-direction. Talking
   rates *down* is the spiral-relevant, exploit-relevant direction; talking them *up* (cooling a boom)
   is safe and we want it potent.

**Re-sweep plan (hard merge gate).** Add a `spiral-sweep` variant where warmup/player publishes an
aggressive flat-low path and confirm `worstGap > −0.30` and `worstInf > −0.30` still hold at
`SWEEP_SEEDS=1000`. Re-run the +6pp disinflation probe with a *tightening* path to confirm the
disinflation lever isn't blunted. Curve-follows-path + commitment-exp-lift together touch both
`longReal` and `shortReal`; this is a non-trivial verification cost, not a free tuning change.

---

## 5. Credibility, incentives & anti-exploit

The unifying frame: every tool's credibility cost/benefit is a function of how far the action diverged
from what was communicated, scaled by how *binding* the communication was and whether the deviation was
*data-justified*. The design thesis is to fix the current incentive bug — a "hit" judged on the
player's own rate at one tick, with no cost to re-announce, is a self-fulfilling credibility ratchet
(announce "rate = current in 1q", hold, collect, repeat). **Credibility must be earned by being tested,
not by being right about your own decision.**

### 5.1 The surprise primitive, scored against the market

```
surprise = realizedMove − expectedMove
  where expectedMove = the policy rate the MARKET was pricing for THIS quarter,
        read off the market-implied forward curve at the front (0–3m) tenor.
```

Two anti-exploit properties: (1) measured against the **market**, not the player's own path — the
player moves the market baseline only *indirectly*, at credibility-scaled convergence speed, so they
can't zero surprise by "predicting" their own move; a perfectly credible bank that does what it said
sees `market ≈ path ≈ action` and enjoys near-zero surprise anyway. (2) The **same number drives both**
the financial-stress pulse and the credibility deltas — that's what makes the feature feel unified: the
volatility spike and the reputation hit are the same event.

> **Design tension, resolved.** Two readings of "expected" were considered: against the player's own
> published path (Transmission panel's framing) vs. against the market-implied curve (Credibility
> panel's framing). We adopt **market-implied for the credibility/anti-farming accounting** (it's what
> makes discipline bind and kills the self-fulfilling farm), while the **published path remains the
> object the player controls and the curve mean-reverts toward** (§4). The two are consistent: a credible
> player's published path *becomes* the market's expectation over time, so following your own credible
> path still yields ~0 surprise. The gap between path and market is the legibility/potency readout (§3),
> not itself the stress driver. This is a deliberate reconciliation of the two source proposals; the
> single open calibration question is convergence speed (§11).

### 5.2 The stress pulse (replaces the binary discount)

The old policy-rate stress leg used a binary "same-direction move → 70% off" discount plus a raw
move-magnitude pulse. Replace with a continuous, quadratic surprise pulse:

```ts
const rawSurprise = policyRate - expectedMove;            // signed, rate space
const surprise    = Math.max(0, Math.abs(rawSurprise) - config.surpriseDeadBand); // 25 bp pre-priced
const surprisePulse =
  config.financialStressSurpriseSensitivity * surprise * surprise * extraordinaryRelief;
```

Quadratic (big surprises spike disproportionately — house style and realistic). Sensitivity inherits
today's magnitude so calm-path behavior is unchanged. This is strictly richer than the binary discount
and removes the "any same-direction move is 70% free" loophole: follow the path → ~0 pulse; deviate in
the promised direction but *overshoot* → only the overshoot is surprising. The old `policyRateExcess` /
`policyRateDiscountFactor` legs are deleted; the reserve/discount-rate stress legs (which have no path to
be surprised against) keep their own dead-band pulses untouched. **Surprise is a quarterly event**
(decisions are constant across the 13 ticks), computed once at the first tick of the quarter — computing
it weekly was always slightly wrong; the dead-band masked it.

### 5.3 The two-sided credibility stock (foundation)

The three tools spend different reputations, so the credibility economy needs two stocks (this builds on
the deferred Phase 3 split in `docs/credibility-and-expectations-plan.md`):

| Field | Question it answers | Built/spent by |
|---|---|---|
| `credInflation`   | "Will they actually tighten to kill inflation?"   | hitting a *tightening* path; honoring a commitment under inflation pressure |
| `credCommitment`  | "Will they actually hold low / let it run hot?"   | hitting an *easing/hold* path; honoring a ZLB commitment that gets *tested* |
| `forecastCredibility` | "Do they hit their own rate forecasts?"       | hitting an *aged* published path; eroded by flip-flopping / over-revision |

A derived `credibility = clamp01(0.5·credInflation + 0.5·credCommitment)` is kept for the dozens of
existing read-sites (`markets.ts`, `chairmen.ts`, Phillips α, the **floored long-anchor weight** that is
the spiral guard — which must read `max(credInflation, credCommitment)`, never one side). **The whole
panel degrades gracefully to the single legacy scalar** if Phase 3 isn't in yet — read "the relevant
side, or the scalar as fallback" wherever the split appears. The two places where the split genuinely
matters (commitment honoring at the ZLB; the trivial-promise farm) are flagged `[needs Phase 3]` below.

### 5.4 Per-tool credibility accounting

**Rate path — CHEAP, data-dependent.** A Delphic forecast; deviating is allowed and often correct. Two
separate erosion channels:

- *(a) Realized-path error.* Each quarter compare what the path published *N quarters ago* said the rate
  would be *now* vs. the actual rate now — a true out-of-sample forecast score, not gameable like the
  one-tick check, because the path was locked N quarters back. Discounted by `dataJustification` (§5.6):
  missing an old forecast *because a shock hit* barely dents `forecastCredibility`; missing it with
  nothing to point to is a flip-flop and erodes fully.

  ```
  pathError = | policyRate(now) − pathPublishedThen.rateAt(now) |
  forecastCredibility -= forecastErrorCoef
       · clamp01((pathError − tolerance) / fullScaleBand) · (1 − dataJustification)
  ```

- *(b) Over-revision (dilution input, §5.... below).* Independent of accuracy: sharply revising the
  *published* path quarter after quarter raises `revisionIntensity`, which markets read as noise.

  Build is *slow* and asymmetric (build-slow / lose-fast), and only counts for forecasts ≥
  `forecastMinTestQuarters` old (too-recent forecasts aren't a real test):

  ```
  forecastCredibility += forecastBuildRate · indicator(pathError ≤ tolerance AND age ≥ minTestQuarters)
  ```

  `forecastCredibility` is the path's *potency dial* — it feeds the transmission weight (how 1:1 the
  market believes the next published path). It feeds the binding reputations only weakly (a good
  forecaster has *some* general credibility), to avoid double-spending.

**Commitment — EXPENSIVE, binding.** Honoring builds `credCommitment` **only while genuinely tested** —
the anti-farming crux at the ZLB. "Tested" = the unconstrained Taylor-rule rate has crossed to the *other
side* of the committed bound (the data is screaming at you to break the promise and you don't). Holding
rates at 0 when you *wanted* 0 anyway earns nothing. `[needs Phase 3]` for the side split; works on the
scalar too.

```
credCommitment += commitmentBuildRate · pressure   // pressure = how far the Taylor rate crossed the bound
```

Breaking a binding commitment is far more expensive than missing a forecast, scaled by how tested/credible
it was, with *less* data leniency than a forecast (the whole point of an Odyssean commitment is you don't
wriggle out on data) — but not zero (a pandemic-scale shock with an extraordinary announcement lets you
exit with reduced damage). State-contingent commitments largely sidestep the break entirely: *meet the
condition* and exit at full honor.

```
credCommitment -= commitmentBreakPenalty · (0.5 + 0.5·strengthAtBreak)
                                          · (1 − dataJustification · commitmentDataLeniency)
```

**Extraordinary — ONE-SHOT, cry-wolf cost.** Doesn't build credibility; pre-absorbs surprise (§4.3). Its
absorption fades with a decaying `extraordinaryUsageHeat`, and firing it when no real shock is present
(`dataJustification < cryWolfThreshold`) directly dents *both* reputations (you panicked the market for
nothing). Powerful exactly once per real crisis, self-limiting against spam.

### 5.5 Surprise → credibility (the immediate nick)

Distinct from the horizon evaluation, add an immediate continuous nick at the moment of deviation:

```ts
const surpriseCredHit =
  config.surpriseCredibilityScale * surprise * extraordinaryRelief * (1 - dataDependenceExcuse);
credibility = Math.max(0, credibility - surpriseCredHit);
```

Calibrated so a ~100 bp un-warned surprise costs a few pp — *smaller* than a full horizon miss, because
this is the *forecast* layer (a revised forecast is allowed to be wrong; it just shouldn't be whipsawed).
`extraordinaryRelief` softens it; `dataDependenceExcuse` (§5.6) gates it.

### 5.6 The data-dependence rule

The linchpin that makes "deviating is fine IF data-justified" mechanical. We want
`dataJustification ∈ [0,1]`: high when the macro environment *genuinely changed* since the path/commitment
was set, low when nothing happened and the player just changed their mind.

**The clean source is realized *exogenous* shocks, not endogenous outcomes** — the same discipline the
plan's Phase-4 amendment already establishes (defended-under-pressure bonuses must read exogenous shocks
so engineered slumps can't farm them).

```ts
dataJustification = softClamp01(
    wEvent  * eventShockMagnitudeSinceAnnounce     // |demand/supply/commodity| from active events
  + wInfl   * |inflationSurprise|                  // realized inflation vs the path's own implied inflation
  + wStress * exogenousStressDelta);               // sector/household micro-stress, NOT the player's own pulse
```

The decisive property: **`dataJustification` must not include anything the player's own policy directly
produced.** A self-engineered recession (hike hard → gap collapses → "see, the data justified my cut")
must score ~0. Concretely: use the exogenous event-shock channel; for stress use only sector/household
micro-stress (excluding the policy-shock pulse the player just generated); for inflation surprise compare
to the path's *own implied* inflation (a player who forecasts a recession and then causes one gets no
credit — their forecast already priced it). Conservative by design: it will sometimes under-credit a
genuinely good judgment call the model can't see — the right error to make, since over-crediting opens the
farm. The input weights are the single riskiest calibration (§11).

### 5.7 Over-communication dilution

Realistic (a bank that revises every meeting trains markets to ignore it) *and* defangs the credibility-
farming exploit (spamming tiny "hits"):

```ts
pathRevision = pathDistance(thisPath, prevPath);                 // RMS over the +1y/+2y/+3y nodes
pathRevision *= (1 − dataJustification · revisionJustifyRelief); // a justified revision counts less
revisionIntensity = revisionDecay · prev.revisionIntensity + pathRevision; // EMA, ~1y half-life
dilution = 1 / (1 + dilutionSensitivity · revisionIntensity);   // market weight on the path
```

`revisionIntensity` discounts the path's market weight (transmission consumes it) **and** caps
`forecastCredibility` accrual while thrashing. The player must navigate a real tension: *not* revising a
path the data invalidated means you'll miss it (and eat forecast-error damage); revising too often dilutes.
The sweet spot — "revise when the data moved, hold steady otherwise" — is exactly real data-dependent
communication. Re-anchoring the path to the new rate each quarter is **free** (not a revision); only
changing the `points` increments `revisionCount`. That line — honest rolling forecast vs. flip-flopping —
is the anti-farming boundary.

### 5.8 The exploit catalogue

| # | Attack | What kills it |
|---|---|---|
| 1 | **Self-fulfilling hit farm** (today's bug): announce "rate = current in 1q", hold, collect. | Hits no longer score against your own decision: accuracy judged on a path ≥2q old; building requires the forecast be *tested*; the farmable `forecastCredibility` is the *least* valuable reputation. |
| 2 | **Trivial-promise farm:** commit "hold ≥ 0%" to print `credCommitment`. | Builds **only while tested** (Taylor rate must cross the bound). `[needs Phase 3]` sharpens it; the "tested" gate holds on the scalar too. |
| 3 | **Revision-churn farm:** re-publish a slightly-better path each quarter. | Over-communication dilution: `revisionIntensity` rises, market weight collapses, accrual capped. Frequent revisers get a *weaker* tool. |
| 4 | **Engineered justification:** crash output, then cut and claim "data-justified." | `dataJustification` reads **exogenous** shocks + micro-stress only, excluding the player's own pulse and own-forecast-implied path. Self-inflicted slumps score ~0 → full cost. |
| 5 | **Cry-wolf spam:** fire the extraordinary lever every quarter. | Decaying usage-heat fades potency; firing with low `dataJustification` directly costs credibility. |
| 6 | **Long-rate remote control:** publish a perfectly credible "0% for 10y" to pin the 10y and juice the IS gap. | Spiral-gated: credibility is *spent*, capped, and diluted; the §4.4 hard cap saturates the long-rate pass-through; ≥1000-seed sweep gates the merge. |
| 7 | **Costless conjure-inflation:** at the ZLB commit "low-for-long" to lift expectations for free. | The lift is welded to `credCommitment` (accrues only when *tested*) and capped. "Hold 0" you wanted anyway builds nothing → no free inflation. |
| 8 | **Whipsaw with no announcement:** big surprise moves, never publish a path. | Surprise is scored vs. the **market** curve, which exists with or without a path. No path → market prices neutral/inertial → your move is maximally surprising. Silence is not a shield. |
| 9 | **Commitment-then-supersede laundering:** "supersede" a commitment to dodge the break penalty. | A break is detected by the threshold/date predicate, not by supersession bookkeeping. Replacing a live commitment with anything violating its bound triggers the break penalty regardless of dressing. |

---

## 6. Determinism, persistence & the hard-constraint accounting

Everything in the new shapes is **plain JSON** — no functions, no class instances, no `Date`. The
condition predicate is a tagged-union *value* evaluated by a pure switch in `step`. So
`serializeRun`/`deserializeRun` need only the version bump; the structural-clone round-trip is automatic.
This is the single most important property and the reason tagged unions beat predicate closures.

- **Deterministic ids.** Commitment ids must reproduce on replay, so **never** `Math.random()` /
  `Date.now()` / `crypto.randomUUID()`. Construct from the deterministic stream:
  `id = c${announcedAtWeek}-${seqWithinTick}`. (A state-resident monotonic counter is the alternative — Q.)
- **No PRNG coupling.** Path interpolation, commitment evaluation, and extraordinary expiry are
  deterministic functions of state + released stats; they never draw from `rng`/`noiseRng`, so the
  serialized PRNG positions stay consistent with `history`. Any stress pulse a surprise generates flows
  through the existing (deterministic) financial-stress machinery.
- **Released-only contingencies.** `ThresholdRelease` reads `unemployment`/`inflation` wired to the
  **released** series — both for hide-true-state and so the player's commitment resolves on the same data
  they see. (`outputGap` is excluded by default because true output gap is hidden — Q.)
- **Schema.** Bump `SCHEMA_VERSION 17 → 18` with a changelog line. The exact-version gate rejects old
  saves; born-defaults live only in `init.ts` / `founder.ts`: a flat standing path (`points: []`,
  `anchorRate = initialPolicyRate`, `revisionCount: 0`), empty commitments, null extraordinary, plus the
  new credibility fields (`credInflation`/`credCommitment` seeded from `initialCredibilityBonus`,
  `forecastCredibility ≈ 0.7`, `revisionIntensity: 0`) and `pressConferences: []` (§8).
- **Weekly engine respected.** Guidance is announced/superseded at quarter boundaries; surprise is a
  quarterly event computed once at the first tick; all per-quarter coefficients scale to weekly via `DT`.

### Structural caps the object model enforces (separate from transmission/credibility magnitudes)

| Knob | Default | Role |
|---|---|---|
| `pathMaxControlPoints` | `3` | cap on `points.length` |
| `pathHorizonsQuarters` | `[4, 8, 12]` | canonical +1y/+2y/+3y horizons the UI offers |
| `pathMaxRateDeviationPerYear` | `0.04` | bounds the long-rate lever; no "−10% next year" cartoon |
| `maxActiveCommitments` | `2` | cap on simultaneous commitments |
| `commitmentMinRate` | `-0.01` | floor on a committable rate (= `NOMINAL_YIELD_FLOOR`) |
| `commitmentMaxHorizonQuarters` | `20` | calendar/backstop ≤ 5y out |
| `extraordinaryWindowQuartersDefault` | `1` | brace window length |
| `extraordinaryCryWolfWindowQuarters` | `8` | cry-wolf lookback |

The existing guidance knobs (`guidanceHitBonus`, `guidanceMissPenalty`, the hit/miss bands,
`guidanceStressDiscount`, the supersede/miss stress pulses) are **retained and repurposed**, not deleted:
hit → forecast-credibility, miss/supersede → break accounting, discount → surprise absorption.
`expectationsMeanReversionYears`, `forwardGuidanceWeight`, and the chair-trait multipliers all survive
with current values (the reversion now governs only the uncovered tail), keeping calibration drift minimal.

---

## 7. UX / legibility / press-conference control surface

**Design rules:** one canvas, two curves (your path vs. market-implied — their gap is potency);
hide-true-state (both curves are market signals); low-friction default (the 90% case — nudge the path,
advance — is ~2 clicks); the path is a *standing object*, not a per-quarter form; editing is preview-only
until you advance.

### 7.1 The control surface — three nested layers

**Layer 0 — the canvas.** An interactive version of the existing tenor-axis yield-curve chart (X = tenor,
Y = %), promoted from the Markets tab to the Policy panel. Up to four series, all expressible as today's
`SeriesSpec`: market-implied forward (solid blue, always), your published path (solid green, always), your
pending edit (dashed bright green, while editing), predicted market response (dashed dim blue, while
editing). Control points are a few **draggable handles** at 1y/2y/3y plus a pinned read-only 0y = current
rate; linear between, flat past 3y (matching the engine's path model exactly). **Build the numeric
steppers first** (reusing the `RateRow` ±25bp pattern — deterministic, testable, keyboard-friendly); drag
(ECharts `graphic` + `convertFromPixel`) is the delight layer added second. If drag proves fiddly we still
ship.

**Layer 1 — commitment overlay** (collapsed, progressive disclosure): a one-line builder —
*"Commit to hold [at/below] [X%] until [unemployment ▾] [<] [5.0%] [or by {date} ▾]"*. The builder
**defaults to and visually privileges the threshold** (bigger, first, pre-selected); the date is a
secondary "or by" chip — baking "prefer state-contingent" into the affordance. The threshold dropdown only
offers released-stat variables. An active commitment draws as a shaded `markArea` band on the canvas;
dragging a handle through it shows a warning tint (you *can* publish a self-contradictory path, but it's
flagged). A plain-English restatement and a confirm step make it feel deliberate.

**Layer 2 — extraordinary** (a button, not a form): *"Pre-warn markets of an emergency move,"* enabled
only when the pending move is a large deviation from the implied curve. The reason dropdown is populated
from live `activeEvents` (a live pandemic event → "pandemic" pre-selected, copy reads "because of the
ongoing {event}"), giving the cry-wolf cost teeth. A thin depleting **cry-wolf meter** shows current
potency.

### 7.2 Cadence — the quarterly press conference

The advance button ("Next Quarter →") becomes **"Hold Press Conference →"**, the moment the path is
published/superseded (the engine already announces on the first tick of the quarter). The UI distinguishes
**re-affirm** (path unchanged, one click, free, counts as a *non-revision* for dilution) from **revise**
(path moved, shows the delta and a "this is a revision" note) — making the "don't thrash your forecast"
incentive legible. **One publish per quarter, at the boundary** — a separate mid-quarter "publish path"
button is rejected (it invites farming and breaks the decisions-held-constant determinism contract).

### 7.3 The potency gauge (legibility heart)

Two headline scalars beside the canvas: **(1) gap/potency** = signed distance between your path and the
market-implied curve across 1y/2y/3y, in bp ("your path sits 60 bp below market — that gap is your
guidance's remaining ammunition"); **(2) conviction** = how much of that gap markets are expected to close
next period (∝ credibility, inversely ∝ revision frequency), rendered as a labeled arrow. The UI reads
the *same* credibility scalar the engine uses — it does not invent its own potency math. A small
**"path vs. market over time" history strip** (the 2y point of each, plotted over time) makes convergence
visible: lines closing = guidance working; a credibility shock = lines springing apart. The single most
legible "is my guidance working?" view.

### 7.4 Predicted-response preview (client-side, advisory, never feeds the sim)

While editing, the dashed predicted line is a pure client-side linear estimate reusing the engine's gating:

```
predictedImplied(tenor) = implied(tenor) + effectiveWeight · (pendingPath(tenor) − implied(tenor))
```

It's labeled "estimate" and dimmed; it can drift from the real next-quarter result (noise, shocks) — fine
and realistic. A hidden one-quarter `step` for an exact preview is rejected (it would consume the PRNG /
diverge — a determinism hazard).

---

## 8. The local-LLM press-conference layer (separable later phase)

> **Superseded by §0.1 — read that first.** Per Andreas's refinement: the LLM is **deferred**; build
> the **annual** press conference now with **static templated questions** and a **pluggable question
> source** (future LLM swaps only the wording via the "context-minus-`question`" contract). The press
> conference is `PressConference → Question[]`, where **game logic** (not the LLM) decides the question
> count/topics, scaling with market-news volume. Drop §8.3's mechanical *stance-mapping* for the MVP
> (press-conference answers have no sim effect to start). **Keep** §8.1/§8.2/§8.4's determinism &
> storage discipline below — it's exactly how the deferred LLM (and the stored question records) must
> behave when they land. The data shape becomes: a `Question` object carries its context + a `question`
> string; a `PressConference` is `{ week, questions: Question[] }`; the question generator is
> `generateQuestion(context) → string`, static today, LLM tomorrow — documented at that call site.

The press conference is a **content/UX skin over the rate-path update**, and the LLM is a content
generator for that skin. **Neither is load-bearing for the sim.** The player still moves the same
mechanical levers; the LLM produces (a) the journalists' questions and (b) optional prose color. It is a
fully separable phase, ships behind a feature flag, and requires **zero changes to `step.ts`**.

One rule governs everything: **the LLM is a pure function from a stored prompt to a stored string, invoked
once at the finalize boundary, frozen into run state, and replayed from saves — never re-invoked.** If the
server is gone, every mechanic still works through the structured control surface; only the prose
disappears.

### 8.1 Architecture

```
src/llm/
  client.ts          // HTTP transport to the localhost MLX server — the ONLY place fetch() lives
  pressConference.ts // builds prompts, calls client, parses → PressConferenceRecord
  prompts.ts         // versioned prompt templates (PROMPT_VERSION)
  stance.ts          // PURE: maps a CONFIRMED structured stance → bounded mechanical modifiers
  health.ts          // availability probe + cached flag for graceful degradation
  types.ts           // record + transport DTOs
```

**Hard boundary: nothing in `src/sim/` imports from `src/llm/`.** The dependency arrow is `store → llm`,
identical to how the store already owns side-effects (`writeSlot`, `Date.now()`). Only `stance.ts` (pure,
no fetch) may be imported by the store.

**Transport** is a thin adapter (`client.ts`) over `fetch` to `http://localhost:<PORT>` with an
`AbortController` timeout (~8s), one retry, then degrade. We keep our own small `LlmRequest`/`LlmResponse`
DTO so the codebase is decoupled from the server's wire schema — matching the user's real MLX server
(likely OpenAI-compatible `/v1/chat/completions`) is a one-file change.

**Feature flag** (`llm.enabled`, default false). When false, no `src/llm/` module is ever invoked; the
press conference renders in structured mode (§8.4). Enabled-but-unreachable → same structured mode plus a
"press absent today" note.

### 8.2 Lifecycle — mechanics commit first, prose arrives late

The crux: the LLM call must **not** be inside the deterministic `step`/`tick` loop. Mapping onto the
finalize boundary where `Date.now()`/`writeSlot` already live:

```
finalizeQuarter (sync) ──► append {status:"pending", prose:null} record using the CONFIRMED stance
        │                    (mechanics are already correct and committed)
        ▼
buildSlot + writeSlot (sync) ── autosave is already valid & deterministic here
        │
        ▼ (async, off the critical path)
callLlm(answer-color) ─► resolve ─► patch prose, status:"complete" ─► re-autosave
                       └ reject/timeout ─► status:"degraded", prose:null ─► re-autosave
```

The quarter advances and saves **before** the LLM resolves; the prose is a non-blocking enrichment patched
in. A run is always loadable in a deterministic state even mid-call; a `pending` record on load is treated
as `degraded` and **never auto-re-invoked** (that would risk a different string than the original run saw).
The mechanics never depended on it.

### 8.3 Interview answers → mechanical effects

**Mechanical (affects the sim): only a small structured *communication stance*** the player sets via
explicit controls and confirms — never a raw LLM string:

```ts
interface CommunicationStance {
  emphasis: "hawkish" | "neutral" | "dovish";    // rhetorical lean vs. the published path
  confidence: "tentative" | "measured" | "firm"; // how strongly stated
}
```

These map to **bounded, sign-constrained** modifiers on the Credibility panel's existing accounting (never
new independent forces): (1) a **symmetric** `confidenceMult` on both the path-follow credibility accrual
*and* the miss penalty — "firm" amplifies both the reward for being right and the penalty for being wrong,
so it's a genuine stake, not a farm; (2) an **emphasis-contradiction** check — if `emphasis` is hawkish but
the published path is a cut, that contradiction is itself a small communication surprise, applying a tiny
credibility ding + stress nudge through the §5 surprise frame. **All stance magnitudes are intentionally
small** — a fraction of what publishing a different path does. The path is the lever; the press conference
is rhetoric *around* it.

**Pure narrative (no sim effect):** the questions, the player's free-text elaboration, the LLM's prose
summary, headline flavor. The free-text box is read by the LLM, never by the sim.

**Why structured controls, not free text:** if "type a hawkish paragraph" tightened policy, the mechanical
outcome would depend on the LLM's prose reading — non-deterministic, un-replayable, and the game becomes
prompt-engineering rather than central banking (against the CLAUDE.md "realistic-sim-not-gamey" value).
*Optional later sub-phase:* the LLM may return a structured `{emphasis, confidence}` classification of the
free text, shown to the player, who **confirms** it — laundering the non-determinism through storage +
human confirmation. Ship the manual enum picker first.

### 8.4 Determinism & graceful degradation

Treat every LLM output exactly like the existing `QuarterEvent` ledger — materialize once, persist as
data, replay from the save, never recompute:

```ts
interface PressConferenceRecord {
  week: number; promptVersion: number;
  questions: InterviewQuestion[]; playerAnswers: PlayerAnswer[];
  stance: CommunicationStance;                  // the CONFIRMED enums — what stance.ts consumed
  prose: string | null;                         // null if degraded/absent
  status: "complete" | "degraded" | "pending";
}
// RunState.pressConferences: readonly PressConferenceRecord[]  (append-only; born-default [])
```

The mechanical input to the sim is the **confirmed `stance` (two enums)**, captured at decision time and
riding inside the deterministic decision snapshot — *the sim is fully deterministic from this enum pair
alone and never calls the LLM*. `questions`/`prose` are pure display artifacts with **zero** effect on
`history` (strip them and the trajectory is byte-identical). On load: read them back, do not call the LLM.

*Why store text, not a seed + re-call:* local-model output isn't bit-stable across model swaps,
quantization, runtime, or hardware. Storing the *text* (a few KB/quarter) is the only robust guarantee —
the same reason `events` is stored verbatim and never recomputed.

**Degradation ladder** — mechanics never degrade, only prose does:

| Condition | Questions | Prose | Stance/mechanics |
|---|---|---|---|
| `enabled=false` | templated (always-on, deterministic) | none | manual enum picker — fully functional |
| enabled, server up | LLM-generated | LLM color | manual picker (+ optional LLM classify) |
| enabled, server down/timeout | templated fallback | "press absent" note | manual picker — fully functional |
| call fails mid-quarter | already shown | record → degraded | unaffected (already committed) |

A small deterministic template bank (keyed by topic tag, filled from released state + recent events) is
the **always-on baseline**, not just a fallback — so the press conference is a complete, shippable
experience with no LLM at all, and LLM question-gen is enrichment. Garbage/prompt-injected output is
rendered as plain text (never HTML), truncated — at worst ugly, never load-bearing.

### 8.5 Config

Transport settings (`enabled`, `baseUrl`, `timeoutMs`, `questionCount`, `maxRetries`) live in a **separate
runtime/UI config**, not `DEFAULT_CONFIG` (which CLAUDE.md treats as sim physics). The **stance-effect
magnitudes** (`pressStanceConfidenceMult`, `pressEmphasisContradictionCredDing`, `…StressPulse`) *are* sim
tunables and live in `DEFAULT_CONFIG` alongside the other guidance/credibility knobs, kept tiny. They touch
credibility/stress, and stress→`stressSpread`→`effectiveRealRate` is an indirect spiral path: **any
non-trivial stance-stress magnitude is spiral-relevant via `stressSpread` and must be in the ≥1000-seed
sweep.** Keeping them near-cosmetic is the safety margin.

---

## 9. Staged build plan

Each phase is independently shippable and adds value on its own.

1. **Engine first (no new UI).** Land `GuidanceState` with an empty/flat standing path; rewrite
   `expectedAvgShortRate` for curve-follows-path + the uncovered-tail revert; replace the binary stress
   discount with the surprise pulse; add the immediate surprise→credibility nick and the data-dependence
   excuse. Schema bump 17→18. **Gate: the ≥1000-seed spiral sweep with an aggressive-path variant + the
   disinflation probe.** This alone fixes the long-standing "guidance is neutered at long horizons" gap and
   is valuable with the *existing* control surface authoring a flat-ish path.
2. **Path UI.** The interactive two-curve canvas (steppers first, drag second), the potency gauge, the
   path-vs-market history strip, the press-conference *framing* of quarter-advance (structured mode, no
   LLM). `pendingFromMacro` now seeds from the standing path.
3. **Commitments.** The commitment object + tagged-union release, the long-rate tail-suppression channel,
   the ZLB inflation-expectations lift, the "tested" credibility accounting, the UI disclosure + band.
   **Re-gate the spiral sweep** (commitments push `longReal`/`shortReal` harder). Ideally lands with or
   after Phase 3 (`credCommitment`); degrades to the scalar otherwise.
4. **Extraordinary.** The pre-warning object + `extraordinaryRelief` on both stress and credibility, the
   cry-wolf fatigue, the UI button wired to live events.
5. **LLM press-conference layer.** Storage + schema field + manual-stance + templated questions (no LLM
   dependency at all) → the LLM client for questions and prose → optional LLM stance classification. Behind
   the feature flag, zero `step.ts` changes.

---

## 10. Hard constraints (must hold throughout)

- **Determinism.** All randomness from the single seeded PRNG (`mulberry32`); same seed + decisions →
  identical run. No `Math.random()`/`Date.now()`/`crypto.randomUUID()` in the sim. The LLM call is captured
  into stored run state (like `events`) and replayed, never re-rolled. Commitment ids are derived from the
  deterministic stream.
- **Weekly engine / DT.** Ticks weekly (`DT = 1/13`); player decides quarterly; per-quarter coefficients
  scaled to weekly. Guidance is announced/superseded at quarter boundaries; surprise is computed once per
  quarter.
- **Deflation-spiral stability.** The spiral is near-unstable; anything that lowers the long real rate
  (guidance → long nominal → `longReal` → IS gap) is spiral-relevant and must be re-swept at
  `SWEEP_SEEDS ≥ 1000`. **No tool may become a long-rate remote control** — the §4.4 hard cap + credibility
  gate enforce this.
- **Hide true state.** The player sees only released/market signals. The market-implied forward curve is a
  market signal (OK to show); commitment thresholds read released series; never leak true `inflationExpected`
  or true output gap.
- **No free magic wand.** Guidance must not costlessly pin long rates or conjure inflation. Discipline via
  surprise/credibility costs, over-communication dilution, the ZLB-lift caps, and the structural caps (§6).
- **Two-horizon expectations (shipped, Phase 1).** `inflationExpected` (long anchor, the spiral guard) +
  `inflationExpectedShort` (near-term, feeds displayed real rate and IS `shortReal`). The commitment lift
  routes through the *short* series only, keeping the anchor floor untouched.

---

## 11. Open questions for the human

1. **Surprise baseline — confirm the reconciliation.** Credibility/anti-farming scores surprise against the
   *market-implied curve*; the path is what the player controls and the curve reverts toward. The one
   calibration is **convergence speed** (how fast the market closes the path-vs-market gap at full
   credibility) — it sets both the potency arrow and how "surprised against" an early-tenure player can be.
   Expose it as a readable scalar for the UI?
2. **`dataJustification` input weights.** The single riskiest calibration. Needs a dedicated harness: a
   self-engineered slump must score ~0; a pandemic/supply event must score ~1. Build the
   engineered-recession-vs-exogenous-shock scenario before trusting the weights.
3. **Ship order vs. Phase 3 (`credCommitment`).** Land the forecast + dilution + data-dependence layers on
   the scalar first (safe, high-value), then the commitment heavyweight with Phase 3? Or land Phase 3 +
   commitments together?
4. **Spiral-cap asymmetry — confirm direction.** Easing-direction long-pull capped harder than tightening
   (makes "talk rates up to cool a boom" potent, "talk rates down" disciplined). Agreed, or symmetric for
   simplicity?
5. **ZLB inflation-exp lift magnitude / kill-switch.** Set ≤0.4 pp. The one genuinely new "conjure inflation"
   channel; it must survive the sweep as *stabilizing*. Gate the whole channel behind a config flag for the
   first ship?
6. **Commitment build/break asymmetry.** Proposed break ≈ 6× build ("build over years, lose in a day"). Too
   punishing for a sandbox where the player is *learning*? Possible chair-trait or difficulty knob.
7. **Threshold variables.** Restrict to `unemployment`/`inflation` (released) for cleanliness, or also wire
   `outputGap` to the analyst-estimate already surfaced? Leaning released-only.
8. **Commitment id source.** `c${announcedAtWeek}-${seq}` (zero new state) vs. a monotonic counter on
   `MacroState` (cleaner ids, +1 field). Leaning the former.
9. **Contradictory paths.** Allow the player to publish a path that *violates* an active commitment
   (flagged + costly, like signaling you might break your own word), or hard-block it? Leaning
   allow-but-flagged.
10. **Express "single target" shortcut.** Keep a "just promise a rate in N quarters" express mode (authors a
    flat path under the hood) for players who don't want to think about a curve? Low-friction win, but risks
    re-fragmenting the mental model back toward the MVP.
11. **Press conference: modal-in-front-of-advance vs. dedicated tab?** Modal keeps the ritual tight
    (recommended); a tab is calmer but easier to skip, undercutting the "guidance is a deliberate
    communication act" framing.
12. **MLX server wire format + port.** What endpoint/schema does your server expose (OpenAI-compatible
    `/v1/chat/completions` or custom)? `client.ts` is the single adapter; this is a one-file fill-in.
13. **How much should rhetoric bite?** Near-cosmetic (safer, deletable, no stance-stress sweep) vs. more
    load-bearing (more game-y, needs the spiral sweep). Recommendation: near-cosmetic.

---

## 12. Docs to supersede / edit

- **`docs/forward-guidance-modeling.md` — supersede entirely.** This document replaces it. Its option A
  (suppress mean reversion ∝ credibility × horizon) is realized as **curve-follows-path** (§4.1); its
  option B (lift near-term inflation expectations) is realized as the **ZLB commitment expectations channel**
  (§4.2). Either delete the old file or reduce it to a one-line pointer here.
- **`docs/credibility-and-expectations-plan.md` — edit the FG references.** The "Phase FG" entries (the
  re-scoped two-channel guidance fold-in, the anti-farming-discipline prerequisite, the guidance-moves-long-
  rates test) and the `credCommitment` (§4.2 / Phase 3) and exogenous-only "tested" accumulator (§4.4 /
  Phase 4) entries are now *realized* by this design. Update their status from "planned" to "designed —
  see `docs/forward-guidance-redesign.md`," and mark the anti-farming items "designed." Keep the doc as the
  home of the two-sided credibility *stock* mechanics; this doc owns how guidance *spends* them.
- **`docs/ARCHITECTURE.md` — edit the FG references.** Update the "Forward-guidance bookkeeping" /
  "Guidance evaluation" step descriptions (the single-announcement announce/supersede/horizon-hit model →
  standing-path + commitments + extraordinary, surprise-driven stress, aged-forecast credibility). Update
  the markets-pricing line (the `cred·forwardGuidanceWeight` blend → curve-follows-path). Replace the
  "Forward-guidance transmission gap (unfixed)" entry under *Known weak spots* with a pointer to this design
  (the gap is now addressed, pending build). Repoint the `forward-guidance-modeling.md` cross-references to
  `forward-guidance-redesign.md`.
