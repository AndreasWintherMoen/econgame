# Households tab — simulation analysis & redesign plan

*Analysis date: 2026-06-01. Method: code audit of `src/sim/households.ts` + the
publication/step/UI path, a 120-quarter headless trajectory dump to empirically
separate live vs. frozen fields, eight web-research passes on the real-world
behavior of each household quantity (FRED / BIS / OECD / NY Fed / Fed SCF / ECB +
the inequality-and-monetary-policy literature), and six design proposals each run
through an adversarial macro+codebase review.*

---

## TL;DR — the headlines

1. **Three of the nine columns are literally frozen for the entire game.** A
   30-year headless run with deliberate ±700 bp rate swings leaves **income share**,
   **variable-rate exposure**, and **debt/income (DTI)** *identical to the basis
   point* every quarter. DTI is even commented `// slow-evolving; held flat in
   Phase 7 v1`. Your instinct was exactly right — this is MVP scaffolding that
   never got wired up.

2. **The "inequality channel" the tab advertises does not exist.** The income-share
   column is labelled *"drives the inequality channel,"* yet measured inequality is
   mathematically incapable of moving: the shares are frozen, *and* the one part
   that is live — per-tier real income — converges to near-identical values across
   tiers (all five land at ~+71–77% over 30y), so the distribution never breathes.

3. **There is no household credit cycle.** In reality household leverage *builds* in
   low-rate booms and *deleverages* in busts (US DTI ran ~68% → 128% → ~85% of
   disposable income across the 2000s cycle). The sim's housing *sector* already has
   this cycle — but households' own DTI is nailed to its starting value, so the
   leverage that makes a household fragile to a hike never changes.

4. **The displayed "Debt service / income" is cosmetic.** It's a UI-only recompute
   disconnected from the number the simulation actually uses (which is a
   "deliberately reduced proxy" ~10× smaller). The player reads one number; the
   economy runs on another.

5. **A real consumption bug surfaced during the audit.** Per-tier MPC is multiplied
   into the *trend* growth rate, not just the cyclical part, so the bottom quintile's
   real consumption compounds ~2× faster than the top's forever (empirically +82% vs
   +35% over 30y). That's economically impossible — MPC should govern the short-run
   response to shocks, not permanent trend growth.

6. **The fix is mostly bounded, mean-reverting plumbing — and the biggest win is
   cheap.** Deriving a live inequality (Gini) readout from the income indices that
   *already* move, plus rebuilding the table into a published-only trends/heatmap
   view, is near-zero-risk and immediately makes the tab honest and useful. The
   richer dynamics (DTI credit cycle, countercyclical precautionary saving) are
   medium-effort and must respect the model's known near-unstable deflation spiral —
   the review flagged the specific calibration traps and double-counts to avoid.

**Recommended priority order:** P0 live-Gini + tab rework (small, do first) →
P1 unfreeze DTI as a credit cycle → P1 countercyclical precautionary saving →
P2 DSR unification → P2 evolving income shares → P3 drifting ARM exposure.

---

## 1. What the tab shows today

`HouseholdsTab.tsx` renders one table: five income quintiles (`t1` bottom …
`t5` top) × nine columns. Each row's data source:

| # | Column | Source | Status |
|---|--------|--------|--------|
| 1 | Tier name | `DEFAULT_TIER_PARAMS.name` | static (label) |
| 2 | **Income share** | `params.incomeShare` (3/8/14/23/52%) | 🔴 **frozen** |
| 3 | **Variable-rate exposure** | `params.variableRateExposure` (25/55/75/65/45%) | 🔴 **frozen** |
| 4 | **Debt / income (DTI)** | `TierState.debtToIncome` | 🔴 **frozen** (`held flat in Phase 7 v1`) |
| 5 | Debt service / income | `displayDebtServiceRatio()` UI recompute | 🟡 **cosmetic** (disconnected from sim) |
| 6 | Default rate | `TierState.defaultRate`, published monthly + noise | 🟢 live |
| 7 | Real income (YoY) | `TierState.incomeIndex`, published trailing-1y | 🟢 live (but barely diverges) |
| 8 | Real consumption (YoY) | `TierState.consumptionIndex`, published trailing-1y | 🟢 live (diverges *wrongly* — see §3) |
| 9 | Stress (calm/elevated/hot) | `TierState.stress` composite | 🟢 live |

The five `TierParams` driving everything — `incomeShare`, `initialDebtToIncome`,
`variableRateExposure`, `mpc`, `savingsRate`, `cyclicality`, `initialDefaultRate` —
are **all immutable structural constants**. The live `TierState` fields are
`incomeIndex`, `debtToIncome` (frozen anyway), `debtServiceRatio`, `defaultRate`,
`consumptionIndex`, `stress`.

How households feed the macro economy (two channels only):

- **Consumption → output gap.** `tierGapContribution` weights per-tier consumption
  growth by the (frozen) income share and adds it to the aggregate output gap via
  `tierConsumptionGapElasticity`.
- **Stress → financial stress.** Income-share-weighted tier stress feeds
  `financialStress`, which becomes a credit spread on the effective real rate.

A third coupling runs *inward*: the **housing sector's** evolving leverage
(`housingLeverageDeviation`) amplifies household defaults via the "double-trigger"
fragility multiplier — but households' own balance sheet never feeds back.

---

## 2. The audit: what's frozen vs. live (empirical proof)

I stepped the sim 120 quarters (30 years) from a calm seed, driving a deliberate
rate cycle (deep cuts → aggressive hikes, repeated) to force every channel to move
if it can. Min..max of each tier field over the whole run:

