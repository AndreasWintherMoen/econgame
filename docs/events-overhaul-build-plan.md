# Events-system overhaul — concrete build plan

**Status:** designed (multi-agent design pass, 2026-06-03), pending sign-off on the open
decisions below, then build. Supersedes the "directions" in `events-overhaul-plan.md`
(which stays as the issue write-up) and folds in `event-envelopes-plan.md` (Issue 2).

This is item 3 of `foreign-nations-rework-plan.md`. It's sequenced after the multilateral-FX
rework because cross-nation event spillover should ride the trade/FX/commodity coupling that
rework built, not hand-authored teleported shocks.

---

## The one-paragraph why

Today the whole world rolls **one** event per tick on the shared `worldRng`, gated
home-centrically: home hosts almost everything, a peer can only host a bank-failure / bubble-pop
or be a thin *target* of a home-hosted international event, and a peer's own commodity injection
is **silently dropped** (only `evHome.commodityShock` folds into the world price at
`step.ts:1139`). The overhaul makes **every** nation — home and the 5 peers — roll its own
domestic life from the full palette on its own id-salted sub-stream; lets international events
**originate at any real nation** and pick counterparties by trade-linkage (home can be a direct
belligerent); adds **two-sided downside** commodity events; gives flow effects optional
**phase-in/out ramps**; and lets **booms chain into busts**. Six nations that each feel as alive
as home, with the commodity price mean-zero by construction and cross-nation contagion carried
(correctly, *once*) by the already-built multilateral engine.

---

## Chosen architecture (design pass recommendation)

**Two-layer "Domestic + International", grafting per-nation origination for the international
layer.** (Judge scores: this synthesis 33/40, full-unified 31, minimal-single-roll 22.)

- **Roll model — two phases per tick, after the single `tickEntropy = nextU32(rng)` master draw:**
  - **Domestic phase:** each nation (home + each peer) rolls one event on
    `subStream(tickEntropy, hashStringToU32("evt:"+id))` — a *third* orthogonal per-nation
    namespace beside the economy salt `hashStringToU32(id)` and governor salt `"gov:"+id`. Zero
    extra master draws (the proven `governorSubStream` pattern). Fixed draw count per roll, so a
    nation's stream never desyncs based on outcomes elsewhere.
  - **International / global phase:** **one** roll on the freed-up `worldRng` from an
    international-only sub-palette. **Global** templates (pandemic, world crash) can be born
    *only* here — nation sub-palettes exclude every global template — so six rollers can't each
    spawn a pandemic.
- **Origination (grafted):** an international event originates at `ownerId` and selects
  counterparties **relative to it** by trade-linkage (gdpShare × bilateral openness) from an
  **id-sorted** candidate list. Home can be a belligerent.
