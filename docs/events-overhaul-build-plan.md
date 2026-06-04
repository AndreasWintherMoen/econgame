# Events-system overhaul — concrete build plan

**Status: ✅ COMPLETE (Phases 0–9, 2026-06).** All phases shipped + verified + committed to
master; the as-built model is documented in `docs/ARCHITECTURE.md` (→ "World events"). The two
predecessor docs it superseded (`events-overhaul-plan.md` directions, `event-envelopes-plan.md`)
have been **retired/deleted** (folded into ARCHITECTURE.md + this doc; git history preserves them).
This doc is retained for the design rationale + the **Polish backlog** (below — the boom/bust,
global-supply, envelope-coverage and colour-grade items are now DONE). **Phase 9 (the content
sprint) is DONE too** — the catalog is 17 → 39 templates. The only remaining tail is the
originate-at-any-nation refinement.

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
- **Phase 7 — Per-nation news UI ✅ DONE.** `nationEventLog(history, nationId)` derives each
  nation's feed from `activeEvents` by `eventRole`; home sees only what touches it; the dashboard
  world-strip still shows all; removed the home-centric shock push. Playwright POV smoke passed.
- **Phase 8 — Consolidation + final recalibration ✅ DONE (+ all 4 polish-backlog items folded in).**
  ≥1000-seed spiral with everything on: worst gap −13.94% (vs −14.43% baseline), deep>10% 25/1000
  (vs 35) — net SHALLOWER (envelopes spread worst-case drag); anchor holds. Commodity gold>grey
  re-centred to ~53% (`commodityEventMeanOffset` 0.00018 → 0.00015, since envelopes spread each
  commodity event's injection). Event rates unchanged (home-POV ~7.5/decade). Suite already
  exercises events broadly (the deliberately events-OFF tests isolate non-event dynamics — left as
  is). Old plan docs retired; ARCHITECTURE.md updated.
- **Phase 9 — Content sprint (✅ DONE, 2026-06-04).** The deliberately-deferred payoff
  of the overhaul: with Phases 0–8 having settled the template format, grow the catalog from **17 →
  39 templates** (22 new) for variety and flavour across all 6 archetypes. Brainstormed live with
  Andreas; two governing design principles came out of that and are now memory-pinned:
  - **Net-negative by design.** The catalog stays skewed *more negative than positive*. The
    recessionary-bias machinery + the commodity mean-offset already encode "economy mostly fine,
    with occasional disasters," so positive events exist for *variety*, NOT to cancel the negatives
    to zero. Don't mirror every negative with a positive; don't avoid a good negative idea.
  - **Concrete thematic causes, not financial symptoms.** Every event is a real-world "headline"
    happening (a hosted World Cup, a chip shortage, a fraud scandal, a rail strike) that the player
    reasons the macro consequences of — NOT an abstract economic *state* dressed up as an exogenous
    cause ("market euphoria", "global risk-off", "pension margin calls"), which feels arbitrary.
    This killed three earlier candidates and reframed two survivors (a "tech/AI/crypto mania" gives
    the froth a concrete cause that chains to bubblePop; a "national wage settlement" is the
    headline face of a wage-price spiral). It also retired the abstract "capital-inflow surge" in
    favour of concrete inflow causes (resource discovery, gigafactory/data-centre FDI).

  **The 22 new templates** (sign: ＋ positive / − negative / ↕ two-sided · → chain):
  - *Financial:* **corporateFraud** (−, flagship firm implodes → bankFailure), **techMania**
    (＋→−, speculative frenzy → bubblePop).
  - *Commodity/energy:* **commodityBoom** (＋, demand-driven supercycle; cost-push for import-heavy
    home), **oilGlut** (↕, oversupply craters prices — exporter revenue crisis / importer windfall).
  - *Food:* **bumperHarvest** (↕, record crops crush food prices — exporter terms-of-trade hit /
    importer relief; mirror of cropFailure).
  - *Trade/external:* **tradeDeal** (＋, international — the first positive cross-border event),
    **externalDemandSlump** (−, global — partners' recession dries up export orders).
  - *Real economy / investment / labour:* **resourceDiscovery** (＋, giant find → investment + FX
    appreciation, Dutch-disease edge), **gigafactory** (＋, foreign automaker builds a plant — FDI +
    durable-mfg jobs), **dataCentre** (＋, hyperscale build-out — construction + tech, strains the
    power grid), **sportingEvent** (＋ then comedown — construction/tourism surge, post-games
    hangover), **semiconductorShortage** (−, chips constrain auto/electronics output),
    **migrationWave** (＋, labour force grows, eases wage pressure), **brainDrain** (−, skilled
    emigration drags productivity), **wageSettlement** (−, landmark union pay deal → broad wage-push;
    chain target from a strike), **rentShock** (−, shelter inflation, sticky and rate-resistant),
    **tourismBoom** (＋, services/retail demand).
  - *Strike family (−), tuned AS A GROUP* so "a strike happened" lands at one sensible single-category
    cadence (each type ≈ ⅕ of a normal recurring weight — five flavours must not 5× the strike rate):
    **publicSectorStrike**, **healthcareStrike**, **transportStrike** (domestic supply-chain snarl),
    **industrialStrike** (factory/auto), **energyStrike** (refinery/utility/mine).

  **Affinities:** every new *domestic* template gets `ARCHETYPE_EVENT_AFFINITY` entries so each
  archetype's good years and signature crises feel distinct (petrostate → commodityBoom/oilGlut/
  energyStrike; agrarian → bumperHarvest/brainDrain; mfg heavyweight → gigafactory/industrialStrike/
  semiconductorShortage/externalDemandSlump; hub → corporateFraud/techMania/dataCentre; etc.) — MIX
  not COUNT, per the existing design. International templates (tradeDeal) stay home-rooted/un-tilted
  until originate-at-any-nation. **Mutex:** commodityBoom↔oilGlut and cropFailure↔bumperHarvest join
  `OPPOSITE_TEMPLATE` (a nation can't have a commodity price boom and the matching glut at once).
  **No new fragility-gated crises** — the new events are exogenous/thematic; the vulnerability gate
  stays on currency/sovereign only.

  **Dropped / deferred:** *sanctions* (needs a foreign-**relationship** mechanic to trigger non-
  arbitrarily — pairs with originate-at-any-nation), the abstract *capital-inflow surge*, *pension-
  fund blowup* and *global risk-off* (financial symptoms, not headline causes). *Endogenous*
  capital-inflow (attractiveness-gated, mirroring the fragility gate) noted as a future upgrade.

  **Verification + calibration (as-built).** Baselines pre-change (master): spiral floor worst
  −13.94% / deep>10% 25/1000 (1000 seeds); gold>grey 54.4% @ offset 0.00015; home load ~7.5/decade.
  **Result:** the new downside commodity events (oil glut, bumper harvest) supply genuine negative
  commodityShock and now do most of the "keep the mean honest" work the offset did alone, so the
  offset **shrinks 0.00015 → 0.00004** (Andreas signed off the value from a candidate-offset table:
  gold>grey 52.9%, mean +0.013, in the ~52–55% band, mean comfortably positive = deflation-safe).
  Spiral floor at the new offset (1000 seeds): worst −14.76% (one outlier seed ~0.8pp deeper) but
  the distribution is **shallower** elsewhere (p5 −9.01%→−8.10%, deep>10% **25→16**, deep>5%
  282→205, mean gap −0.50%→−0.15%) — the expanded catalog does NOT deepen the spiral; anchor holds.
  235 tests pass (24 new: new chains, commodity/crop mutex, two-sided sign, strike-family balance,
  catalog=39); typecheck + production build clean; 8 multi-decade scenarios NaN-free; the fire-rate
  harness confirms every new template fires at sane rates (strike family ~0.45/decade home, world
  ~1.1) and the marquee events stay present though individually rarer (variety at constant load).
  Tooling: `src/sim/phase9-content.measure.test.ts` (light by default; `MEAS_SEEDS=40 MEAS_YEARS=150`
  for the precise calibration). RE-MEASURE the offset if event rates/severities change again.

---

## Polish backlog

*All four below were done in the Phase 8 session (2026-06-04) — kept for the rationale. The
only remaining tail is the originate-at-any-nation refinement (noted in items 2 & the UX item)
and the Phase 9 content sprint above.*

- ✅ **DONE — Boom/bust mutual exclusion (realism wart).** A country can show a `creditBoom` and a
  `creditCrunch` active *simultaneously* (e.g. a long boom overlapping a separately-rolled or
  earlier-chained crunch) — opposite phenomena coexisting in one economy. It self-damps (the
  credit-growth multipliers partly cancel) so it's harmless, but it reads as incoherent in the
  "Active world events" strip. Fix candidate: gate `rollDomesticEvent` so it won't roll a crunch
  while that owner has an active boom (and vice-versa); the chain (boom→crunch on *expiry*) is the
  intended way to go boom-then-bust and is unaffected. Spotted 2026-06-03 during Phase-7 playtest.

- ✅ **DONE — Global supply shocks only destroy the OWNER's output — backwards for agrarian exporters
  (realism BUG).** A *global* `cropFailure` (tier-3, `globalScope`) delivers its real harvest
  destruction — the adverse `sectorShocks.agriculture` + broad `supplyShock` — as **rich
  (owner-only) effects**, and global events are always owner=`home` today. Every *other* nation
  gets only the thin `peerPerQuarter.inflationShock` PLUS the world food-price spike routed through
  its signed `commodityExposure` (step.ts commodity-cycle channel). Consequence: an agrarian
  **exporter** (positive exposure — `emergingAgrarian`/Zayambe is +0.7 with ~⅓ of GDP in
  agriculture) experiences a *worldwide harvest collapse* as a **terms-of-trade OUTPUT WINDFALL**
  (price up × positive exposure, applied at full force as a level effect) with **no offsetting
  volume loss** — its own harvest never fails. So a global crop failure makes the most-agrarian
  peer *richer*. (Nuance — not purely wrong: a global food spike genuinely can help a net food
  exporter via terms of trade, since food demand is price-inelastic so export revenue rises even as
  volume falls — 2007-08/2010-11. The bug is handing the exporter the price upside with ZERO
  volume loss; for subsistence-heavy poor agrarian economies the lost output should dominate → net
  negative.) **Root cause:** the host/target rich-thin split doesn't fit a global supply shock —
  the same deferred "global = rich/real effects for EVERY nation" gap that `eventRole`'s comment
  flags (events.ts). **Fix direction:** for `globalScope` tiers, apply the agriculture-output
  destruction BROADLY — to every nation, scaled by each nation's agriculture output weight
  (`agriculture.outputWeight`) — not just the owner; then an agrarian exporter feels price gain AND
  a big volume loss and nets negative as it should. The *domestic* cropFailure tiers are closer to
  right (the failing nation owns its own output hit), though they still hand the owner a slightly
  too-generous price offset (a small nation's failure shouldn't move the world price much). Keep
  `eventRole`/news in lockstep when this lands. **Also a UI clarity nit:** the world-events strip
  tags a global event with its *target peers* and omits the owner (home), so a global event reads
  like "the peers' event" when home is actually eating the rich effects — show "+ home / worldwide"
  for global scope. Spotted 2026-06-04 during the seed-777 Phase-7 playtest.

- ✅ **DONE — Envelope-coverage gap — significant events still fired as rectangular pulses (realism wart).**
  Phase 4 built the trapezoid ramp machinery (`rampInQuarters`/`rampOutQuarters` on tier specs) but
  only *curated* ramps onto a subset — creditBoom, productivityBoom, fiscalStimulus, oilShock,
  pandemic, the bankFailure-crunch. Templates left OUT still apply flow effects as a hard
  rectangular pulse: instant full-strength on, flat, then gone in one tick when the event expires.
  **Confirmed example:** `bubblePop` (all tiers — no ramp keys). Its credit dry-up
  (`sectorShocks.tech/finance/housing.credit`) and demand drag snap straight back the moment the
  event ends — visible as the green Tech credit-growth line cliff-dropping then *jumping* vertically
  back up at expiry (seed 777, the tech bubble-pop). Realistically a bust's credit collapse heals
  *gradually* (VC/IPO markets reopen, deleveraging unwinds over years) — it wants a **ramp-out**
  especially (+ maybe a 1q ramp-in for the credit freeze; the equity hit is correctly an instant
  one-shot `trigger`). **Fix:** audit every significant template for missing envelopes and add
  ramps where the build/unwind matters (bubblePop, likely also non-crunch bankFailure tiers,
  sovereignCrisis, currencyCrisis, cyberAttack, etc.). Pure CATALOG edit (ramps live on tier specs,
  not on the saved `ActiveEvent`) → **no schema bump, doesn't invalidate saves**; default 0/0 stays
  byte-identical, so it composes cleanly with the existing Phase-4 fast-path. Spotted 2026-06-04
  during the seed-777 Phase-7 playtest.

- ✅ **DONE — [UX FEATURE] Colour-grade the "Active world events" strip by relevance-to-the-viewer.**
  **AS-BUILT differs from the spec below** (the proposal was iterated in play): final buckets are
  `relevanceOf` (sim/events.ts, type `EventRelevance` in sim/types.ts, shared by strip + news feed):
  **domestic** (your own domestic event → AMBER), **abroad** (an international event you're a party
  to → BLUE), **worldwide** (global → VIOLET), **irrelevant** (a foreign nation's own domestic affair
  → GREY). The strip is **POV-filtered** (it drops "irrelevant" — same `eventRole !== "none"` predicate
  as the News feed — so a foreign nation's domestic events are hidden; switch to its POV to see them),
  and the **News & events tab** shows each shock's relevance as a small neutral type tag. The
  originate-at-any-nation refinement is still what makes "abroad" fully correct for peer wars (home
  isn't a combatant) + lets a peer-owned event target home. The spec as originally proposed:
  `ActiveEventsBar.tsx` rendered every active event in one amber tone. Grade each row by the
  event's relationship to the viewing nation, derived from `scope` + `eventRole(ev, viewerId)` — a
  *relevance* axis, distinct from the News tab's *kind* axis (decision/shock/release/milestone). Four
  buckets, evaluated in this PRIORITY order:
  1. **Worldwide** — `scope === "global"` (hits everyone directly, incl. the viewer). → violet.
  2. **Yours** — `eventRole === "owner"` (and not global): the viewer's own domestic/international
     event. → accent blue.
  3. **Drags you in** — `eventRole === "target"`: a foreign-owned event that names the viewer a
     counterparty (e.g. a trade war). → amber.
  4. **Purely abroad** — `eventRole === "none"`: another nation's event the viewer isn't party to
     (still ripples in via the trade/FX/commodity engine, just not as a named party). → muted grey,
     row dimmed so the relevant ones pop.
  Treatment: a coloured left-edge bar + tinted event name; dim bucket 4. **Build it POV-relational
  from the start** (grade on `eventRole(ev, viewerId)`, not hard-coded to home) so it (a) is correct
  the moment the strip becomes POV-aware and (b) rides cleanly on the "originate at any nation"
  upgrade. **Caveat that makes this partly cosmetic-until-then:** international/global events are
  currently always owner=`home`, so today buckets 3 (peer-owned, home-targeted) basically never occur
  and some conceptually-foreign events (peer war, pandemic) land in bucket 2 ("yours") for home — the
  grading is *correct given the data*, but the data itself is home-rooted until originate-anywhere
  ships. (Could optionally also encode tier/severity, e.g. border intensity.) Requested 2026-06-04
  during the seed-777 playtest.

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