```
incomeShare      t1..t5: 3.0 / 8.0 / 14.0 / 23.0 / 52.0 %   — [FROZEN] every tier
varRateExposure  t1..t5: 25 / 55 / 75 / 65 / 45 %           — [FROZEN] every tier
debtToIncome     t1..t5: 0.40 / 0.90 / 1.60 / 1.40 / 0.70×  — [FROZEN] every tier
debtServiceRatio t3: 0.0000 .. 0.0152   (internal proxy — tiny, ~1.5% max)
defaultRate      t1: 2.0% .. 13.5% | t3: 0.6% .. 8.5% | t5: 0.1% .. 4.7%   — LIVE, cyclical
incomeIndex      all tiers 1.005 .. ~1.71–1.77   — LIVE but converge (≈no dispersion)
consumptionIndex t1: 1.82 | t3: 1.66 | t5: 1.35   — LIVE but diverge the WRONG way (§3)
stress           moves 0 .. ~3.5   — LIVE
```

Conclusions:

- **`incomeShare`, `variableRateExposure`, `debtToIncome` never move** under *any*
  policy. These are the three columns to bring to life.
- **`defaultRate` is the one genuinely good dynamic** — range and cyclicality
  (median tier ~0.6%→8.5%, bottom ~2%→13.5%) are within the right order of
  magnitude vs. real delinquency data (see §4).
- **`incomeIndex` moves but doesn't diverge** — all tiers grow ~the same, so even
  the live part of the distribution is effectively flat.

---

## 3. Bugs & artifacts found during the audit

### 3a. The "inequality channel" is inert
The income-share column is frozen *and* the live income indices converge, so the
income distribution the tab measures literally cannot change across a multi-decade
run. The label is currently false advertising.

### 3b. Long-run consumption diverges impossibly (real bug)
`consumptionGrowth = incomeBeta · incomeGrowth − …`, where
`incomeBeta = tierConsumptionIncomeBeta · (mpc / MEAN_MPC)`. With `MEAN_MPC ≈ 0.596`:

| tier | mpc | incomeBeta (applied to *all* growth, incl. trend) |
|------|-----|------|
| t1 | 0.95 | **1.116** |
| t3 | 0.80 | 0.940 |
| t5 | 0.45 | **0.529** |