- **The load-bearing correctness rule (the critique's BLOCKER #1):** **all** rolls — 6 domestic
  + 1 world + all chained spawns — happen in a **single pre-pass *before any economy is
  stepped***, assembling one immutable `activeEvents` set that every nation's
  `aggregateCountryEffects` then reads. Rolling per-nation events *inside* `stepPeerNation` would
  make same-tick cross-visibility depend on `prev.peers.map` order — the exact bug this overhaul
  exists to kill.
- **Aggregator repoint:** `aggregateCountryEffects` is already symmetric; change two predicate
  lines — `isHost(e) = e.scope==="global" ? e.targets.includes(id) : e.ownerId===id`,
  `isTarget(e) = e.scope!=="global" && e.ownerId!==id && e.targets.includes(id)` — and **drop the
  special `newEvent` argument** (BLOCKER #2): detect firing one-shots via `ev.startWeek ===
  currentWeek` (already how the thin path works) and derive flow purely from the unified array,
  so multi-event ticks never double-apply.
- **Schema (BLOCKER, one bump 32→33, no migration):** `ActiveEvent` replaces
  `hostKind|peerTargets` with `ownerId: string` (nation id or `"world"`), `targets: readonly
  string[]`, `scope: "domestic"|"international"|"global"`, and optional `parentTemplateId?` (chain
  provenance). Events stay on `MacroState.activeEvents` tagged by `ownerId` — **not** moved onto
  each peer — preserving "peers carry no world state."
- **Commodity wiring (BLOCKER #3):** compute `Σ_nations evNation.commodityShock` in the pre-pass
  and **replace** (not add alongside) the `evHome`-only term at `step.ts:1139`, so any nation's
  commodity event moves the world price.

---

## Phased build (de-risked like the multilateral rework — each phase ships + verifies alone)

- **Phase 0 — Pre-pass refactor + commodity bug-fix (behaviour-preserving).** Restructure all
  event rolling into the single pre-pass; move `evPeer` aggregation out of `stepPeerNation`; fix
  the dropped-peer-commodity sum; drop the `newEvent` arg. Still one event/tick, same palette &
  rates. *Verify:* golden-hash identical except the measured commodity bug delta; re-measure the
  ~+1.7pp baseline here so later deltas are attributable.
- **Phase 1 — `ActiveEvent` schema reshape (ownerId/targets/scope) + predicate repoint.** Encode
  today's gating in the new fields; bump SCHEMA_VERSION 32→33. *Verify:* golden-hash unchanged;
  `eventRole` truth-table unit test.
- **Phase 2 — Symmetric per-nation domestic rolls + international/global split + rate budget.**
  The core aliveness change. Delete the `splice` order-dependence; id-sorted counterparty
  selection. **Re-budget DOWN** so total throughput stays near today (not 6×). *Verify (the
  acceptance gate):* re-enable events in `multilateral.test.ts` and assert reversing `prev.peers`
  yields identical targets + identical RNG consumption; report home-POV *and* world-aggregate
  events/decade; ≥1000-seed spiral sweep at realized throughput.
- **Phase 3 — Archetype event affinities (MIX not COUNT) + vulnerability-gated crises.**
  `ARCHETYPE_EVENT_AFFINITY` sparse multipliers on baseWeight, normalized so total fire-rate is
  archetype-independent (a petrostate gets *different* events, not *more*). **Plus the
  vulnerability gate (DECISION 4):** the *endogenous* crisis templates (currencyCrisis,
  sovereignCrisis; later bankFailure/bubblePop where apt) get a **continuous, state-driven
  roll-weight multiplier** `P = base × vulnerabilityFactor(state)` instead of a flat weight —
  the same function of (FX reserves, credibility, leverage) applied **identically to every
  nation, home included, no special case**. Soft, not a cutoff: a non-zero `base_rate` floor (a
  healthy economy keeps a small chance), a factor that scales smoothly with fragility, and a cap
  at the top. *Exogenous* shocks (disasters, pandemics, oil/crop) stay flat (archetype-flavoured
  only — luck hits everyone equally). *Verify:* algebraic Σ-weight test; per-archetype share tilt
  + concentration guard; fire-rate parity; a fragility-monotonicity test (a fragile synthetic
  state rolls the crisis more often than a healthy one, equally for home and a peer).
- **Phase 4 — Effect envelopes (phase-in/out flow ramps).** Optional `rampInQuarters` /
  `rampOutQuarters` on tiers; trapezoid `e(t)∈[0,1]` on flow only; triggers stay instant; default
  0/0 = byte-identical. *Verify:* golden-hash unchanged at default; shape unit test; housing-boom
  seed slopes instead of stepping.
- **Phase 5 — Commodity mean-offset re-centring (DECISION 3).** Centre the long-run commodity
  mean with a single named constant `commodityEventMeanOffset` rather than hand-balanced downside
  events. **Implementation precision — a level offset, NOT a per-tick drift:** subtract the
  constant from the AR(1)'s mean-reversion *centre* (`commodityShock = grey + fast −
  commodityEventMeanOffset`) so the price reverts to a *shifted* centre; do **not** add an
  accumulating negative drift term, which would march the price toward −∞ — that's the wrong model.
  Rationale (Andreas): one-sided-up *event* shocks are realistic (supply disruptions
  spike up, grind down slow), and the offset localizes "keep the mean honest" into one knob —
  add/retune an event, re-measure its average contribution, nudge the constant — instead of
  taxing every future event with a compensating counter-event. Apply it to **both** the chart and
  the economic channel; it does **not** double-correct against the demand coupling (that channel
  is separately mean-zero over the cycle). **Guardrail:** under-correct slightly — leave a small
  positive residual (target gold>grey ~52–55%, *not* 0.50) so the realistic supply-disruption
  asymmetry survives and we stay on the safe side of the sim's deflation-fragility (over-correcting
  → mean-negative commodities → disinflationary for our importer home, the dangerous direction).
  Tag it "RE-MEASURE when event rates/severities change." A downside event or two (oil glut, bumper
  harvest) can be added later purely for *flavour/drama* — folding into the next offset
  re-measurement, never as the mean mechanism. *Verify:* re-measure gold>grey ∈ [0.52, 0.57] on
  ≥40 seeds × 150y post-warmup; ≥1000-seed importer-disinflation spiral sweep confirms the offset
  didn't push the floor deeper.
- **Phase 6 — Event chaining (boom→bust).** Declarative `successors?` on templates; evaluate on
  parent expiry on a dedicated `"chain:"+ownerId` stream; child inherits owner/severity; new
  `creditCrunch` template. Hard caps: `maxChainDepth=2`, no self-chain, prob cap. *Verify:* forced
  worst-case home `bankFailure`-T3 → run chain to depth, anchor still caps the spiral; draw-order
  test; chaining-on spiral sweep.
- **Phase 7 — Per-nation news UI.** `nationEventLog(history, nationId)` from `activeEvents` by
  role; each nation's feed shows its own events; home sees only what touches it (the dashboard
  world-strip still shows all). *Verify:* peer-POV feed surfaces a peer-owned event; Playwright
  POV smoke.
- **Phase 8 — Consolidation sweep + final recalibration.** Everything on; ≥1000-seed spiral
  sweep; re-measure commodity band; tune home-POV feel; re-enable events across the suite; retire
  the two planning docs; update ARCHITECTURE.md + POLICY.md.
- **Phase 9 — Content sprint (PLACEHOLDER — NOT YET DETAILED).** The deliberately-deferred payoff
  of the overhaul: once Phases 0–8 have settled the template format (so events authored now won't
  need reworking), write a **batch of new event content** for *variety and flavour* across all 6
  archetypes — distinct from the handful of downside/commodity/`creditCrunch` events Phases 5–6 add
  for purely *mechanical* reasons. **This needs its own detailing pass before building** (per-
  archetype gaps, boom/upside/downside variety, which existing templates feel thin, how many to
  add). Recorded here only so we don't forget it — the mechanics overhaul above is *not* the same
  thing as growing the catalog. *(Phase 8 retires the two planning docs; carry this reminder over
  into ARCHITECTURE.md or a fresh content-sprint note so it survives that cleanup.)*

---

## Polish backlog (parked — do in Phase 8/9 cleanup)

- **Boom/bust mutual exclusion (realism wart).** A country can show a `creditBoom` and a
  `creditCrunch` active *simultaneously* (e.g. a long boom overlapping a separately-rolled or
  earlier-chained crunch) — opposite phenomena coexisting in one economy. It self-damps (the
  credit-growth multipliers partly cancel) so it's harmless, but it reads as incoherent in the
  "Active world events" strip. Fix candidate: gate `rollDomesticEvent` so it won't roll a crunch
  while that owner has an active boom (and vice-versa); the chain (boom→crunch on *expiry*) is the
  intended way to go boom-then-bust and is unaffected. Spotted 2026-06-03 during Phase-7 playtest.

---

## Decisions — RESOLVED 2026-06-03 (signed off with Andreas)

1. **Core architecture** — **Two-layer + per-nation origination** (the architecture above). ✓
2. **Per-nation news feed** — **Full per-nation feed:** each nation shows its own life; home only
   hears what touches it; the home dashboard's world-strip still shows all events. ✓
3. **Commodity tilt fix** — **Static `commodityEventMeanOffset`**, under-corrected slightly for
   deflation-safety (see Phase 5). One-sided-up event shocks are realistic; the offset is the
   single maintainable knob for the long-run mean. ✓
4. **Crises** — **Uniform vulnerability-gating, all nations equal, no home advantage:** endogenous
   crisis odds scale continuously with a nation's own fragility (reserves / credibility /
   leverage), same function for home and every peer; soft floor (healthy keeps a small chance),
   smooth scaling, top cap; exogenous shocks stay flat (see Phase 3). ✓

---

## Risks / discipline (from the adversarial critique)

- **Event load roughly doubles if budgeted naively** (~0.40/q vs today's 0.20). Budget DOWN; gate
  every load-adding phase on a ≥1000-seed spiral sweep at *realized* throughput.
- **Player-POV starvation:** per-nation 1/~5y means home gets ~4× fewer domestic events than
  today — give home a larger slice and/or lean on intl-targets-home + the richer peer feed.
- **Commodity offset calibration:** the offset is an *emergent* constant (event rates × magnitudes
  × durations) — it goes stale silently if events change, so it's a named, documented constant with
  a "RE-MEASURE" note, calibrated to the measured event-channel mean (not the demand coupling,
  which is separately ~0). Under-correct, never over-correct (mean-negative is the deflation
  danger). Re-measure at Phase 8.
- **Envelope ramp-out + chained bust** must not over-deleverage when composed.
- **Determinism:** every draw on a salted sub-stream; one frozen event set per tick; id-sorted
  counterparty selection. The `multilateral.test.ts` events-on order-independence re-enable is the
  headline acceptance gate.
