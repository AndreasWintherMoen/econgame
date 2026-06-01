# Event effect envelopes — phase-in / phase-out

**Status:** planned / backlog (not started). Flagged 2026-06-01 from a playtest. Unrelated
to the foreign-nations rework, but should be implemented in the *shared* event-aggregation
path so home and (eventually full) peer economies both benefit.

## The problem (observed)

In a seeded run, the "housing boom / speculative credit frenzy" event makes the **housing
and finance sector credit-growth flow jump instantly** from ~3% to ~14–19% a.r., hold flat
for the event's duration, then **drop straight back to baseline the moment it expires** — a
rectangular pulse (instant on, flat, instant off). See the "Sector credit growth (a.r.)"
chart: housing/finance spike vertically around Q1 1997, plateau ~2 years, then fall off a
cliff around Q1 2000.

That shape is wrong for a *build-and-unwind* event. A housing bubble inflates gradually
(speculation feeds on itself) and, more importantly, **doesn't vanish overnight** — it winds
down over years. (Some events genuinely *are* near-instantaneous — a pandemic lockdown, an
OPEC supply cut, a bank failure — so the fix must be per-event, not global.)

## Root cause (code)

`aggregateHomeEffects` (`src/sim/events.ts`) applies each active event's `perQuarter` effects
at full magnitude (`× DT × severity`) for **every** week the event is active, and contributes
nothing once `cullExpired` drops it. There is no time-shaping within the event's lifetime — so
the effect is a rectangular pulse. (`aggregatePeerEffects` has the same shape for peers.)

## The design: a per-event time envelope

Give each event an optional **envelope** that scales its **flow** effects by a factor
`e(t) ∈ [0, 1]` depending on where `t` sits in the event's lifetime:

- `rampInQuarters` — quarters to ramp the effect from 0 → full at onset (**0 = instant**).
- `rampOutQuarters` — quarters to ramp from full → 0 before expiry (**0 = instant**).
- Full strength (`e = 1`) on the plateau between.

Envelope at current week `W` for an event with start `S`, duration `D` weeks, ramp-in `Ri`
weeks, ramp-out `Ro` weeks (`Ri = rampInQuarters × WEEKS_PER_QUARTER`, etc.):

```
age        = W - S
remaining  = (S + D) - W
inFactor   = Ri > 0 ? min(1, age / Ri)       : 1
outFactor  = Ro > 0 ? min(1, remaining / Ro)  : 1
e          = min(inFactor, outFactor)          // trapezoid; peaks < 1 if Ri+Ro > D
```

This `e` multiplies the per-quarter flow contributions (alongside the existing `severity`
scaling) — i.e. additive shocks ramp `0 → full`, and a multiplier like `creditGrowthMultiplier`
ramps its *deviation from 1.0* (`1 + (spec − 1) × severity × e`, reusing the `scaleMul` idea).

### Scope rules

- **Envelope shapes FLOW effects only** (`perQuarter`: demand/supply/commodity/credit-growth/
  sector shocks). **One-shot TRIGGER effects stay instantaneous** (an equity crash, a
  credibility hit, an FX jump genuinely happen at a point in time — don't ramp them).
- **Default `rampInQuarters = rampOutQuarters = 0`** → identical to today's behavior. Fully
  incremental: only events we explicitly curate change. No schema/save impact (events carry
  the new fields in the catalog, not in saved state — though `ActiveEvent` may not need them
  at all if we read them from the template at aggregation time).
- **Linear ramps** as the MVP. An ease-in/ease-out (S-curve / logistic) is a later refinement
  — closer to how a bubble actually accelerates then plateaus, but not necessary for v1.
- **Implement in the shared aggregation** (`aggregateHomeEffects` + `aggregatePeerEffects`) so
  home and peer economies behave consistently. Requires passing `currentWeek` into
  `aggregateHomeEffects` (it already exists in `aggregatePeerEffects`).

### Why the phase-OUT matters most (and is safe)

What accumulates during a boom is **leverage** (a *stock* — the debt on the books), while the
chart shows credit **growth** (a *flow*). When the boom fades, the realistic picture is: the
credit-growth flow glides back toward trend, but the elevated leverage **persists** and keeps
feeding stress + the macroprudential levers. The model already carries the persistent leverage
correctly — only the *flow's cliff* is unrealistic. So phasing the flow out fixes exactly the
wrong part without erasing the boom's hangover.

## Out of scope (flag, don't cram in)

A bubble that **pops** — a sharp reversal that overshoots into a credit *crunch* — is a
different dynamic from a gentle wind-down. Model that as a **separate "bust" event** that can
fire after a boom (a chained/triggered event), not as a phase-out shape. The envelope here is
only the gentle build/wind-down.

## Rough per-event taxonomy (to curate during implementation)

| Onset | End | Examples |
|---|---|---|
| instant | instant | (rare/none — mostly pure one-shot triggers, which the envelope doesn't touch) |
| instant | phase-out | pandemic, natural disaster, OPEC/commodity supply shock, bank-failure credit crunch — hit fast, recover slowly |
| phase-in | phase-out | **housing bubble / speculative credit frenzy** (the reported case), productivity boom, fiscal-stimulus ramp — build and unwind |
| phase-in | instant | uncommon — a boom ended by a "sudden stop"/crash (often better as a chained bust event) |

(Curate `rampInQuarters` / `rampOutQuarters` per template in `EVENT_TEMPLATES`. A credit
boom might be ~3–4q in, ~6–8q out; a supply shock ~0 in, ~2–4q out.)

## Verification

- Re-run the deflation-spiral sweep (`recessionary-bias.measure.test.ts`) — events feed the
  economy, but phasing *softens* impacts vs the current instant pulse, so the floor should be
  neutral-to-shallower. Confirm, don't assume.
- Eyeball the sector-credit chart for the reported seed: the housing/finance boom should slope
  in and out instead of stepping.

## Effort

Small–medium. The envelope itself is a few lines in the two aggregation functions (+ threading
`currentWeek` into the home one). The bulk is **curating per-event ramp values** and the
verification sweep.