Because this multiplier hits the **trend** income growth (identical across tiers),
the bottom quintile's real consumption compounds at 1.12× trend while the top's
compounds at 0.53× trend — *forever*. Over 30y that's +82% vs +35% (confirmed
empirically). That's not how consumption works: in the long run consumption growth
tracks income growth ~1:1 for every tier (otherwise the poor's consumption level
overtakes the rich's). **MPC is a marginal, short-run propensity out of *transitory*
income** — it should scale the *cyclical/shock* part of income, not the trend.
Fix: apply the MPC differential only to the deviation of income growth from trend
(`incomeBeta · (incomeGrowth − trendWeekly) + trendWeekly`), or split a trend term
(elasticity ≈1 for all tiers) from a shock term (MPC-scaled). This is independent
of the freezing issue and worth fixing regardless.

### 3c. Displayed DSR ≠ simulated DSR
`displayDebtServiceRatio()` recomputes a realistic-looking 5–15% figure for the UI
(DTI × blended rate + 200 bp spread), while the sim's internal `debtServiceRatio`
is a "deliberately reduced proxy" (~1.5% max for the median tier) used only for
delta-based stress/consumption. The two never reconcile; the number the player
reads drives nothing, and the number that drives the economy is never shown.

### 3d. True-state immersion leaks
`DTI` and `stress` are read straight from `currentMacro(run)` (true state) rather
than from the noisy monthly release path that CPI/unemployment/default use. Harmless
today because DTI is frozen and stress is coarse-bucketed — but the moment DTI
becomes a live cycle, this is a genuine leak of un-published true state, which the
project's immersion rule forbids.

---

## 4. How each quantity behaves in the real world

Condensed from the research passes; full sourcing in the appendix. "Implication"
is what a directionally-correct sim should reproduce (right sign, right lag, right
order of magnitude — not textbook precision).

### Income & wealth distribution (the inequality channel)
- **Levels:** US quintile income shares ≈ 3 / 8 / 14 / 23 / 52% — the sim's values
  are spot-on. Wealth is *far* more concentrated (top-1% ≈30%, wealth Gini ~0.85 vs
  income Gini ~0.48). The K-shape lives in portfolios: the top decile owns ~88% of
  equities; home equity is ~50% of bottom-half assets.
- **Dynamics:** income shares drift *glacially* (~+0.2 pp/yr secular top-share rise;
  only ±0.3–0.8 pp cyclical wobble). Wealth shares swing much more (asset-price
  driven). Recessions widen income inequality (bottom earnings most cyclical);
  tight labor markets compress it.
- **Monetary link:** a contractionary shock **raises** income inequality
  (Coibion "Innocent Bystanders": +100 bp → 90th-pct income +~4%, 10th-pct −~5% at a
  ~2–4yr horizon); easing compresses it via the jobs channel. The *wealth* channel
  can push the other way (QE lifts top-heavy equities). Euro-area QE *net reduced*
  inequality (jobs channel dominated).
- **Implication:** don't bolt on a secular trend; let the **cyclical** wobble emerge
  from the per-tier income indices that already exist, plus a small K-shaped equity
  tilt. Magnitudes are single-digit-% per 100 bp at a multi-year lag — coloring, not
  a macro driver.

### Household DTI / leverage (the credit cycle)
- **Levels/range:** US household debt ~68% (1980) → **128% (2007)** → ~85% of
  disposable income (2019+); 100–235% across advanced economies (Norway ~236%,
  Australia ~223% vs US ~100%).
- **Dynamics:** slow, **asymmetric** stock. Build-up up to **+6–8 pp of income/yr**
  in a sustained boom; deleveraging **~half as fast (−3–4 pp/yr)**; DTI-gap half-life
  ~5–7 years. The dominant 2014–24 deleveraging mechanism was the **denominator**
  (nominal income outpacing flat debt), *not* charge-offs.
- **Monetary link:** rate cut → (1–3 yr lag) house-price & credit boom → DTI stock
  rises slowly; rate hike → DTI drifts down ~1–4 pp/yr. The debt-*service* ratio
  responds faster than the stock.
- **Implication:** unfreeze DTI as a **slow, bounded, mean-reverting** stock,
  coupled to the housing sector's existing credit cycle, with an income-dilution
  term. This is the single highest-realism household change available.

### Fixed vs. variable (ARM) mortgage mix
- **Levels:** the *outstanding stock* variable share ranges from US <10% (30y-fixed
  outlier) to Norway ~95%. The *new-origination* ARM flow is far more volatile
  (US ~3% in 2009 → ~21% in 2025).
- **Dynamics:** **flow moves fast, stock moves slow.** Flow responds to the
  FRM-vs-ARM spread measured against a **trailing ~3-year average** (NY Fed: explains
  ~80% of US ARM-share variation — households need *sustained* low adjustable rates).
  Stock lags flow by years via the rolloff rate (≈1/fixation term).
- **Monetary link:** tightening (steeper/higher curve, wider spread) raises the new
  ARM share; easing raises the new-fixed share. Transmission speed runs through the
  *stock*: high variable share → fast, large pass-through.
- **Implication:** split into a slow **stock** chasing a **flow** target that's a
  function of the (smoothed) curve slope; make the rolloff/fixation a per-country
  trait. Lowest-priority refinement; self-damping and safe.

### Debt-service ratio (DSR)
- **Levels:** US aggregate ~9.5–13.5% band (peak 15.85% in 2007, low 9.08% in 2021).
  Cross-country ~6–15%, read relative to each country's mean.
- **Dynamics:** grinds rather than jumps (stock concept). Full-cycle swing only
  ~3–4 pp over a *decade*. Crucially fell **despite** the GFC recession (debt stock
  shrank faster than rates). Steady-state sensitivity only **~0.4–0.6 pp of DSR per
  1 pp of rate** — amortization damps it.
- **Monetary link:** size & lag set almost entirely by variable-rate share. US
  ~90% 30y-fixed → 500 bp of 2022–23 hikes lifted DSR only ~1–1.5 pp over 2–3 yrs
  (lock-in). Variable-rate countries (Norway/Australia) pass through in 1–3 quarters.
- **Implication:** make DSR a **stock with a slow effective rate** that mean-reverts
  toward the policy rate at a speed set by variable-rate exposure — that's what
  produces the right lag. Then *show that same number* (kills bug 3c).

### Default / delinquency
- **Levels:** mortgage stock delinquency ~1.5–2% normal → **11.5% GFC peak** (≈6–7×).
  Subprime/bottom-tier runs 5–10× prime and can hit ~25–30% in a crash; prime barely
  moves. Credit-card charge-offs ~3–4% → ~10.5% peak.
- **Dynamics:** **strongly asymmetric** — near-vertical rise (doubles in 2–4
  quarters), multi-year grind back down (mortgage recovery half-life ~2–3 yrs; the
  2010 peak didn't normalize until ~2018). **Unemployment/income is the dominant
  driver**, house prices the "double trigger," rate/DSR the smaller trigger.
- **Implication:** the sim's mechanism is **directionally right already** — keep the
  fast-up/slow-down asymmetry and the housing double-trigger; make the *down*-leg
  slower (recovery half-life ~2–3 yrs); keep the direct rate term small and gated by
  variable-rate exposure, route the big swings through the output gap. Tune
  multipliers, not structure.

### Personal saving rate (precautionary)
- **Levels:** US aggregate ~5–8% normal (2–10% range; ignore the COVID 30% outlier).
  By quintile: bottom two **dissave** (negative), middle ~0–5%, top ~20–35% —
  matching the sim's MPC/savings ladder shape.
- **Dynamics:** **countercyclical** with a short lag — rises **+2–4 pp** in a
  recession (IMF: +2.3 pp in the GFC, >40% from labor-income uncertainty), falls in
  booms; unwinds over 1–2 yrs.
- **Monetary link:** *direct* rate→saving elasticity is **weak and sign-ambiguous**
  (~−0.1 to −0.4, often insignificant). The strong link is **indirect**: hikes → gap
  → unemployment risk → precautionary saving.
- **Implication:** unfreeze `savingsRate` as a slow tier state driven by the
  (negative) output gap, credit-constrained at the bottom. **This is a contractionary
  positive-feedback loop (paradox of thrift)** — bound it hard.

### MPC heterogeneity
- **Levels:** annual MPC ~0.2–0.25 (top) to ~0.55–0.7 (bottom) — a **2.5–3×** spread,
  liquidity the strongest predictor. Aggregate MPC is **countercyclical** (~20–30%
  higher in recessions as more households hit constraints — Gross-Noto-Wang).
- **Implication:** the sim's `mpc` ladder (0.95→0.45) is a fine ~2× shape (slightly
  compress to ~0.7→0.25 for a truer 2.5–3× spread) — but see bug 3b: it must scale
  the *shock* response, not trend growth. A cyclical-MPC lift is a nice-to-have,
  deferred.

### Income/consumption divergence across quintiles ("K-shaped")
- **Earnings cyclicality is U-shaped, not monotone:** the bottom (jobs/hours) *and*
  the top (capital/bonus) are most cyclical; the upper-middle is most insulated. GFC:
  10th-pct earnings −25 log pts, 90th −8, top-1% −27.
- **Disposable income** is only weakly cyclical (transfers cushion the bottom);
  **consumption** is K-shaped but the per-year growth gap is modest (~0.3–1 pp/yr),
  compounding over the recovery.
- **Implication:** the sim's monotone `cyclicality` (1.4→0.7) is right for
  bottom-vs-middle but **wrong for the top** — t5 should be *more* cyclical than t4 if
  its income carries a capital/equity kicker. Add asymmetric (slower) bottom-tier
  recovery (scarring) for a true "K." Both deferrable.

---

## 5. Recommendations (prioritized, with the review's corrections baked in)

Each item below already incorporates the adversarial review — including the specific
calibration traps and double-counts it caught. Every dynamics change must clear the
project's standing bar for spiral-adjacent work: a **≥1000-seed sweep** plus the
`scenarios.test.ts` trajectory harness, confirming no deep-recession seed diverges
and recession frequency doesn't rise. Ship each behind its own config flag.

### P0 — Live inequality readout + tab rework *(small, do first, ~zero instability risk)*
The income indices **already diverge** across tiers, so a Gini derived from them
moves immediately with no new dynamics:
- Add `MacroState.householdGini = giniFromShares(sᵢ)` where
  `sᵢ = incomeShareₐₙ𝒸ₕₒᵣ,ᵢ · incomeIndexᵢ / Σ` — a pure function of existing state.
- Publish `householdGini` (+ existing per-tier figures) via the **noiseRng** stream.
- **Rebuild `HouseholdsTab` to read only from releases** (removing the
  `currentMacro` reads of `stress`/`debtToIncome` — fixes leak 3d). Add: an
  income-share-weighted aggregate summary row (trailing-1y, matching `TopBar`),
  ECharts time-series for the published series, and a 5-tier × time DSR/stress
  heatmap. Hoist the calm/elevated/hot thresholds (currently triplicated across
  Households/Sectors/Markets tabs) to one shared constant.

This alone makes the "inequality channel" observable and the tab a *history* tool
instead of a static snapshot — the highest realism-per-effort move on the board.
(Fix bug 3b at the same time — it directly improves what the Gini measures.)

### P1 — Unfreeze DTI as a household credit cycle *(medium)*
Replace `debtToIncome: tier.debtToIncome` with a slow, bounded, mean-reverting
update built from existing deterministic signals. Four forces:
1. **Credit impulse**, coupled to the housing sector's *deviation-from-trend* credit
   flow: `gain · creditAppetiteᵢ · (housingSector.creditGrowth − trendWeekly) · dti`.
   ⚠️ **Use the deviation, not raw `creditGrowth`** — raw `creditGrowth` is a small
   *positive* number in steady state (it offsets trend to keep sector leverage
   stationary), so feeding it raw biases every tier's DTI upward forever. Scale
   appetite by `initialDebtToIncome` relative to mean (housing-leveraged middle
   tiers lever up most), **not** by variable-rate exposure (that governs pass-through
   speed, not borrowing appetite — using it would make the net-saver top tier lever
   up almost as much as the median, which is backwards).
2. **Mean reversion** to `initialDebtToIncome` (the primary stabilizer; ~5–7 yr
   gap half-life).
3. **Income dilution** `−gain · max(0, incomeGrowth) · dti` — passive deleveraging
   as nominal income grows (the dominant real-world mechanism; `incomeGrowth` is
   already weekly, so do **not** multiply by DT again).
4. **Downside deleverage** (charge-offs + income stall, fires only when gap<0) for
   the bust-faster-than-boom asymmetry.

Bound with an **asymmetric band** around the anchor — ⚠️ `softClamp(x, soft, hard)`
is symmetric about 0 and *cannot* produce an asymmetric band around a nonzero
anchor; use the sectors' `softFloor` construction (floor up from the lower band,
mirror down from the upper), floor ratio ~0.6 / ceil ratio ~1.45.

Couple DTI to the economy **only** through the existing internal-DSR path; keep
`householdDtiDefaultFragilityGain = 0` so defaults stay housing-led (no double-count
with the housing double-trigger). Keep `initialDebtServiceRatio` anchored to the
*frozen* initial DTI (or the stress/default deltas lose their reference). The
displayed DSR inherits the cycle with **zero UI change**. Publish DTI as a
lagged/noisy monthly release (fixes leak 3d). Calibrate to **+0.06–0.08/yr** build-up
in a sustained-easing run, ~half-to-faster deleverage in a bust.

### P1 — Countercyclical precautionary saving *(medium, gate hardest)*
Add `TierState.savingRate`, seeded to `params.savingsRate` (so the first step sees
Δ=0). Each week:
`desiredBump = min(maxBump, gain · max(0,−gap) · cyclicalityᵢ · liquidityCapᵢ)`,
partial-adjust toward it (~1–1.5 yr half-life), and subtract the resulting ΔsavingRate
from `consumptionGrowth`. That drag feeds the **existing** `tierGapContribution`
channel — no new step-site wiring.
- ⚠️ Credit-constrain the bottom (`liquidityCap` small for t1/t2 — they can't run up
  precautionary buffers), which is *both* realistic and the main damping.
- ⚠️ **No direct real-rate term** on the saving target (the rate→cash-flow cut is
  already in the `dDebtService` term — adding it double-counts).
- ⚠️ **Do not** swap the dynamic `savingRate` into `computeDebtServiceRatio`'s
  savings-income term — keep `params.savingsRate` there, or a recession-driven saving
  rise spuriously cuts debt service and cancels the precautionary drag.
- ⚠️ Calibrate the gain against the actual share×cyclicality×cap product to hit a
  **+2–4 pp aggregate** swing at gap≈−3% — the naive 0.6 only yields ~1.3 pp; start
  conservative and re-check stability at the final (higher) gain. Prefer a smooth
  saturating form (`tanh`) over a hard cap to avoid a visible kink in deep-recession
  seeds.

This is the dangerous one (paradox-of-thrift loop) — the quantified loop gain is
small (well inside the ±0.20 output-gap soft clamp) but the spiral is near-unstable,
so sweep it and confirm it doesn't eat the credibility anchor's headroom.

### P2 — DSR unification *(medium)*
Replace the instantaneous `dti × policyRate` with a slow per-tier **effective-rate
stock** that reprices toward the policy rate at a speed set by variable-rate exposure
(US-style ~3–7%/yr vs Norway-style near-instant) — this is what produces the realistic
lag. Define DSR = amortization term + interest term (effective rate + spread) − a
saver offset sized so net-saver t5 doesn't become a new hike-stress source. **Delete
the cosmetic UI recompute** and show the same published number that drives stress,
consumption, and defaults. Re-tune downstream coefficients by **delta-matching on a
fixed seed** (not by ad-hoc divide-by-N rescaling). Target band ~9.5–13%.

### P2 — Evolving income shares *(medium)*
Derive a live share from the income indices: `effIndexᵢ = anchorᵢ · (1 + gain·(income
deviation from the weighted-mean index) + equity tilt)`, normalize to sum to 1,
partial-adjust. Use the **gain<1 deviation form** (the raw `anchor·index/Σ` form has
gain=1 and lets an outperforming tier's share asymptote toward 1 over decades).
⚠️ The K-shaped equity tilt **must** measure equity against a *co-drifting* reference
(a slow EMA) — equity has no stationary level (it drifts ~8–10%/yr nominal forever),
so a fixed baseline saturates the tilt into a constant offset. Keep `MEAN_MPC` and
`householdStressAvg` on the **anchor** shares (they're calibration normalizers, not
distributional readouts); switch only `tierGapContribution` and the Markets-tab
aggregate to the live (prev-tick) shares.

*Note:* the review ranked this **below** DTI/saving because the per-tier income/
consumption YoY columns (and the P0 Gini) already deliver most of the *visible*
inequality movement — the frozen headline share is a wart, but a cosmetic-adjacent
one once the Gini is live.

### P3 — Drift ARM (variable-rate) exposure with the rate regime *(small)*
Split `variableRateExposure` into a slow **stock** chasing a **flow** target driven
by the smoothed curve slope. ⚠️ Use a true **~3-year trailing window** (12 quarterly
samples or 156 weekly — *not* a 12-week buffer, which is ~3 months and makes the flow
jumpy). ⚠️ Set the neutral slope to the **calm steady-state** value (the standing
term premium ~80 bp, auto-computed from config), not the run-start value, or the
stock drifts up forever once policy settles at neutral. Default rolloff ~4%/qtr
(~4yr half-life), a per-country procedural draw spanning US-fixed → Norway-floating.
Self-damping and safe; ship *after* the DTI unfreeze so the DSR column inherits both
the slow exposure cycle and the fast rate response. Texture, not a decision lever.

---

## 6. Suggested build order

```
Phase A (P0)   Live Gini + tab rework (read from releases, time-series, heatmap,
               aggregate row) + fix consumption-trend bug 3b.   ← honest & useful, ~0 risk
Phase B (P1)   Unfreeze DTI as a slow credit cycle.             ← the big realism win
Phase C (P1)   Countercyclical precautionary saving.            ← gate hardest (spiral)
Phase D (P2)   DSR unification (effective-rate stock + show the real number).
Phase E (P2)   Evolving income shares (income-index-derived + equity tilt).
Phase F (P3)   Drifting ARM exposure (per-country transmission speed).
```

Each phase is independently shippable behind its own flag. Phases B/C/D compound:
once DTI moves *and* DSR is a proper stock, the debt-service column becomes a genuine
leverage-cycle fragility gauge, and the housing-LTV lever gains a visible, lagged
consequence on the household balance sheet — a real macroprudential feedback the tab
currently cannot show.

---

## Implementation status

- **Phase A — DONE (2026-06-01).** Shipped as *pure observability*, no change to
  economic behavior. Added always-on published household-distribution levels
  (income Gini, live per-tier income shares, DTI, stress) on the noisy release
  stream; rebuilt the tab to read only from releases (closing the DTI/stress
  true-state leak); added an aggregate summary strip, a tiers × quarters stress
  heatmap, and trend charts (Gini, shares, default, DTI, income, consumption);
  hoisted the calm/elevated/hot thresholds to a shared `stressBucket`. The live
  Gini is correct but moves *subtly* today (the income-cyclicality dispersion is
  small) — Phase E is what makes it visibly breathe.
- **Phase B — DONE (2026-06-01).** Two isolated, separately-verified commits:
  - **B1 (consumption-elasticity fix, 3b):** MPC now scales only the cyclical
    deviation of income from trend, so consumption tracks income trend ~1:1 (was
    0.7×, which drifted the consumption/income ratio down over decades and made
    the bottom tiers' consumption diverge upward). The aggregate *cyclical*
    response is unchanged, so the recessionary-bias sweep is identical to baseline.
  - **B2 (DTI credit cycle):** `TierState.debtToIncome` is now a slow, bounded,
    mean-reverting stock. The build-up impulse rides the housing sector's net
    credit growth (`creditGrowth − trendWeekly`, ≈0 in calm — no steady-state
    drift, and the LTV lever flows through); mean-reversion (~5yr half-life) is the
    primary stabiliser; a soft band (±45% of anchor) bounds it. DTI feeds the
    economy ONLY via the internal debt-service path (no DTI→default term — the
    housing-leverage double-trigger already owns that). **Tuned conservatively**
    per project preference: a sustained −300bp boom builds the middle tier's DTI
    only ~+0.045/yr (below the +0.06–0.08/yr real-world range). A **1000-seed**
    ON-vs-OFF sweep is identical (deep>5% 215/1000, spiral floor −9.12% both) —
    zero macro disturbance. In-app, t3 DTI rode housing leverage (1.19→2.30) over
    a warmup from 1.51→1.85.
  - Deferred refinements: the income-dilution term and an explicit
    bust-faster-than-boom asymmetry (the housing-credit signal already gives both
    directions); per-tier `creditAppetite` is derived from `initialDTI / mean`
    rather than a new param.
  - **Design decision (2026-06-01): DTI is a household-FRAGILITY channel, not a
    strong macro driver — by choice.** It moves DTI/DSR/defaults/stress and makes
    a leveraged economy more fragile when hiked (proven by a connectivity
    regression test: a levered arm shows higher t3 debt service / defaults /
    stress under a hike than a frozen-DTI arm). But its output-gap footprint is
    intentionally small (~0.03pp per seed; defaults diverge ~0.5pp), which is what
    keeps it from disturbing the working macro sim. We deliberately did NOT add a
    Mian-Sufi "levered losses" demand channel (deleveraging → larger GDP drag);
    that was offered and declined in favour of the conservative fragility-only
    design. So the small GDP effect is intended — do NOT "fix" it as a bug.
- **Phase C — DONE (2026-06-01). Countercyclical precautionary saving (the
  paradox of thrift).** `TierState.savingRate` rises above its structural baseline
  in downturns (one-sided in the negative output gap × tier cyclicality ×
  `liquidityCap`, tanh-saturating at `precautionarySavingMaxBump`,
  partial-adjusting ~1.2yr half-life, mean-reverting to baseline as the gap
  closes). The bottom tiers are liquidity-constrained (`liquidityCap`
  0.15/0.35/0.7/1.0/1.0) so the precautionary rise — and its drag — concentrates
  in the middle/upper tiers. Two effects: (1) the rising saving cuts the displayed
  consumption index (`precautionarySavingConsumptionBeta`); (2) **unlike DTI, this
  one is meant to move GDP** — a direct, level-based `precautionarySavingGapElasticity`
  drag (excess saving = demand withdrawn) persistently depresses the output gap.
  This was necessary because the existing consumption→gap channel is growth-based
  and only feels the *transition*, so without the level drag the channel was a
  near-no-op (the DTI lesson). `computeDebtServiceRatio` keeps using the frozen
  `params.savingsRate` (NOT the dynamic state) — wiring the dynamic rate there
  would double-count the rate→cash-flow channel. No direct rate→saving term (it
  arrives via the lagged gap). Per-tier saving published (noisy); surfaced as a
  summary KPI + a by-tier chart.
  - **Calibration (swept, then chose with headroom):** gain 1.2 ⇒ ~+2.5pp
    aggregate saving swing in a moderate recession (cf. IMF +2.3pp in the GFC);
    gap-elasticity 0.2 ⇒ a −3.5% recession runs ~0.3–0.7pp deeper, and the
    full-config (events ON) 5th-pct spiral floor moves −9.67% → −10.38% (deepest
    −14.06% → −14.84%). Swept 0→0.7: behaviour is smooth/monotonic (no cartoon
    blow-up — the per-tier maxBump saturates the drag), and 0.2 leaves headroom vs
    the near-unstable spiral while still being a clearly visible amplifier. Easy to
    dial up (`precautionarySavingGapElasticity`) if more bite is wanted.
  - Deferred: cyclical MPC lift (Gross-Noto-Wang ~+20–30% MPC in recessions).
- **Phase D — DONE (2026-06-01). DSR unification.** The internal `debtServiceRatio`
  was a "deliberately reduced proxy" (~1% for the median tier) that drove
  stress/defaults/consumption, while the tab showed a *different*, cosmetic
  UI recompute (~10%). Now there is ONE realistic DSR that is both shown and used:
  `DSR = dti·dsrAmortizationRate` (principal — a rate-independent floor) `+
  dti·(effectiveRate + spread)·dsrInterestScaler` (interest) `−
  savingsRate·policyRate·dsrSavingsIncomeScaler` (savings income; deposits float
  fast). New `TierState.effectiveRate` is a slow-repricing stock (per-tier reprice
  speed scales with variable-rate exposure) — the fixed-rate "lock-in" lag. Levels
  land in the real-world band (t1 ~3% / t3 ~12% / t5 ~5%), t5's DSR *falls* on a
  hike (net saver — not a new stress source), and the effective rate lags policy.
  The cosmetic `displayDebtServiceRatio` recompute is deleted; the published
  `tierDebtServiceRatio` is shown in the snapshot, the aggregate KPI, and a new
  by-tier chart.
  - **Two consequences, both intended/realistic:** (1) the amortization floor
    means leverage costs something even at the ZLB, so the Phase-B DTI cycle now
    has *real teeth* on stress/defaults (the new DSR is ~25× more DTI-sensitive
    than the old proxy) — partly addressing the "DTI barely matters" point.
    (2) Because DSR is leverage-dominated, a *sustained* hike can pull DSR back
    *below* baseline as households deleverage (debt shrinks faster than the rate
    rises) — the GFC pattern; the near-term pass-through still raises it.
  - **Recalibration:** the three DSR-consuming coefficients were rescaled for the
    ~10× larger DSR — `tierStressDebtServiceWeight` 80→15, `tierDefaultStress`
    0.4→0.05, `tierConsumptionDebtServiceBeta` 1.5→0.15 — chosen to keep
    stress/default/consumption magnitudes sane (no single factor preserves both the
    rate and DTI channels, since the amortization floor changes their balance). The
    events-ON spiral sweep is essentially unchanged (passive deep 19/80, 5th-pct
    floor −10.39% vs the Phase-C −10.38%).
- **Phase E — DONE (2026-06-01). Evolving income shares + K-shaped asset tilt.**
  Income shares stop being frozen: `TierState.incomeShare` is now a live, bounded
  simplex. Each tier's target = `anchor · (1 + shareDivergenceGain·incomeDeviation
  + shareAssetTilt·assetExposure·equityGap)`, normalized to sum to 1, partial-
  adjusted (~1yr). Two channels: (1) **labour-market** — when a tier's real income
  diverges from the mean its share shifts (a boom lifts the high-cyclicality bottom
  → inequality narrows; a slump widens it); (2) **K-shaped asset tilt** — an equity
  boom shifts share to the equity-owning top (capital income), a crash reverses it.
  They *oppose* in booms (jobs compress, assets widen), as in reality. So the
  headline **Gini finally breathes** — and now responds to the stock market, making
  the "QE/asset booms help the rich" channel legible.
  - **The equity signal must be stationary** (equity is a random walk with drift,
    no level anchor). Used a slow equity EMA as a trend reference and subtracted the
    constant EMA-lag bias (`shareEquityGapBias`, calibrated to the measured calm
    steady-state gap ≈0.24) so the signal is ~0 in calm and only deviates in
    booms/busts. One-tick-lagged (prev markets) — no same-tick loop.
  - **Calibration:** tilt 0.7 / divergence-gain 0.6 / ~1yr adjust gives a visible
    but realistic swing — a big asset move shifts the top share ~±1pp and the Gini
    ~±0.007; in-app the Gini ranged ~0.444–0.452 over a warmup and correlated ~0.42
    with the equity gap. (Started gentler at 0.2/0.5/2yr; too subtle and barely
    tracked equity, so per project preference the asset channel was made the
    dominant, responsive one — still realistic, income-share swings stay ~±1pp.)
  - **Feedback + coupling:** `tierGapContribution` now weights by the LIVE
    (prev-tick) share (a shift to the low-MPC top softens aggregate consumption — a
    mild, stabilising touch); `MEAN_MPC` and `householdStressAvg` deliberately stay
    on the anchor (calibration normalizers, not distributional readouts). Published
    `tierIncomeShares` + `householdGini` now read the state (the old derived helper
    is gone). Spiral sweep unchanged (passive deep 19/80, floor −10.39%) — a pure
    redistribution simplex doesn't disturb the macro.
  - Deferred: a separate top-tier capital-income cyclicality (the very top's income
    is bonus/market-driven and should swing more in busts) — a noted refinement.
- **Phase F — VOIDED (2026-06-01).** Drifting the per-tier variable-rate exposure
  *within a game* is the lowest-value item: the real story is the **cross-country**
  variation (US ~90% fixed vs Norway ~90% variable), which is structural and barely
  moves over decades; the outstanding-stock share crawls. The frozen per-tier values
  already serve as "this country's profile." The only worthwhile version would be a
  **per-country procedural trait** (different runs feel like the US vs Norway — fast
  vs slow rate transmission), which is a world-gen feature, not a within-game
  dynamic — parked as optional polish, not done.

## Deferred — stock-market valuation anchor (flagged 2026-06-01, revisit after playtesting)

Today equity (`stepEquity`, `src/sim/markets.ts`) is a **random walk with drift**:
`return = drift + equityGapBeta·Δ(output gap) − equityRateBeta·Δ(real long rate) +
noise`. It reacts to *changes* in the economy and rates (an improving economy and
falling rates lift it) but has **no fundamental level anchor** — the price can wander
away from what the economy justifies and never mean-revert. Short-run-realistic
(real indices ≈ random walks) but missing the long-run valuation anchor.

**Proposed enhancement** (Andreas asked about this 2026-06-01; do after Phase A–E
playtesting): give equity a **fair value** tied to the economy — earnings ∝ real
output, discounted by the real rate (low rates ⇒ higher fair value) — and add a
gentle mean-reversion of the price toward fair value. Benefits:
1. The equity *level* tracks the economy, not just its changes.
2. Enables **overvaluation → correction** (bubbles burst) and undervaluation →
   recovery — a real, readable market dynamic.
3. Makes the Phase E inequality equity-gap signal **naturally stationary**, so the
   `shareEquityGapBias` workaround (subtracting the EMA-lag constant) can be deleted.

**Risk/cost:** markets is a working subsystem feeding the inequality channel, the
TopBar, and event shocks. Do it as a focused change with the spiral sweep + an
equity-trajectory eyeball, and re-verify the Phase E share dynamics afterward (the
equity-gap signal changes shape).

## Playtest findings (2026-06-01) — first live run of the completed household layer

Seed 50902075 ("Westoria"). **Verdict: the household mechanism held up well**, even
under an absurd stress test (three stacked credit-boom events + an oil shock + a
broken-peer artifact). No NaNs, no blow-ups; behaviour stayed directionally correct
— leverage built in the boom, debt service rose with rates + leverage (middle tier
~17%), defaults stayed *latent-low* at full employment (the realistic "calm before
the storm"), the Gini tracked the stock market, saving stayed flat with no downturn.
Determinism + invariants held in play. Playtesting surfaced real bugs that the
synthetic sweeps couldn't — all of them OUTSIDE the household layer.

### Bugs surfaced — #1–3 FIXED 2026-06-01; #4 left (cosmetic, by choice)
1. **[FIXED 2026-06-01] Event duplicates stack and compound — event system, pre-existing.**
   `rollEvent` (`events.ts`) picked a template by weight and **never checked
   `activeEvents`**, so the same event re-triggered while already active. Effects
   then COMPOUNDED — `aggregateCountryEffects` (then named `aggregateHomeEffects`) does
   `acc.creditGrowthMultiplier *= …` per active event (and `+=` for additive shocks). The run had TWO identical
   "Speculative credit frenzy" events live at once → roughly *doubled* the credit
   boom (housing +53% credit growth, 3.74× leverage). **Fix shipped:** `rollEvent`
   now takes `activeEvents` and filters the template pool to those NOT currently
   running before the weighted pick (re-rolls within the available pool, so the
   intended event rate is preserved; returns null only if literally every template
   is active). Different events stacking is still fine; the same template cloning
   itself is gone. Once an instance is culled, the template is eligible again, so
   *sequential* repeats remain fine. Regression tests added to `events.test.ts`;
   1500-seed sweep confirms the deflation-spiral floor is unchanged-to-slightly-
   shallower (removing the amplifier can only reduce tail depth). *(Later note: the
   events-system overhaul split `rollEvent` into `rollDomesticEvent` /
   `rollInternationalEvent` / `rollChainSuccessors`; this no-self-clone dedup lives
   in the per-nation roll functions now — grep those, not `rollEvent`.)*
2. **[FIXED 2026-06-01] Published default rate not floored at 0.** `publish.ts` mapped
   `t.defaultRate + noise` with **no `Math.max(0,…)`** (every other published level
   IS floored). The top tier (true default ~0.08%) could read slightly negative after
   the ±8 bp measurement noise. **Fix shipped:** floored at 0 like the other levels.
3. **[FIXED 2026-06-01] Aggregate default-rate KPI was income-weighted.** The
   Households tab weighted the aggregate default by income share (the shared
   `weightedAgg`). A default rate is conceptually *debt*-weighted ("% of debt going
   bad"). **Fix shipped:** the default KPI now weights by debt (DTI × income share);
   sublabel updated to "debt-weighted avg". Barely changes the number (top quintile
   is biggest in both), but it's the conceptually-correct category. (Debt-service /
   income / consumption KPIs remain correctly income-weighted.)
4. **Income-share column sums to 101% — cosmetic, LEFT BY CHOICE.** Integer rounding
   (true shares sum to 1). Andreas doesn't mind the rounding artifact; not worth a fix.

### Foreign-nations peers — ✅ REWORKED SINCE (2026-06)
At the time of this analysis peers showed **cartoon inflation (15–43%)** with policy rates
7–26% — the old thin "mean-field" stub misbehaving, which contaminated home FX/trade. That
**foreign-nations rework has since shipped**: peers are now full home-parity economies (real
sectors / household tiers / markets / governors via `stepCountry`, with multilateral trade/FX
coupling), so FX/external reads are no longer tainted by a stub. See
`docs/foreign-nations-rework-plan.md`. (Historical note kept for context.)

### Parked ideas (consolidated, rough value order)
- ~~**Foreign-nations rework**~~ — ✅ DONE (2026-06), see above.
- **Event system:** dedup of duplicate events DONE (bug #1, 2026-06-01). Still
  parked: distributional incidence — let events hit tiers differently (austerity &
  energy shocks regressive; pandemic forced-saving/forbearance), being careful not
  to double-count the aggregate hit the macro channel already delivers. (A possible
  future enhancement to the dedup: instead of suppressing a repeat, *intensify* the
  running event — bump severity / refresh duration — for a "second wave" feel.)
- **Stock-market valuation anchor** — give equity a fundamentals-based fair value +
  mean-reversion (bubbles/corrections; ties level to the economy). Bonus: makes the
  Phase E equity-gap signal naturally stationary, letting us delete the
  `shareEquityGapBias` workaround.
- **Per-country leverage / variable-rate traits** — minor world-gen flavour (US-fixed
  vs Norway-variable; high- vs low-leverage baselines). The only worthwhile slice of
  the voided Phase F.
- **Minor household fixes:** default-rate floor (#2) DONE, debt-weighted aggregate
  default (#3) DONE, income-share rounding (#4) left by choice; still open — the
  long-noted top-tier capital-income cyclicality and the income-cyclicality being gentle.

## Appendix A — Calibration targets

| Quantity | Normal | Stress/peak | Cyclical swing | Lag / half-life |
|----------|--------|-------------|----------------|-----------------|
| DTI (ratio × annual income) | anchors 0.4–1.6× | +~0.4–0.5 over anchor | build +0.06–0.08/yr, delever ~half | gap half-life 5–7 yr |
| DSR (% of income) | ~10–12% | low-to-mid teens | 3–4 pp over a decade | sensitivity 0.4–0.6 pp / 100 bp |
| Default (bottom tier) | ~4–6% | ~20–30% | 5–10× | rise 2–4 q, recover 2–3 yr |
| Default (top tier) | ~0.5–1% | ~3–5% | barely moves | — |
| Saving rate (aggregate) | ~5–8% | +2–4 pp in recession | countercyclical | unwind 1–2 yr |
| MPC spread (bottom:top) | ~2.5–3× | +20–30% in recession | countercyclical | windfall decays ~5 yr |
| Income-share cyclical wobble | — | ±0.3–0.8 pp | widen in slack | peak ~1–2 yr after shock |

## Appendix B — New config knobs (indicative)

- **DTI:** `householdDtiCreditGain`, `householdDtiReversion`,
  `householdDtiIncomeDilution`, `householdDtiDeleverageGain`,
  `householdDtiChargeoffGain`, `householdDtiFloorRatio` (~0.6),
  `householdDtiCeilRatio` (~1.45), `householdDtiDefaultFragilityGain` (=0),
  per-tier `creditAppetite`.
- **Saving:** `precautionarySavingGain` (~1.2–1.5, re-derive),
  `precautionarySavingMaxBump` (~0.06), `precautionarySavingAdjustSpeed` (~0.25/qtr),
  `precautionarySavingConsumptionBeta` (~1.0), per-tier `liquidityCap`
  ([0.15, 0.35, 0.7, 1.0, 1.0]).
- **Income shares:** `shareDivergenceGain` (~0.5), `shareAssetTilt` (~0.15),
  `shareAdjustSpeedQuarterly` (~0.08), `shareEquityGapCap` (~0.5),
  `equityEmaHalfLifeQuarters` (~10), per-tier `assetExposure`.
- **ARM:** `armFlowSensitivity`, `armSlopeNeutral` (= term premium, auto-computed),
  `armSlopeBufferQuarters` (=12), `armRolloffPerQuarter` (~0.04, per-country),
  `armBandWidth` (~0.20), `armMinStock`/`armMaxStock`.
- **DSR:** per-tier effective-rate repricing speed, `amortizationRate` (~0.07),
  `interestScaler` (~0.3), saver-offset.
- **Publication:** `householdGiniNoiseSigma` (~0.003), `tierDtiPublishNoiseSigma`
  (~0.01), and a saving-rate sigma — all on the existing `noiseRng` stream.

## Appendix C — Primary sources

US Census quintile income shares; Fed SCF (wealth distribution); Coibion-Gorodnichenko-
Kueng-Silvia "Innocent Bystanders" (JME 2017); ECB Lenza-Slacalek (QE & inequality);
BIS WP 1212 (rates & house prices) + BIS household DSR database; FRED TDSP/FODSP,
DRSFRMACBS, DRCCLACBS/CORCCACBS, PSAVERT; NY Fed Household Debt & Credit; IMF WP/12/42
(Mody-Ohnsorge-Sandri, precautionary saving); JPMorgan Chase Institute & Kaplan-
Violante-Weidner (MPC/hand-to-mouth); Mian-Sufi (leverage & consumption); Guvenen-
Ozkan-Song (earnings cyclicality); Gross-Noto-Wang (MPC over the cycle); NY Fed
Moench-Vickery-Aragon & Albertazzi-Fringuellotti-Ongena (ARM share); RBA/Norges Bank/
OECD (cross-country leverage & mortgage structure).
```
